// POST /api/plan — the AI trip planner.
// Streams SSE (so the function isn't limited by the 10s sync timeout) while
// Claude generates a structured itinerary from our partner inventory, then
// resolves affiliate links server-side and stores the plan for sharing.
import Anthropic from "@anthropic-ai/sdk";
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { getDestination, getSite, inventoryPrompt, resolvePlan } from "./lib/catalog.mjs";
import { bumpMetric } from "./lib/metrics.mjs";

export const config = { path: "/api/plan" };

const MODEL = process.env.PLAN_MODEL || "claude-opus-4-8";
// $ per 1M tokens — used for the cost line in the response meta + dashboard.
const PRICES = {
  "claude-opus-4-8": { in: 5, out: 25, cacheRead: 0.5, cacheWrite: 10 },
  "claude-sonnet-5": { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 6 },
  "claude-haiku-4-5": { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 2 },
};
const RL_PER_HOUR = Number(process.env.PLAN_RL_HOUR || 8);
const RL_PER_IP_DAY = Number(process.env.PLAN_RL_IP_DAY || 15);
const RL_GLOBAL_DAY = Number(process.env.PLAN_RL_DAY || 300);
// Hard daily $ circuit-breaker on real model spend (planner pauses when hit).
const BUDGET_DAY_USD = Number(process.env.PLAN_BUDGET_DAY_USD || 15);

// Track actual model spend per UTC day in Blobs (cents, approximate).
export async function daySpend(store, key) {
  return Number(await store.get(key)) || 0;
}
export async function addDaySpend(store, key, usd) {
  const cur = Number(await store.get(key)) || 0;
  await store.set(key, String(cur + Math.round(usd * 100)));
}

const SYSTEM_RULES = `You are GoHonu's trip planner — a sharp, honest local travel planner for GoHonu.com, an affiliate recommendations site. You build realistic day-by-day itineraries.

HARD RULES:
1. Every bookable tour, activity or hotel you include MUST be referenced by its exact id from the inventory below (tourId / hotelId). NEVER invent a tour, price, or availability. If nothing in inventory fits a slot, recommend a genuinely good FREE activity instead (kind:"free", tourId:null) — a named beach, hike, viewpoint, market or neighborhood walk.
2. Group each day geographically by ONE area key from the AREAS list so days never zigzag. Use the DRIVING notes for realistic drive times in driveFromPrev.
3. Respect the traveler's budget level: budget => mostly free activities + tier-$/$$ tours; luxury => private/premium options welcome.
4. Best time of day matters: snorkeling/boats mornings (calmer water), hikes early, luaus/sunset sails for evenings, museums for midday heat or rain.
5. Every day gets one rainyBackup that works in bad weather (prefer an inventory tour if one fits, else a free indoor/flexible option).
6. If any RESERVATION-REQUIRED spot fits the trip, include it on a sensible day AND list it in reservations with its booking-opens rule so the traveler can set a reminder.
7. With kids: match activities to the youngest age (calm beaches, short drives, no long boat rides for under-3s). Pace "relaxed" = 2 main things/day max; "balanced" = 2-3; "packed" = 3-4.
8. Keep "why" to one punchy sentence each. No marketing fluff. Be the local friend who tells it straight.
9. First and last days: assume arrival/departure logistics — keep them light unless told otherwise.`;

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "days", "reservations"],
  properties: {
    summary: { type: "string", description: "2-3 sentence overview of the trip shape" },
    staySuggestion: {
      type: "object",
      additionalProperties: false,
      required: ["note"],
      properties: {
        hotelId: { type: "string" },
        note: { type: "string" },
      },
    },
    days: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["day", "title", "area", "items", "rainyBackup"],
        properties: {
          day: { type: "integer" },
          date: { type: "string" },
          title: { type: "string" },
          area: { type: "string", description: "one area key from AREAS" },
          items: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["time", "kind", "name", "why"],
              properties: {
                time: { type: "string", enum: ["early", "morning", "midday", "afternoon", "sunset", "evening"] },
                kind: { type: "string", enum: ["tour", "free", "food", "rest", "transfer"] },
                tourId: { type: "string" },
                name: { type: "string" },
                why: { type: "string" },
                durationHint: { type: "string" },
                driveFromPrev: { type: "string" },
                reservationRequired: { type: "boolean" },
              },
            },
          },
          rainyBackup: {
            type: "object",
            additionalProperties: false,
            required: ["name", "note"],
            properties: {
              tourId: { type: "string" },
              name: { type: "string" },
              note: { type: "string" },
            },
          },
        },
      },
    },
    reservations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "opens", "daySuggestion"],
        properties: {
          name: { type: "string" },
          opens: { type: "string" },
          daySuggestion: { type: "string" },
        },
      },
    },
  },
};

