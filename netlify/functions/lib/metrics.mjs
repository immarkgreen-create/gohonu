// Tiny weekly counters in Netlify Blobs — powers the private /dashboard/.
// Read-modify-write (not atomic): fine for directional product metrics,
// not for billing. GA4 remains the precise source.
import { getStore } from "@netlify/blobs";

export function isoWeek(d = new Date()) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 864e5 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export async function bumpMetric(destination, event, n = 1) {
  const store = getStore("metrics");
  const key = isoWeek();
  const cur = (await store.get(key, { type: "json" })) || {};
  const k = `${destination || "all"}|${event}`;
  cur[k] = (cur[k] || 0) + n;
  await store.setJSON(key, cur);
}

export async function readMetrics(weeks = 12) {
  const store = getStore("metrics");
  const out = {};
  const d = new Date();
  for (let i = 0; i < weeks; i++) {
    const key = isoWeek(d);
    out[key] = (await store.get(key, { type: "json" })) || {};
    d.setUTCDate(d.getUTCDate() - 7);
  }
  return out;
}
