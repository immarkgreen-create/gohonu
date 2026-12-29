// POST /api/subscribe — email capture, plan-by-email, and alert signups.
// Stores ONLY: email, type, destination, trip dates, planId, opt-in flag.
// Sends email via Resend when RESEND_API_KEY is configured; otherwise signups
// are stored and the send silently no-ops (plan page still shows the saved link).
import { getStore } from "@netlify/blobs";
import { getDestination, getSite } from "./lib/catalog.mjs";
import { bumpMetric } from "./lib/metrics.mjs";
import { renderPlanEmail } from "./lib/plan-render.mjs";

export const config = { path: "/api/subscribe" };

const TYPES = new Set(["plan-email", "alert-reservation", "alert-deals"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let b;
  try {
    b = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }
  const email = String(b.email || "").trim().toLowerCase().slice(0, 120);
  const type = String(b.type || "");
  const destination = String(b.destination || "all").slice(0, 40);
  if (!EMAIL_RE.test(email)) return json({ error: "Please enter a valid email." }, 400);
  if (!TYPES.has(type)) return json({ error: "Unknown signup type." }, 400);
  if (destination !== "all" && !getDestination(destination)) return json({ error: "Unknown destination." }, 400);

  const record = {
    email,
    type,
    destination,
    startDate: String(b.startDate || "").slice(0, 10),
    endDate: String(b.endDate || "").slice(0, 10),
    planId: String(b.planId || "").slice(0, 24),
    tipsOptIn: !!b.tipsOptIn,
    created: new Date().toISOString(),
  };
  const subs = getStore("subscribers");
  await subs.setJSON(`${email}|${type}|${destination}`, record);
  bumpMetric(destination, type === "plan-email" ? "email_captured" : "alert_signup").catch(() => {});

  let sent = false;
  if (type === "plan-email" && record.planId && process.env.RESEND_API_KEY) {
    const plans = getStore("plans");
    const stored = await plans.get(record.planId, { type: "json" });
    if (stored?.plan) {
      const site = getSite();
      sent = await sendEmail({
        to: email,
        subject: `Your ${stored.plan.meta?.destinationName || ""} itinerary — GoHonu`,
        html: renderPlanEmail(stored.plan, `${site.domain}/p/${record.planId}`, record.tipsOptIn),
      });
    }
  }
  return json({ ok: true, sent });
};

export async function sendEmail({ to, subject, html }) {
  if (!process.env.RESEND_API_KEY) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.ALERT_FROM || "GoHonu <aloha@updates.gohonu.com>",
        reply_to: process.env.ALERT_REPLY_TO || getSite().email,
        to: [to],
        subject,
        html,
      }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
