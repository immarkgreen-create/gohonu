// Site-wide link audit over the built public/ directory.
//   node test/link-audit.mjs            structural audit (internal links + affiliate codes)
//   node test/link-audit.mjs --live     also live-check a sample of external links per host
//
// Checks:
//  1. Every internal href/src resolves to a file in public/ (or a known redirect/function route).
//  2. Every external affiliate link carries the right tracking code for its host.
//  3. Every hotel link is a SPECIFIC-property link (expedia h<id>/selected= or curated URL or
//     Stay22 exact-hotel resolver) — never a generic hotel search.
import fs from "node:fs";
import path from "node:path";

const PUB = path.resolve("public");
const LIVE = process.argv.includes("--live");

const htmlFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".html")) htmlFiles.push(p);
  }
})(PUB);

// Routes served by redirects/functions rather than files on disk.
const VIRTUAL = [/^\/stay(\/|$)/, /^\/tours\/?$/, /^\/islands\/?$/, /^\/p\//, /^\/api\//];

const internalBad = [];
const external = new Map(); // url -> Set(pages)
let internalCount = 0;

for (const file of htmlFiles) {
  const html = fs.readFileSync(file, "utf8");
  const page = "/" + path.relative(PUB, file).replace(/index\.html$/, "");
  for (const m of html.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    let u = m[1].trim();
    if (!u || u.startsWith("mailto:") || u.startsWith("data:") || u.startsWith("javascript:")) continue;
    if (/^https?:\/\//.test(u)) {
      const set = external.get(u) || new Set();
      set.add(page);
      external.set(u, set);
      continue;
    }
    internalCount++;
    const clean = u.split("?")[0];
    if (VIRTUAL.some((re) => re.test(clean))) continue;
    const target = path.join(PUB, clean);
    const candidates = [target, path.join(target, "index.html")];
    if (!candidates.some((c) => fs.existsSync(c))) internalBad.push(`${page} -> ${u}`);
  }
}

// ---- affiliate code rules per host ----
const RULES = [
  { host: /fareharbor\.com\/embeds\/(book|script|calendar|api)/, re: /./, label: "fareharbor-embed" }, // calendars/api embeds carry ref inside booking flow
  { host: /fareharbor\.com\/embeds\/book/, re: /(asn-ref|ref)=everythinghawaiitravel/, label: "fareharbor booking ref" },
  { host: /viator\.com/, re: /pid=P00111627/, label: "viator pid" },
  { host: /expedia\.com/, re: /affcid=/, label: "expedia affcid", exempt: /creator\.expediagroup\.com/ },
  { host: /stay22\.com\/(allez|embed)/, re: /aid=/, label: "stay22 aid" },
  { host: /aviasales\.com/, re: /marker=/, label: "aviasales marker" },
  { host: /discovercars\.com/, re: /(a_aid|aff-code)/, label: "discovercars a_aid" },
];
const affBad = [];
const hotelGeneric = [];
for (const [url, pages] of external) {
  for (const rule of RULES.slice(1)) {
    if (rule.host.test(url) && !(rule.exempt && rule.exempt.test(url)) && !rule.re.test(url)) {
      // widget scripts don't need params
      if (/widgets?\.js|\.js(\?|$)|googletagmanager|gtag/.test(url)) continue;
      affBad.push(`[${rule.label}] ${url}  (on ${[...pages][0]})`);
    }
  }
  // hotel-specificity: any expedia Hotel-Search link used as a HOTEL card is generic
  if (/expedia\.com\/Hotel-Search/.test(url) && !/selected=\d+/.test(url)) {
    // allowed only as "See all on Expedia" area links, which include destination= and come from stays pages
    if (!/destination=/.test(url)) hotelGeneric.push(`${url} (on ${[...pages][0]})`);
  }
}

// how specific are the hotel-card links now?
let specific = 0, stay22exact = 0, searchFallback = 0, curatedExact = 0;
for (const url of external.keys()) {
  if (/expedia\.com\/h\d+\.Hotel-Information/.test(url)) specific++;
  else if (/expedia\.com\/[^?]*\.Hotel-Information/.test(url)) curatedExact++;
  else if (/stay22\.com\/allez/.test(url) && /hotelname=/.test(url)) stay22exact++;
  else if (/expedia\.com\/Hotel-Search\?destination=/.test(url)) searchFallback++;
}

console.log(`pages: ${htmlFiles.length}, internal links checked: ${internalCount}, unique external: ${external.size}`);
console.log(`internal broken: ${internalBad.length}`);
internalBad.slice(0, 20).forEach((l) => console.log("  ✗ " + l));
console.log(`affiliate-code violations: ${affBad.length}`);
affBad.slice(0, 20).forEach((l) => console.log("  ✗ " + l));
console.log(`hotel links: ${specific} direct Expedia property pages (h<id>), ${curatedExact} curated exact pages, ${stay22exact} Stay22 exact-hotel resolver, ${searchFallback} area-search ("See all") links`);
console.log(`generic hotel-card links (should be 0): ${hotelGeneric.length}`);
hotelGeneric.slice(0, 10).forEach((l) => console.log("  ✗ " + l));

// ---- optional live sampling ----
if (LIVE) {
  const byHost = {};
  for (const url of external.keys()) {
    try {
      const h = new URL(url).hostname.replace(/^www\./, "");
      (byHost[h] ||= []).push(url);
    } catch {}
  }
  const sample = [];
  for (const [h, urls] of Object.entries(byHost)) {
    for (let i = 0; i < Math.min(urls.length, h.includes("fareharbor") ? 8 : 4); i++) {
      sample.push(urls[Math.floor((i * urls.length) / Math.min(urls.length, 8))]);
    }
  }
  console.log(`\nlive-checking ${sample.length} sampled external links…`);
  const results = { ok: 0, blocked: 0, bad: [] };
  for (const url of sample) {
    try {
      const res = await fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(12000),
        headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36" },
      });
      if (res.status < 400 || res.status === 403 || res.status === 429) {
        // 403/429 = bot protection, link itself fine in a real browser
        res.status < 400 ? results.ok++ : results.blocked++;
      } else results.bad.push(`${res.status} ${url}`);
    } catch (e) {
      results.bad.push(`ERR(${e.name}) ${url}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(`live: ${results.ok} ok, ${results.blocked} bot-blocked (fine in browsers), ${results.bad.length} genuinely bad`);
  results.bad.forEach((l) => console.log("  ✗ " + l));
}

const failed = internalBad.length + affBad.length + hotelGeneric.length;
console.log(failed ? `\nAUDIT FAILED (${failed} issues)` : "\nAUDIT PASSED");
process.exit(failed ? 1 : 0);
