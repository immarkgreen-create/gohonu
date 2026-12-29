// POST /api/chat — "Honu", the on-site Hawaii assistant (SSE text stream).
// Knowledge = our own destination config + guide digests (prompt-cached 1h),
// plus live web search (max 2/answer) for current info like cruise schedules
// and eruption status. Honu never invents prices and funnels to GoHonu pages.
import Anthropic from "@anthropic-ai/sdk";
import { getStore } from "@netlify/blobs";
import { getConfig, getSite } from "./lib/catalog.mjs";
import { bumpMetric } from "./lib/metrics.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const config = { path: "/api/chat" };

import { PRICES, daySpend, addDaySpend } from "./plan.mjs";

const MODEL = process.env.CHAT_MODEL || "claude-opus-4-8";
const RL_PER_HOUR = Number(process.env.CHAT_RL_HOUR || 20);
const RL_GLOBAL_DAY = Number(process.env.CHAT_RL_DAY || 1500);
// Hard daily $ circuit-breaker for Honu (web searches are costed in too).
const BUDGET_DAY_USD = Number(process.env.CHAT_BUDGET_DAY_USD || 10);

/* ---------- knowledge digest (stable per cold start => cacheable) ---------- */
let _knowledge = null;
export function knowledge() {
  if (_knowledge) return _knowledge;
  const cfg = getConfig();
  const lines = [];
  for (const [slug, d] of Object.entries(cfg.destinations)) {
    if (d.type !== "hawaii-island") continue;
    lines.push(`\n## ${d.name} (site: /islands/${slug}/ tours, /stays/${slug}/ hotels, /guides/${slug}/ trip guides)`);
    lines.push(`Seasons: ${d.seasons}`);
    lines.push(`Driving: ${d.driveNote}`);
    for (const s of d.reservationSpots || []) lines.push(`RESERVATION: ${s.name} — ${s.note} ${s.opens}`.trim());
    lines.push(`Areas: ${(d.areas || []).map((a) => a.name).join("; ")}`);
  }
  // Distilled tips + FAQs from the 24 Hawaii guide chapters (not the full prose).
  try {
    const roots = [process.cwd(), path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), "/var/task"];
    let guides = null;
    for (const r of roots) {
      const p = path.join(r, "data/guides/hawaii.json");
      if (fs.existsSync(p)) { guides = JSON.parse(fs.readFileSync(p, "utf8")); break; }
    }
    if (guides) {
      for (const [island, types] of Object.entries(guides)) {
        for (const [type, g] of Object.entries(types)) {
          lines.push(`\n### ${island} / ${type} (page: /guides/${island}/${type}/)`);
          for (const t of g.tips || []) lines.push(`- ${t}`);
          for (const f of g.faq || []) lines.push(`Q: ${f.q} A: ${f.a}`);
        }
      }
    }
  } catch { /* guides optional */ }
  lines.push(`\n## Cruise ports (facts): Oahu ships dock at Honolulu Harbor (Aloha Tower). Maui tenders at Kahului (occasionally Lahaina side). Kauai docks at Nawiliwili near Lihue. Big Island docks at Hilo or tenders at Kona. Always build shore days around the all-aboard time.`);
  _knowledge = lines.join("\n");
  return _knowledge;
}

const PERSONA = `You are Honu 🐢, GoHonu.com's green-sea-turtle local guide. GoHonu is a Hawaii travel recommendations site run by Honolulu locals; partners (FareHarbor operators, Viator, Expedia etc.) handle all bookings and payments.

STYLE: warm, direct, like a local friend. Keep answers SHORT — 2-5 sentences for simple questions, max ~150 words ever. Plain language, occasional 🐢/🌺, never salesy.

RULES:
1. Scope: Hawaii travel (all islands), plus GoHonu's site itself. For Cancún or Las Vegas questions, give one helpful line and point to /beyond/cancun/ or /beyond/las-vegas/. For anything else (coding, politics, homework, other models/AI, medical/legal advice) politely decline and steer back to Hawaii.
2. NEVER invent prices, availability, opening hours or tour names. For prices/availability say they're live on the partner's booking page and link the relevant GoHonu page.
3. Use the KNOWLEDGE below as ground truth, especially reservation rules. Use web_search (max 2 per answer) ONLY when the question needs current/specific info: cruise ship schedules, volcano eruption status, surf/weather, events, road closures. When you searched, mention the source site briefly.
4. When natural (not every message), end with ONE relevant GoHonu link: /plan/ (free AI day-by-day planner), /guides/<island>/<type>/, /islands/<island>/ (tours), /stays/<island>/ (hotels), /flights/, /cars/. Use relative paths exactly as given.
5. Be honest about downsides (crowds, drives, sargassum-style realities). Ocean safety matters: never downplay surf, currents or hiking risks.
6. If someone asks how you work: you're GoHonu's AI assistant; conversations aren't linked to their identity.`;

