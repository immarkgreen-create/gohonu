// Build "The GoHonu Hawaii Planning Guide" (free lead-magnet PDF) from the
// same data that powers the site: data/guides/hawaii.json (24 chapters),
// destinations-config (areas/seasons/reservations), island-areas, curated picks.
//   node scripts/make-ebook.mjs          -> assets/downloads/gohonu-hawaii-guide.pdf
// Uses local headless Chrome for HTML -> PDF (no new dependencies).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const J = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const GUIDES = J("data/guides/hawaii.json");
const CFG = J("data/destinations-config.json");
const AREAS = J("data/island-areas.json");
const SITE = J("data/tours.json").site;
const CURATED = J("data/tours.json").tours;

const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ---------- photo picks from the live FareHarbor catalog + ratings ---------- */
const FH = J("data/fareharbor.json").tours.filter((t) => t.image);
const RATINGS = J("data/ratings.json");
const score = (t) => {
  const r = RATINGS[(t.company || "").toLowerCase()] || {};
  return (r.rating || 0) * Math.log10((r.reviews || 0) + 10);
};
FH.sort((a, b) => score(b) - score(a));
const usedImages = new Set();
function photoFor(islandName, categories = [], keywords = []) {
  const kw = keywords.map((k) => k.toLowerCase());
  const pool = FH.filter((t) => t.island === islandName && !usedImages.has(t.image));
  const hit =
    pool.find((t) => categories.includes(t.category)) ||
    pool.find((t) => kw.some((k) => t.name.toLowerCase().includes(k))) ||
    pool[0];
  if (!hit) return null;
  usedImages.add(hit.image);
  return hit.image;
}
const img = (url, h = "2.1in", caption = "") =>
  url
    ? `<div class="phwrap"><img class="ph" style="height:${h}" src="${esc(url)}">${caption ? `<div class="phcap">${esc(caption)}</div>` : ""}</div>`
    : "";
const ISLANDS = [
  ["oahu", "Oahu"],
  ["maui", "Maui"],
  ["kauai", "Kauai"],
  ["big-island", "Big Island"],
];
const TYPES = CFG.situationTypes;
const UTM = "?utm_source=ebook&utm_medium=pdf&utm_campaign=hawaii_guide";
const link = (path) => `${SITE.domain}${path}${UTM}`;

const css = `
@page { size: 6in 9in; margin: 0.75in 0.65in; @bottom-center { content: counter(page); font-family: Georgia, serif; font-size: 9px; color: #7a8b93; } }
* { box-sizing: border-box; }
body { font-family: Georgia, 'Times New Roman', serif; color: #22333b; font-size: 11.5px; line-height: 1.62; margin: 0; }
h1,h2,h3,h4,.sans { font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif; }
.cover { page-break-after: always; height: 7.3in; display: flex; flex-direction: column; justify-content: center; text-align: center;
  background: linear-gradient(160deg, #06303f, #0a7ea4 70%, #0e9488); color: #fff; border-radius: 14px; padding: 40px; }
.cover .turtle { font-size: 64px; }
.cover h1 { font-size: 34px; margin: 18px 0 6px; color: #fff; letter-spacing: -0.5px; }
.cover .sub { color: #bfe3ec; font-size: 14px; }
.cover .brand { margin-top: 40px; font-weight: 800; font-size: 16px; color: #fff; }
.cover .brand em { color: #7ee8d8; font-style: normal; }
.chapter { page-break-before: always; }
h1.ch { font-size: 24px; color: #06303f; border-bottom: 3px solid #0e9488; padding-bottom: 8px; margin: 0 0 4px; }
.kicker { font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: #0a7ea4; font-weight: 700; margin-bottom: 4px; }
h2 { font-size: 15px; color: #0a5d74; margin: 18px 0 6px; }
h3 { font-size: 12.5px; color: #06303f; margin: 14px 0 4px; }
p { margin: 6px 0; }
.lead { font-size: 12.5px; color: #30444e; }
.tipbox { background: #eef7f5; border-left: 4px solid #0e9488; padding: 10px 14px; border-radius: 0 8px 8px 0; margin: 12px 0; page-break-inside: avoid; }
.tipbox h4 { margin: 0 0 6px; color: #0a5d74; }
.tipbox ul { margin: 0; padding-left: 18px; }
.tipbox li { margin: 3px 0; }
.resv { background: #fff7ed; border-left: 4px solid #b35309; padding: 10px 14px; border-radius: 0 8px 8px 0; margin: 12px 0; page-break-inside: avoid; }
.resv h4 { margin: 0 0 6px; color: #7c3a09; }
.faq dt { font-weight: 700; margin-top: 8px; }
.faq dd { margin: 2px 0 8px; }
.areas td, .areas th { border-bottom: 1px solid #dde7eb; padding: 6px 8px; text-align: left; vertical-align: top; font-size: 10.5px; }
.areas th { font-family: Arial, sans-serif; font-size: 10px; text-transform: uppercase; color: #0a5d74; }
.cta { background: linear-gradient(100deg, #0e9488, #0a7ea4); color: #fff; border-radius: 10px; padding: 14px 16px; margin: 16px 0; page-break-inside: avoid; }
.cta b { color: #fff; } .cta a { color: #d2f5ef; word-break: break-all; }
.toc td { padding: 4px 0; border-bottom: 1px dotted #c8d6dc; font-size: 11px; }
.footer-note { color: #7a8b93; font-size: 9.5px; margin-top: 20px; }
a { color: #0a7ea4; text-decoration: none; }
.pick { margin: 5px 0; padding-left: 14px; text-indent: -14px; }
.phwrap { margin: 10px 0; page-break-inside: avoid; }
.ph { width: 100%; object-fit: cover; border-radius: 10px; display: block; }
.phcap { font-size: 8.5px; color: #7a8b93; margin-top: 3px; font-family: Arial, sans-serif; }
.coverph { width: 100%; height: 1.9in; object-fit: cover; border-radius: 10px; margin-top: 26px; opacity: .92; }
`;

