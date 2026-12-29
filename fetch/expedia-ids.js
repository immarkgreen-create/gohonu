#!/usr/bin/env node
/**
 * Resolve every hotel to its exact Expedia property ID -> data/expedia-hotels.json.
 *
 * How: Stay22's Allez resolver (stay22.com/allez/expedia) matches a hotel by
 * name + address + coords and 302s to an Expedia Partner link whose destination
 * carries `selected=<expedia hotel id>`. We read the Location header (never
 * following it), harvest the id, and build our own direct Expedia link at
 * build time (h<id>.Hotel-Information) tracked with OUR affcid/afflid —
 * specific hotel page, full commission, no middleman at runtime.
 *
 * Run: node fetch/expedia-ids.js          (only resolves hotels not yet mapped)
 *      node fetch/expedia-ids.js --all    (re-resolve everything)
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data", "expedia-hotels.json");
const SITE = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "tours.json"), "utf8")).site;
const DEST_HOTELS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "dest-hotels.json"), "utf8"));
const CURATED = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hotels.json"), "utf8"));

const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
const redoAll = process.argv.includes("--all");

const hotels = [];
for (const [place, list] of Object.entries(DEST_HOTELS)) {
  for (const h of list) if (h.slug) hotels.push({ key: h.slug, ...h, place });
}
for (const [area, list] of Object.entries(CURATED)) {
  for (const h of list) {
    if (h.expediaUrl) continue; // curated links already point at the exact page
    hotels.push({ key: `curated-${area}-${h.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, ...h, place: area });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function resolve(h) {
  const p = new URLSearchParams({ aid: SITE.stay22Aid, hotelname: h.name });
  if (h.address) p.set("address", h.address);
  if (h.lat != null && h.lng != null) {
    p.set("lat", h.lat);
    p.set("lng", h.lng);
  }
  const res = await fetch(`https://www.stay22.com/allez/expedia?${p}`, {
    redirect: "manual",
    headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
  });
  const loc = res.headers.get("location") || "";
  // destination is URL-encoded inside the partner link
  const dec = decodeURIComponent(loc);
  const sel = dec.match(/[?&]selected(?:=|%3D)(\d+)/) || dec.match(/selected%3D(\d+)/);
  const region = dec.match(/[?&]regionId(?:=|%3D)(\d+)/);
  if (!sel) return null;
  return { expediaId: sel[1], regionId: region ? region[1] : null, matchedVia: "stay22-allez" };
}

(async () => {
  let done = 0, ok = 0, fail = 0, skipped = 0;
  for (const h of hotels) {
    done++;
    if (!redoAll && existing[h.key]?.expediaId) {
      skipped++;
      continue;
    }
    try {
      const r = await resolve(h);
      if (r) {
        existing[h.key] = { name: h.name, ...r };
        ok++;
      } else {
        existing[h.key] = { name: h.name, expediaId: null };
        fail++;
      }
    } catch (e) {
      console.warn(`  ! ${h.name}: ${e.message}`);
      fail++;
    }
    if (done % 25 === 0) {
      fs.writeFileSync(OUT, JSON.stringify(existing, null, 1));
      console.log(`  …${done}/${hotels.length} (ok:${ok} fail:${fail} cached:${skipped})`);
    }
    await sleep(250);
  }
  fs.writeFileSync(OUT, JSON.stringify(existing, null, 1));
  const mapped = Object.values(existing).filter((x) => x.expediaId).length;
  console.log(`done: ${hotels.length} hotels, ${mapped} mapped to Expedia IDs (ok:${ok} fail:${fail} cached:${skipped}) -> data/expedia-hotels.json`);
})();
