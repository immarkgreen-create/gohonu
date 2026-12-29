// Server-side HTML renderers for stored plans — used by the /p/:id share page
// and the plan-by-email sender. Inline styles only (email-safe).
const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TIME_LABEL = { early: "Early", morning: "Morning", midday: "Midday", afternoon: "Afternoon", sunset: "Sunset", evening: "Evening" };
const KIND_ICON = { tour: "🎟️", free: "🌺", food: "🍽️", rest: "🏖️", transfer: "🚗" };

export function renderItemHTML(item, { trackAttrs = "" } = {}) {
  const b = item.booking;
  return `<div style="padding:10px 0;border-bottom:1px solid #e8eef1">
    <div style="font-size:12px;color:#5a6b73;text-transform:uppercase;letter-spacing:.4px">${KIND_ICON[item.kind] || ""} ${esc(TIME_LABEL[item.time] || item.time)}${item.driveFromPrev ? ` · 🚗 ${esc(item.driveFromPrev)}` : ""}${item.durationHint ? ` · ${esc(item.durationHint)}` : ""}</div>
    <div style="font-weight:700;color:#0b2733;margin:2px 0">${esc(b?.name || item.name)}${b?.localPick ? ' <span style="background:#0e9488;color:#fff;border-radius:4px;font-size:11px;padding:1px 6px">Local pick</span>' : ""}${item.reservationRequired ? ' <span style="background:#b35309;color:#fff;border-radius:4px;font-size:11px;padding:1px 6px">Reservation required</span>' : ""}</div>
    <div style="color:#41525a;font-size:14px">${esc(item.why || "")}</div>
    ${
      b
        ? `<div style="margin-top:6px"><a href="${esc(b.url)}" ${trackAttrs} rel="noopener sponsored" target="_blank" style="display:inline-block;background:#0a7ea4;color:#fff;text-decoration:none;font-weight:700;font-size:13px;padding:7px 14px;border-radius:7px">Book now${b.price ? ` · ${esc(b.price)}` : ""}</a>${b.rating ? ` <span style="color:#5a6b73;font-size:12px">★ ${b.rating}${b.reviews ? ` (${Number(b.reviews).toLocaleString()} reviews)` : ""} · booked with ${esc(b.partner || "our partner")}</span>` : ""}</div>`
        : ""
    }
  </div>`;
}

export function renderPlanHTML(plan, { shareUrl = "", trackAttrs = "" } = {}) {
  const days = (plan.days || [])
    .map(
      (d) => `<section style="margin:18px 0;background:#fff;border:1px solid #e3eaee;border-radius:12px;padding:16px">
      <h2 style="margin:0;color:#0b2733;font-size:18px">Day ${d.day}${d.date ? ` · ${esc(d.date)}` : ""} — ${esc(d.title)}</h2>
      <div style="color:#0a7ea4;font-weight:600;font-size:13px;margin:2px 0 6px">📍 ${esc(d.areaName || d.area)}</div>
      ${(d.items || []).map((i) => renderItemHTML(i, { trackAttrs })).join("")}
      ${d.rainyBackup ? `<div style="margin-top:10px;background:#f0f6f9;border-radius:8px;padding:10px;font-size:13px;color:#41525a"><b>🌧️ Rainy-day backup:</b> ${esc(d.rainyBackup.booking?.name || d.rainyBackup.name)} — ${esc(d.rainyBackup.note)}${d.rainyBackup.booking ? ` <a href="${esc(d.rainyBackup.booking.url)}" ${trackAttrs} rel="noopener sponsored" target="_blank" style="color:#0a7ea4;font-weight:700">Book →</a>` : ""}</div>` : ""}
    </section>`
    )
    .join("");

  const reservations = (plan.reservations || []).length
    ? `<section style="margin:18px 0;background:#fff7ed;border:1px solid #fcd9b0;border-radius:12px;padding:16px">
      <h2 style="margin:0 0 8px;color:#7c3a09;font-size:16px">⏰ Book these before you go</h2>
      ${plan.reservations.map((r) => `<div style="padding:6px 0;font-size:14px;color:#5c3a16"><b>${esc(r.name)}</b> (${esc(r.daySuggestion)}) — ${esc(r.opens)}</div>`).join("")}
    </section>`
    : "";

  const stay = plan.staySuggestion
    ? `<section style="margin:18px 0;background:#fff;border:1px solid #e3eaee;border-radius:12px;padding:16px">
      <h2 style="margin:0 0 6px;color:#0b2733;font-size:16px">🏨 Where to stay</h2>
      <div style="font-size:14px;color:#41525a">${esc(plan.staySuggestion.note)}</div>
      ${plan.staySuggestion.booking ? `<div style="margin-top:8px"><a href="${esc(plan.staySuggestion.booking.url)}" ${trackAttrs} rel="noopener sponsored" target="_blank" style="display:inline-block;background:#0a7ea4;color:#fff;text-decoration:none;font-weight:700;font-size:13px;padding:7px 14px;border-radius:7px">Check prices: ${esc(plan.staySuggestion.booking.name)}</a></div>` : ""}
      ${plan.staysPath ? `<div style="margin-top:6px;font-size:13px"><a href="${esc(plan.staysPath)}" style="color:#0a7ea4">Compare more hotels →</a></div>` : ""}
    </section>`
    : "";

  return `<p style="font-size:15px;color:#41525a;line-height:1.5">${esc(plan.summary || "")}</p>${stay}${reservations}${days}
  <p style="font-size:12px;color:#8aa0ab">Bookings, payment and support are handled by our partners — GoHonu never processes your booking. Prices shown live on the partner's page.${shareUrl ? ` Shareable link: <a href="${esc(shareUrl)}" style="color:#0a7ea4">${esc(shareUrl)}</a>` : ""}</p>`;
}

export function renderPlanEmail(plan, shareUrl, tipsOptIn) {
  return `<!doctype html><html><body style="margin:0;background:#eef4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <div style="max-width:620px;margin:0 auto;padding:20px">
    <div style="font-size:22px;font-weight:800;color:#0b2733;padding:8px 0">🐢 Go<span style="color:#0e9488">Honu</span></div>
    <h1 style="color:#0b2733;font-size:20px;margin:6px 0">Your ${esc(plan.meta?.destinationName || "")} itinerary</h1>
    ${renderPlanHTML(plan, { shareUrl })}
    <p style="font-size:12px;color:#8aa0ab">${tipsOptIn ? "You opted in to occasional GoHonu tips & deals. " : ""}Reply to this email to unsubscribe at any time.</p>
  </div></body></html>`;
}
