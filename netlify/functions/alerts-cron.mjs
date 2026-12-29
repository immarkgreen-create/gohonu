// Scheduled daily (see netlify.toml). Sends reservation-window alerts:
// "Haleakala sunrise reservations for your dates open tomorrow at 7AM HST".
// Requires RESEND_API_KEY to actually send; without it the run is a no-op.
// Deal alerts are stored by /api/subscribe but there is no automated deal
// feed yet — they're a list you can email manually (see /dashboard/).
import { getStore } from "@netlify/blobs";
import { getDestination } from "./lib/catalog.mjs";
import { sendEmail } from "./subscribe.mjs";

const DAY = 864e5;

export default async () => {
  if (!process.env.RESEND_API_KEY) return new Response("no RESEND_API_KEY; skipped", { status: 200 });
  const subs = getStore("subscribers");
  const { blobs } = await subs.list();
  const today = new Date(new Date().toISOString().slice(0, 10));
  let sent = 0;

  for (const b of blobs) {
    if (!b.key.includes("|alert-reservation|")) continue;
    const rec = await subs.get(b.key, { type: "json" });
    if (!rec?.startDate) continue;
    const dest = getDestination(rec.destination);
    if (!dest) continue;
    const tripStart = new Date(rec.startDate);
    if (tripStart < today - 1 * DAY) continue; // trip already started/past

    rec.notified = rec.notified || {};
    const due = [];
    for (const spot of dest.reservationSpots || []) {
      if (!spot.opensDaysAhead || rec.notified[spot.name]) continue;
      // Window for the FIRST possible visit day opens on tripStart - opensDaysAhead.
      const opensOn = new Date(tripStart.getTime() - spot.opensDaysAhead * DAY);
      const daysUntilOpen = Math.round((opensOn - today) / DAY);
      // Alert when the window opens within the next 2 days (or just opened).
      if (daysUntilOpen <= 1 && daysUntilOpen >= -2) {
        due.push({ spot, opensOn });
        rec.notified[spot.name] = new Date().toISOString();
      }
    }
    if (!due.length) continue;

    const items = due
      .map(
        ({ spot }) => `<div style="padding:10px 0;border-bottom:1px solid #eee">
          <b>${spot.name}</b><br>${spot.note}<br><i>${spot.opens}</i>
          ${spot.url ? `<br><a href="${spot.url}" style="color:#0a7ea4;font-weight:700">Reserve here →</a>` : ""}</div>`
      )
      .join("");
    const ok = await sendEmail({
      to: rec.email,
      subject: `⏰ ${dest.name}: reservation windows for your trip are opening now`,
      html: `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#eef4f6;margin:0"><div style="max-width:620px;margin:0 auto;padding:20px">
        <div style="font-size:22px;font-weight:800;color:#0b2733">🐢 Go<span style="color:#0e9488">Honu</span></div>
        <h1 style="font-size:19px;color:#0b2733">Your ${dest.name} trip starts ${rec.startDate}</h1>
        <p style="color:#41525a">These sell-out reservations for your dates are opening now — grab them the minute they open:</p>
        ${items}
        <p style="font-size:12px;color:#8aa0ab">You asked GoHonu to remind you about reservation windows for this trip. Reply to unsubscribe.</p>
      </div></body></html>`,
    });
    if (ok) {
      sent++;
      await subs.setJSON(b.key, rec);
    }
  }
  return new Response(`alerts sent: ${sent}`, { status: 200 });
};
