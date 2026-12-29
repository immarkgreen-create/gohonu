// POST /api/track — first-party event counter for the private dashboard.
// Body: { event, destination } — allowlisted events only, nothing personal stored.
import { bumpMetric } from "./lib/metrics.mjs";

export const config = { path: "/api/track" };

const EVENTS = new Set([
  "planner_start",
  "plan_complete_client",
  "plan_share",
  "plan_book_click",
  "email_captured",
  "alert_signup",
  "guide_view",
  "share_visit",
  "share_plan_yours",
  "chat_open",
]);

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  try {
    const { event, destination } = await req.json();
    if (!EVENTS.has(event)) return new Response("unknown event", { status: 400 });
    await bumpMetric(String(destination || "all").slice(0, 40), event);
  } catch {
    /* never block the client on tracking */
  }
  return new Response(null, { status: 204 });
};
