// End-to-end test of the planner core (no Netlify runtime needed):
// real Claude call with the production system prompt + inventory + schema,
// then validates grounding (every tourId exists), geography (every day's area
// is real), reservations flagging, and affiliate codes on every link.
//   node test/planner-e2e.mjs oahu
//   node test/planner-e2e.mjs cancun
import Anthropic from "@anthropic-ai/sdk";
import { getDestination, inventoryPrompt, getInventory, resolvePlan } from "../netlify/functions/lib/catalog.mjs";
import { SYSTEM_RULES, PLAN_SCHEMA, MODEL, PRICES, tripSpec } from "../netlify/functions/plan.mjs";

const slug = process.argv[2] || "oahu";
const dest = getDestination(slug);
if (!dest) throw new Error("unknown destination " + slug);

const params =
  slug === "oahu"
    ? { destination: slug, startDate: "2026-02-10", endDate: "2026-02-16", nights: 6, stayArea: "Waikiki & Honolulu", adults: 2, kids: [4, 8], budget: "mid", pace: "balanced", interests: ["beach", "culture", "food"], notes: "" }
    : { destination: slug, startDate: "2026-03-02", endDate: "2026-03-07", nights: 5, stayArea: "", adults: 2, kids: [], budget: "luxury", pace: "relaxed", interests: ["beach", "food", "relaxing"], notes: "honeymoon" };

const inventory = inventoryPrompt(slug);
console.log(`[inv] ${inventory.length} chars, dest=${dest.name}, model=${MODEL}`);

const anthropic = new Anthropic();
const t0 = Date.now();
const stream = anthropic.messages.stream({
  model: MODEL,
  max_tokens: 8000,
  system: [
    { type: "text", text: SYSTEM_RULES },
    { type: "text", text: `INVENTORY AND DESTINATION FACTS:\n${inventory}`, cache_control: { type: "ephemeral", ttl: "1h" } },
  ],
  messages: [{ role: "user", content: tripSpec(params, dest) }],
  output_config: { format: { type: "json_schema", schema: PLAN_SCHEMA } },
});
let chars = 0;
stream.on("text", (t) => {
  chars += t.length;
  if (chars % 4000 < t.length) process.stdout.write(".");
});
const final = await stream.finalMessage();
console.log(`\n[gen] stop=${final.stop_reason} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (final.stop_reason !== "end_turn") throw new Error("bad stop_reason: " + final.stop_reason);

let plan = JSON.parse(final.content.find((b) => b.type === "text").text);
plan = resolvePlan(slug, plan);

/* ---------- assertions ---------- */
const fails = [];
const ok = (cond, msg) => (cond ? console.log("  ✓ " + msg) : (fails.push(msg), console.log("  ✗ " + msg)));

ok(plan.days.length === params.nights + 1 || plan.days.length === params.nights, `day count sensible (${plan.days.length} days for ${params.nights} nights)`);
const areaKeys = new Set(dest.areas.map((a) => a.key));
ok(plan.days.every((d) => areaKeys.has(d.area)), "every day uses a real area key");
const inv = getInventory(slug, { maxTours: 500 });
const invIds = new Set(inv.tours.map((t) => t.id));
const items = plan.days.flatMap((d) => d.items || []);
const booked = items.filter((i) => i.tourId);
ok(booked.length > 0, `plan includes bookable inventory (${booked.length} booked items, ${items.length} total)`);
ok(booked.every((i) => invIds.has(i.tourId) && i.booking?.url), "every tourId is real inventory with a resolved link");
ok(plan.days.every((d) => d.rainyBackup?.name), "every day has a rainy backup");

// Affiliate code audit on every link in the plan
const AFF = [
  [/fareharbor\.com/, /(asn-ref|ref)=everythinghawaiitravel/],
  [/viator\.com/, /pid=P00111627/],
  [/expedia\.com/, /affcid=/],
  [/stay22\.com/, /aid=/],
  [/discovercars\.com/, /a_aid=GoHonu/],
];
const links = [
  ...booked.map((i) => i.booking.url),
  ...plan.days.map((d) => d.rainyBackup?.booking?.url).filter(Boolean),
  plan.staySuggestion?.booking?.url,
  plan.carLink,
].filter(Boolean);
const badLinks = links.filter((u) => {
  const rule = AFF.find(([host]) => host.test(u));
  return rule ? !rule[1].test(u) : false;
});
ok(badLinks.length === 0, `all ${links.length} plan links carry affiliate codes${badLinks.length ? " — BAD: " + badLinks.join(" | ") : ""}`);

if (dest.reservationSpots?.some((s) => s.opensDaysAhead)) {
  ok((plan.reservations || []).length > 0, `reservation-required spots flagged (${(plan.reservations || []).map((r) => r.name).join("; ")})`);
}
if (params.kids.length) {
  console.log("  ℹ kid-trip sample day:", plan.days[1]?.items.map((i) => `${i.time}:${i.booking?.name || i.name}`).join(" | "));
}

const u = final.usage;
const price = PRICES[MODEL];
const cost = ((u.input_tokens || 0) * price.in + (u.output_tokens || 0) * price.out + (u.cache_read_input_tokens || 0) * price.cacheRead + (u.cache_creation_input_tokens || 0) * price.cacheWrite) / 1e6;
console.log(`[usage] in=${u.input_tokens} out=${u.output_tokens} cacheRead=${u.cache_read_input_tokens} cacheWrite=${u.cache_creation_input_tokens} => $${cost.toFixed(4)}`);
console.log(`[summary] ${plan.summary}`);
console.log(fails.length ? `FAILED: ${fails.length} assertion(s)` : "ALL CHECKS PASSED");
process.exit(fails.length ? 1 : 0);
