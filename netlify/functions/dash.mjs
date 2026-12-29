// GET /api/dash?key=... — token-gated metrics for the private dashboard page.
import { readMetrics } from "./lib/metrics.mjs";
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/dash" };

export default async (req) => {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  if (!process.env.DASH_TOKEN || key !== process.env.DASH_TOKEN) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }
  const metrics = await readMetrics(12);

  // Subscriber + alert counts (no emails exposed, just totals).
  const subs = getStore("subscribers");
  let subscriberCount = 0, alertCount = 0;
  try {
    const { blobs } = await subs.list();
    for (const b of blobs) {
      subscriberCount++;
      if (b.key.includes("|alert-")) alertCount++;
    }
  } catch {
    /* list unsupported locally */
  }

  return new Response(JSON.stringify({ metrics, subscriberCount, alertCount }), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};