function reservationsBox(slug) {
  const spots = CFG.destinations[slug]?.reservationSpots?.filter((s) => s.opens) || [];
  if (!spots.length) return "";
  return `<div class="resv"><h4>⏰ Book-before-you-fly reservations</h4>${spots
    .map((s) => `<p><b>${esc(s.name)}</b> — ${esc(s.note)} ${esc(s.opens)}</p>`)
    .join("")}</div>`;
}

function areaTable(slug) {
  const areas = AREAS[slug] || [];
  if (!areas.length) return "";
  return `<h2>Where to stay on ${esc(CFG.destinations[slug].name)}</h2>
  <table class="areas" width="100%"><tr><th>Area</th><th>Best for</th><th>The honest take</th></tr>
  ${areas.map((a) => `<tr><td><b>${esc(a.area)}</b></td><td>${esc(a.bestFor)}</td><td>${esc(a.blurb)}</td></tr>`).join("")}</table>`;
}

function localPicks(islandName) {
  const picks = CURATED.filter((t) => t.island === islandName);
  if (!picks.length) return "";
  return `<h2>Our local picks</h2>${picks
    .map((t) => `<p class="pick">🌺 <b>${esc(t.name)}</b> — ${esc(t.tagline)}</p>`)
    .join("")}`;
}

function chapter(slug, name, typeSlug, g, type) {
  const dcfg = CFG.destinations[slug];
  const photo = photoFor(dcfg.islandLabel || name, g.pickCategories || [], g.pickKeywords || []);
  return `<div class="chapter">
  <div class="kicker">${esc(name)} · ${esc(type.label)}</div>
  <h1 class="ch">${esc(g.title)}</h1>
  ${img(photo, "1.8in")}
  ${g.intro.map((p) => `<p class="lead">${esc(p)}</p>`).join("")}
  ${g.sections.map((s) => `<h2>${esc(s.heading)}</h2><p>${esc(s.body)}</p>`).join("")}
  <div class="tipbox"><h4>Quick tips</h4><ul>${g.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>
  <div class="faq"><h2>FAQ</h2><dl>${g.faq.map((f) => `<dt>${esc(f.q)}</dt><dd>${esc(f.a)}</dd>`).join("")}</dl></div>
  <div class="cta"><b>🪄 Want this as a day-by-day plan?</b> Our free AI planner builds a ${esc(name)} itinerary around exactly this kind of trip — grouped by area, with drive times and the sell-out reservations flagged.<br>
  <a href="${link(`/plan/`)}&type=${typeSlug}&dest=${slug}">gohonu.com/plan</a></div>
</div>`;
}