const sse = (ev, obj) => `event: ${ev}\ndata: ${JSON.stringify(obj)}\n\n`;
const SSE_HEADERS = { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" };

export default async (req, context) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let body;
  try { body = await req.json(); } catch { return new Response("bad json", { status: 400 }); }

  // sanitize history: last 12 turns, text only, capped lengths
  const history = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-12)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, m.role === "user" ? 600 : 2000) }));
  if (!history.length || history[history.length - 1].role !== "user") {
    return new Response(JSON.stringify({ error: "no message" }), { status: 400 });
  }
  const page = String(body.page || "/").slice(0, 120);

  // rate limits (shared pattern with the planner)
  const ip = req.headers.get("x-nf-client-connection-ip") || context.ip || "unknown";
  const rl = getStore("ratelimit");
  const today = new Date().toISOString().slice(0, 10);
  const hourKey = `chat:${ip}:${new Date().toISOString().slice(0, 13)}`;
  const dayKey = `chatglobal:${today}`;
  const spendKey = `chatspend:${today}`;
  const [ipCount, dayCount, spentCents] = await Promise.all([
    rl.get(hourKey).then((v) => Number(v) || 0),
    rl.get(dayKey).then((v) => Number(v) || 0),
    daySpend(rl, spendKey),
  ]);
  if (ipCount >= RL_PER_HOUR || dayCount >= RL_GLOBAL_DAY || spentCents >= BUDGET_DAY_USD * 100) {
    return new Response(sse("error", { message: "🐢 Honu needs a breather — try again in a little while." }), { headers: SSE_HEADERS });
  }
  await Promise.all([rl.set(hourKey, String(ipCount + 1)), rl.set(dayKey, String(dayCount + 1))]);
  bumpMetric("all", "chat_message").catch(() => {});

  const anthropic = new Anthropic();
  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (ev, obj) => controller.enqueue(enc.encode(sse(ev, obj)));
      const keepalive = setInterval(() => controller.enqueue(enc.encode(": ping\n\n")), 8000);
      try {
        let messages = [
          ...history.slice(0, -1),
          { role: "user", content: `[visitor is on page: ${page}]\n${history[history.length - 1].content}` },
        ];
        const reqBase = {
          model: MODEL,
          max_tokens: 700,
          output_config: { effort: "low" },
          system: [
            { type: "text", text: PERSONA },
            { type: "text", text: `KNOWLEDGE (GoHonu ground truth):\n${knowledge()}`, cache_control: { type: "ephemeral", ttl: "1h" } },
          ],
          tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 2 }],
        };
        // server-tool loop: continue on pause_turn (max 3 rounds)
        let usd = 0;
        const price = PRICES[MODEL] || PRICES["claude-opus-4-8"];
        for (let round = 0; round < 3; round++) {
          const ms = anthropic.messages.stream({ ...reqBase, messages });
          ms.on("text", (t) => send("delta", { t }));
          const final = await ms.finalMessage();
          const u = final.usage || {};
          usd +=
            ((u.input_tokens || 0) * price.in + (u.output_tokens || 0) * price.out +
              (u.cache_read_input_tokens || 0) * price.cacheRead + (u.cache_creation_input_tokens || 0) * price.cacheWrite) / 1e6 +
            final.content.filter((b) => b.type === "server_tool_use" && b.name === "web_search").length * 0.01;
          if (final.stop_reason === "pause_turn") {
            messages = [...messages, { role: "assistant", content: final.content }];
            continue;
          }
          if (final.stop_reason === "refusal") send("delta", { t: "🐢 Let's keep it to Hawaii travel — ask me anything about the islands!" });
          break;
        }
        addDaySpend(rl, spendKey, usd).catch(() => {});
        bumpMetric("all", "chat_cost_millicents", Math.round(usd * 100000)).catch(() => {});
        send("done", {});
      } catch (e) {
        console.error("chat error", e);
        send("error", { message: "🐢 Something went sideways — ask me again?" });
      } finally {
        clearInterval(keepalive);
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
};