const sse = (event, obj) => `event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`;
const hash = (o) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 32);
const planId = () => crypto.randomBytes(8).toString("base64url");

export { SYSTEM_RULES, PLAN_SCHEMA, MODEL, PRICES, tripSpec };

function tripSpec(p, dest) {
  const kids = (p.kids || []).length
    ? `${p.kids.length} kid(s), ages ${p.kids.join(", ")}`
    : "no kids";
  return [
    `Plan a trip to ${dest.name}.`,
    `Dates: ${p.startDate} to ${p.endDate} (${p.nights} nights, ${p.nights + 1} days).`,
    `Staying in/near: ${p.stayArea || "not decided yet — suggest a hotel from inventory"}.`,
    `Group: ${p.adults} adult(s), ${kids}.`,
    `Budget level: ${p.budget}. Pace: ${p.pace}.`,
    `Interests: ${(p.interests || []).join(", ") || "open to anything"}.`,
    p.notes ? `Extra notes from the traveler: ${p.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export default async (req, context) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let body;
  try {
    body = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  const dest = getDestination(body.destination);
  if (!dest) return new Response(JSON.stringify({ error: "unknown destination" }), { status: 400 });

  // ---- normalize + validate inputs ----
  const start = new Date(body.startDate), end = new Date(body.endDate);
  const nights = Math.round((end - start) / 864e5);
  if (!(nights >= 1 && nights <= 14)) {
    return new Response(JSON.stringify({ error: "Trip must be 1-14 nights with valid dates." }), { status: 400 });
  }
  const params = {
    destination: body.destination,
    startDate: body.startDate,
    endDate: body.endDate,
    nights,
    stayArea: String(body.stayArea || "").slice(0, 120),
    adults: Math.min(Math.max(Number(body.adults) || 2, 1), 12),
    kids: (Array.isArray(body.kids) ? body.kids : []).slice(0, 8).map((a) => Math.min(Math.max(Number(a) || 0, 0), 17)),
    budget: ["budget", "mid", "luxury"].includes(body.budget) ? body.budget : "mid",
    pace: ["relaxed", "balanced", "packed"].includes(body.pace) ? body.pace : "balanced",
    interests: (Array.isArray(body.interests) ? body.interests : []).slice(0, 6).map((s) => String(s).slice(0, 24)),
    notes: String(body.notes || "").slice(0, 400),
    edit: String(body.edit || "").slice(0, 400),
    basePlanId: String(body.basePlanId || "").slice(0, 24),
  };

  // ---- rate limiting (per IP per hour + global per day) ----
  const ip = req.headers.get("x-nf-client-connection-ip") || context.ip || "unknown";
  const rl = getStore("ratelimit");
  const today = new Date().toISOString().slice(0, 10);
  const hourKey = `ip:${ip}:${new Date().toISOString().slice(0, 13)}`;
  const ipDayKey = `ipday:${ip}:${today}`;
  const dayKey = `global:${today}`;
  const spendKey = `planspend:${today}`;
  // Long trips weigh more against the hourly allowance (a 14-night plan ≈ 2x a weekend).
  const weight = 1 + Math.floor((nights - 1) / 7);
  const [ipCount, ipDayCount, dayCount, spentCents] = await Promise.all([
    rl.get(hourKey).then((v) => Number(v) || 0),
    rl.get(ipDayKey).then((v) => Number(v) || 0),
    rl.get(dayKey).then((v) => Number(v) || 0),
    rl.get(spendKey).then((v) => Number(v) || 0),
  ]);
  if (ipCount + weight > RL_PER_HOUR)
    return new Response(JSON.stringify({ error: "Too many plans this hour — take a breath and try again soon." }), { status: 429 });
  if (ipDayCount + weight > RL_PER_IP_DAY)
    return new Response(JSON.stringify({ error: "You've hit today's planning limit — your plans are saved via their share links. Back tomorrow!" }), { status: 429 });
  if (dayCount >= RL_GLOBAL_DAY || spentCents >= BUDGET_DAY_USD * 100)
    return new Response(JSON.stringify({ error: "The planner is at capacity today. Please try again tomorrow." }), { status: 429 });
  await Promise.all([
    rl.set(hourKey, String(ipCount + weight)),
    rl.set(ipDayKey, String(ipDayCount + weight)),
    rl.set(dayKey, String(dayCount + 1)),
  ]);

  // ---- request-identical cache (free regenerations of the same form) ----
  const plans = getStore("plans");
  const cacheStore = getStore("plan-cache");
  const cacheKey = hash({ ...params, model: MODEL, v: 2 });
  if (!params.edit) {
    const cachedId = await cacheStore.get(cacheKey);
    if (cachedId) {
      const cached = await plans.get(cachedId, { type: "json" });
      if (cached) {
        bumpMetric(params.destination, "plan_complete_cached").catch(() => {});
        return new Response(
          sse("plan", { plan: cached.plan, planId: cachedId, shareUrl: shareUrl(cachedId), cached: true }),
          { headers: SSE_HEADERS }
        );
      }
    }
  }

  // ---- assemble the prompt ----
  const inventory = inventoryPrompt(params.destination);
  let userMsg = tripSpec(params, dest);
  if (params.edit && params.basePlanId) {
    const base = await plans.get(params.basePlanId, { type: "json" });
    if (base?.plan) {
      const stripped = JSON.parse(JSON.stringify(base.plan));
      for (const d of stripped.days || []) {
        (d.items || []).forEach((i) => delete i.booking);
        if (d.rainyBackup) delete d.rainyBackup.booking;
      }
      userMsg += `\n\nHere is the current plan the traveler wants changed:\n${JSON.stringify(stripped)}\n\nREQUESTED CHANGE: ${params.edit}\nApply the change, keep everything else that still works, and return the full updated plan.`;
    }
  }

  const anthropic = new Anthropic();
  bumpMetric(params.destination, "plan_start").catch(() => {});

  const stream = new ReadableStream({
    async start(controller) {
      const send = (ev, obj) => controller.enqueue(new TextEncoder().encode(sse(ev, obj)));
      const keepalive = setInterval(() => controller.enqueue(new TextEncoder().encode(": ping\n\n")), 8000);
      try {
        send("start", { model: MODEL, destination: dest.name });
        const msgStream = anthropic.messages.stream({
          model: MODEL,
          max_tokens: 8000,
          system: [
            { type: "text", text: SYSTEM_RULES },
            {
              type: "text",
              text: `INVENTORY AND DESTINATION FACTS:\n${inventory}`,
              cache_control: { type: "ephemeral", ttl: "1h" },
            },
          ],
          messages: [{ role: "user", content: userMsg }],
          output_config: { format: { type: "json_schema", schema: PLAN_SCHEMA } },
        });
        let chars = 0, lastTick = 0;
        msgStream.on("text", (t) => {
          chars += t.length;
          if (chars - lastTick > 400) {
            lastTick = chars;
            send("tick", { chars });
          }
        });
        const final = await msgStream.finalMessage();
        if (final.stop_reason === "refusal" || final.stop_reason === "max_tokens") {
          send("error", { message: "The planner couldn't finish this one — try fewer days or different options." });
          return;
        }
        const text = final.content.find((b) => b.type === "text")?.text || "{}";
        let plan = JSON.parse(text);
        plan = resolvePlan(params.destination, plan);
        plan.meta = { destination: params.destination, destinationName: dest.name, params, generated: new Date().toISOString() };

        const id = planId();
        await plans.setJSON(id, { plan, created: Date.now() });
        if (!params.edit) await cacheStore.set(cacheKey, id);

        const u = final.usage || {};
        const price = PRICES[MODEL] || PRICES["claude-opus-4-8"];
        const cost =
          ((u.input_tokens || 0) * price.in +
            (u.output_tokens || 0) * price.out +
            (u.cache_read_input_tokens || 0) * price.cacheRead +
            (u.cache_creation_input_tokens || 0) * price.cacheWrite) /
          1e6;
        bumpMetric(params.destination, "plan_complete").catch(() => {});
        bumpMetric(params.destination, "plan_cost_millicents", Math.round(cost * 100000)).catch(() => {});
        addDaySpend(rl, spendKey, cost).catch(() => {});

        send("plan", {
          plan,
          planId: id,
          shareUrl: shareUrl(id),
          usage: { in: u.input_tokens, out: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens },
          costUSD: Number(cost.toFixed(4)),
        });
      } catch (e) {
        console.error("plan error", e);
        send("error", { message: "Something went wrong building your plan. Please try again." });
      } finally {
        clearInterval(keepalive);
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
};

const SSE_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-cache, no-transform",
  connection: "keep-alive",
};
const shareUrl = (id) => `${getSite().domain}/p/${id}`;