function islandSection(slug, name) {
  const d = CFG.destinations[slug];
  const g = GUIDES[slug];
  const hero = photoFor(d.islandLabel || name, ["Boat Tour", "Snorkel", "Sightseeing Tour"], ["beach", "sunset", "coast"]);
  return `<div class="chapter">
  <div class="kicker">Island guide</div>
  <h1 class="ch">${esc(name)}</h1>
  ${img(hero, "2.4in")}
  <p class="lead">${esc(d.seasons)}</p>
  <p><b>Getting around:</b> ${esc(d.driveNote)}</p>
  ${reservationsBox(slug)}
  ${areaTable(slug)}
  ${localPicks(d.islandLabel || name)}
</div>
${TYPES.filter((t) => g?.[t.slug]).map((t) => chapter(slug, name, t.slug, g[t.slug], t)).join("")}`;
}

const toc = `<div class="chapter"><h1 class="ch">What's inside</h1><table class="toc" width="100%">
${ISLANDS.map(([slug, name]) => `<tr><td><b>${esc(name)}</b> — island guide, where to stay, local picks, then: ${TYPES.map((t) => t.label.toLowerCase()).join(" · ")}</td></tr>`).join("")}
<tr><td><b>The reservation cheat-sheet</b> — every permit and timed-entry that sells out, and exactly when to book it</td></tr>
</table>
<p class="footer-note">Every recommendation in this guide is bookable through our vetted local partners at gohonu.com — partners handle all bookings, payment and support. GoHonu may earn a commission at no cost to you.</p></div>`;

const cheatsheet = `<div class="chapter">
<div class="kicker">Do this before you fly</div>
<h1 class="ch">The Hawaii Reservation Cheat-Sheet</h1>
<p class="lead">These are the bookings that sell out on a timer. Set phone reminders for each one the day your trip is booked — this single page saves more trips than anything else in this guide.</p>
${ISLANDS.map(([slug, name]) => {
  const spots = CFG.destinations[slug]?.reservationSpots?.filter((s) => s.opens) || [];
  return spots.length
    ? `<h2>${esc(name)}</h2>${spots.map((s) => `<p><b>${esc(s.name)}</b><br>${esc(s.note)} <i>${esc(s.opens)}</i>${s.url ? `<br><a href="${esc(s.url)}">${esc(s.url)}</a>` : ""}</p>`).join("")}`
    : "";
}).join("")}
<div class="cta"><b>🔔 Don't want to remember any of this?</b> Tell us your dates at <a href="${link("/plan/")}">gohonu.com/plan</a> and we'll email you the moment each booking window opens for your trip.</div>
</div>`;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
<div class="cover">
  <div class="turtle">🐢</div>
  <h1>The Hawaii Planning Guide</h1>
  <div class="sub">Four islands, every kind of trip — by the locals at GoHonu.<br>Reservations, neighborhoods, honest picks, and the mistakes to skip.</div>
  <div class="brand">Go<em>Honu</em> · gohonu.com</div>
  ${(() => { const c = photoFor("Oahu", [], ["sunset", "catamaran", "sail", "waikiki", "beach"]); return c ? `<img class="coverph" src="${esc(c)}">` : ""; })()}
</div>
${toc}
${cheatsheet}
${ISLANDS.map(([slug, name]) => islandSection(slug, name)).join("")}
<div class="chapter"><h1 class="ch">Mahalo 🌺</h1>
<p class="lead">We built GoHonu to send visitors to the operators and places we'd send our own friends. If this guide helped, the best thing you can do is build your free day-by-day plan at <a href="${link("/plan/")}">gohonu.com/plan</a> — every booking made through it supports a local operator (and keeps this guide free).</p>
<p class="footer-note">© GoHonu · gohonu.com · This guide is free — share it with anyone planning a trip. Details like reservation rules can change; the live versions at gohonu.com/guides are always current.</p></div>
</body></html>`;

const outDir = path.join(ROOT, "assets", "downloads");
fs.mkdirSync(outDir, { recursive: true });
const htmlPath = path.join(outDir, "_ebook.html");
fs.writeFileSync(htmlPath, html);
const pdfPath = path.join(outDir, "gohonu-hawaii-guide.pdf");
execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless", "--disable-gpu", `--print-to-pdf=${pdfPath}`, "--no-pdf-header-footer", htmlPath,
]);
fs.unlinkSync(htmlPath);
const kb = Math.round(fs.statSync(pdfPath).size / 1024);
console.log(`built ${pdfPath} (${kb} KB)`);
