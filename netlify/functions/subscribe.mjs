// POST /api/subscribe — email capture, plan-by-email, and alert signups.
// Stores ONLY: email, type, destination, trip dates, planId, opt-in flag.
// Sends email via Resend when RESEND_API_KEY is configured; otherwise signups
// are stored and the send silently no-ops (plan page still shows the saved link).
import { getStore } from "@netlify/blobs";
import { getDestination, getSite } from "./lib/catalog.mjs";
import { bumpMetric } from "./lib/metrics.mjs";
import { renderPlanEmail } from "./lib/plan-render.mjs";

export const config = { path: "/api/subscribe" };

const TYPES = new Set(["plan-email", "alert-reservation", "alert-deals", "hawaii-guide"]);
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
  bumpMetric(destination, type === "plan-email" || type === "hawaii-guide" ? "email_captured" : "alert_signup").catch(() => {});

  let sent = false;
  if (type === "hawaii-guide") {
    const site = getSite();
    sent = await sendEmail({
      to: email,
      subject: "Your free Hawaii Planning Guide 🐢🌺",
      html: `<!doctype html><html><body style="margin:0;background:#eef4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"><div style="max-width:620px;margin:0 auto;padding:20px">
      <div style="font-size:22px;font-weight:800;color:#0b2733;padding:8px 0">🐢 Go<span style="color:#0e9488">Honu</span></div>
      <h1 style="color:#0b2733;font-size:20px">Here's your Hawaii Planning Guide</h1>
      <p style="color:#41525a;font-size:15px;line-height:1.5">84 pages of the stuff we tell our own friends: the reservation cheat-sheet (Hanauma, Diamond Head, Haleakalā sunrise…), where to stay on each island, and honest plans for toddlers, rainy days, cruise days, budgets and honeymoons.</p>
      <p style="margin:22px 0"><a href="${site.domain}/guide/?utm_source=email&utm_medium=leadmagnet" style="display:inline-block;background:#0a7ea4;color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:14px 24px;border-radius:10px">📖 Read the guide</a></p>
      <p style="color:#8aa0ab;font-size:13px">Prefer a file? <a href="${site.domain}/assets/downloads/gohonu-hawaii-guide.pdf?utm_source=email&utm_medium=leadmagnet" style="color:#0a7ea4">Download the PDF</a>.</p>
      <p style="color:#41525a;font-size:14px">When your dates are set, let our free planner turn it into a day-by-day itinerary: <a href="${site.domain}/plan/?utm_source=email&utm_medium=leadmagnet" style="color:#0a7ea4;font-weight:700">gohonu.com/plan</a></p>
      <p style="font-size:12px;color:#8aa0ab">${record.tipsOptIn ? "You opted in to occasional GoHonu tips & deals. " : ""}Reply to this email to unsubscribe at any time.</p>
      </div></body></html>`,
    });
  }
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
