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
  const subs = getStore("subscribers");

  // CSV export of the captured email list: /api/dash?key=...&export=emails
  if (url.searchParams.get("export") === "emails") {
    const rows = [["email", "type", "destination", "trip_start", "trip_end", "tips_opt_in", "captured_at"]];
    try {
      const { blobs } = await subs.list();
      for (const b of blobs) {
        const r = await subs.get(b.key, { type: "json" });
        if (r?.email) rows.push([r.email, r.type, r.destination, r.startDate || "", r.endDate || "", r.tipsOptIn ? "yes" : "no", r.created || ""]);
      }
    } catch {
      /* empty store */
    }
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="gohonu-emails-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      },
    });
  }

  const metrics = await readMetrics(12);

  // Subscriber + alert counts (no emails exposed, just totals).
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
