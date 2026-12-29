// GET /p/:id — shareable itinerary page, server-rendered so link previews
// (Instagram, Facebook, WhatsApp, iMessage) get real OG tags + an image.
import { getStore } from "@netlify/blobs";
import { getSite } from "./lib/catalog.mjs";
import { renderPlanHTML } from "./lib/plan-render.mjs";

export const config = { path: "/p/:id" };

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export default async (req, context) => {
  const id = context.params?.id || "";
  const site = getSite();
  const stored = /^[A-Za-z0-9_-]{6,24}$/.test(id) ? await getStore("plans").get(id, { type: "json" }) : null;
  if (!stored?.plan) {
    return new Response(notFound(site), { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const plan = stored.plan;
  const destName = plan.meta?.destinationName || "your trip";
  const destSlug = plan.meta?.destination || "";
  const nDays = (plan.days || []).length;
  const title = `My ${nDays}-day ${destName} itinerary — GoHonu`;
  const desc = (plan.summary || `A day-by-day ${destName} plan built with GoHonu's free trip planner.`).slice(0, 180);
  const firstImage =
    (plan.days || []).flatMap((d) => d.items || []).find((i) => i.booking?.image)?.booking.image ||
    `${site.domain}/assets/img/promo/gohonu-promo.png`;
  const planYours = `/plan/?dest=${encodeURIComponent(destSlug)}&utm_source=share&utm_medium=plan&utm_campaign=plan_yours`;

  const html = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="noindex">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(site.domain)}/p/${esc(id)}">
<meta property="og:image" content="${esc(firstImage)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
${site.ga4Id ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${site.ga4Id}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${site.ga4Id}');</script>` : ""}
<style>body{margin:0;background:#eef4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif}a.btn-cta{display:block;text-align:center;background:#0e9488;color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:14px;border-radius:12px;margin:18px 0}</style>
</head><body>
<div style="max-width:680px;margin:0 auto;padding:16px">
  <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0">
    <a href="/" style="font-size:20px;font-weight:800;color:#0b2733;text-decoration:none">🐢 Go<span style="color:#0e9488">Honu</span></a>
    <a href="${esc(planYours)}" style="color:#0a7ea4;font-weight:700;text-decoration:none;font-size:14px">Plan yours →</a>
  </div>
  <h1 style="color:#0b2733;font-size:22px;margin:10px 0 4px">${esc(nDays)}-day ${esc(destName)} itinerary</h1>
  <div style="color:#5a6b73;font-size:13px;margin-bottom:8px">Built with GoHonu's free AI trip planner · shared itinerary</div>
  ${renderPlanHTML(plan, { trackAttrs: 'data-book data-kind="tour"' })}
  <a class="btn-cta" href="${esc(planYours)}" id="plan-yours">🐢 Plan your own ${esc(destName)} trip free →</a>
</div>
<script>
(function(){
  function track(ev){try{fetch('/api/track',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({event:ev,destination:${JSON.stringify(destSlug)}})});}catch(e){}}
  track('share_visit');
  var py=document.getElementById('plan-yours');if(py)py.addEventListener('click',function(){track('share_plan_yours');});
  document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[data-book]');if(a){track('plan_book_click');if(window.gtag)gtag('event','outbound_book',{partner:'planner',product:'tour',page_path:location.pathname});}},true);
})();
</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
};

const notFound = (site) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plan not found — GoHonu</title></head>
<body style="font-family:sans-serif;text-align:center;padding:60px 20px"><h1>🐢 That plan drifted away</h1><p>This itinerary link has expired or doesn't exist.</p><p><a href="/plan/" style="color:#0a7ea4;font-weight:700">Build a fresh one →</a></p></body></html>`;
