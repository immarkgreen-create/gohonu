// Shared partner-inventory layer for the Netlify Functions.
// Reads the same data files the static build uses (shipped via included_files
// in netlify.toml) and exposes: destination config, a compact per-destination
// inventory for the planner prompt, and affiliate-link resolution. The model
// only ever references inventory items by id — links are built here, never by
// the model.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CANDIDATE_ROOTS = [
  process.cwd(),
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.."),
  "/var/task",
];

function loadJSON(rel) {
  for (const root of CANDIDATE_ROOTS) {
    const p = path.join(root, rel);
    try {
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {
      /* try next root */
    }
  }
  throw new Error(`data file not found: ${rel}`);
}

// Lazy singletons (cold-start once per lambda instance).
let _cache = null;
function data() {
  if (_cache) return _cache;
  const toursFile = loadJSON("data/tours.json");
  _cache = {
    site: toursFile.site,
    curated: toursFile.tours,
    config: loadJSON("data/destinations-config.json"),
    fh: (safe(() => loadJSON("data/fareharbor.json").tours) || []),
    ratings: safe(() => loadJSON("data/ratings.json")) || {},
    beyond: safe(() => loadJSON("data/beyond.json").destinations) || [],
    hotels: safe(() => loadJSON("data/hotels.json")) || {},
    destHotels: safe(() => loadJSON("data/dest-hotels.json")) || {},
    images: safe(() => loadJSON("data/images.json")) || {},
  };
  return _cache;
}
const safe = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

export const getSite = () => data().site;
export const getConfig = () => data().config;
export const getDestination = (slug) => data().config.destinations[slug] || null;
export const listDestinations = () => Object.keys(data().config.destinations);

/* ---------- price tier (mirrors build.js) ---------- */
const TIER_BY_CATEGORY = {
  attraction: 1, farm: 1, shuttle: 1, sup: 1, "walking tour": 1, "pop up attraction": 1,
  "rage room": 1, vr: 1, "paint and sip": 1, wellness: 1, sports: 1, "bike rental": 1,
  brewery: 1, distillery: 1,
  snorkel: 2, "guided tour": 2, hiking: 2, "eco tour": 2, "photography tour": 2, kayak: 2,
  dolphin: 2, "bike tour": 2, canoe: 2, catamaran: 2, rafting: 2, "history tour": 2, "city tour": 2,
  "bus tour": 2, surf: 2, parasail: 2, "whale watch": 2, "water activities": 2, self: 2, e: 2,
  "sightseeing tour": 2, transportation: 2, events: 2, rentals: 2,
  "boat tour": 3, scuba: 3, luau: 3, zipline: 3, sailing: 3, "atv/utv": 3, horse: 3, fishing: 3,
  "food tour": 3,
  "boat rental": 4, private: 4, "air activities": 4, "air tour": 4, airplane: 4,
};
export function priceTier(t) {
  const s = `${t.category || ""} ${t.tags || ""} ${t.name || ""}`.toLowerCase();
  const premium =
    (/\bprivate\b/.test(s) && !/semi[- ]?private/.test(s)) ||
    /\byacht\b|luxury|\bvip\b|helicopter|air tour|skydiv|submarine/.test(s);
  if (premium) return 4;
  const cat = (t.category || "").toLowerCase();
  if (TIER_BY_CATEGORY[cat]) return TIER_BY_CATEGORY[cat];
  if (/luau|zipline|scuba|\bdive\b|boat tour|\bsail/.test(s)) return 3;
  if (/snorkel|kayak|\bhike|bike|dolphin|whale|parasail|atv/.test(s)) return 2;
  if (/attraction|farm|museum|walking|shuttle|\bsurf|\bsup\b/.test(s)) return 1;
  return 2;
}
export const TIER_LABEL = { 1: "under $50", 2: "$50-100", 3: "$100-200", 4: "$200+" };

/* ---------- affiliate link builders (mirror build.js) ---------- */
export const expediaTrack = (url) => {
  const site = getSite();
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}affcid=${site.expediaAffcid}&afflid=${site.expediaAfflid}`;
};
export const stay22Hotel = (h) => {
  const site = getSite();
  const p = [`aid=${encodeURIComponent(site.stay22Aid)}`];
  if (h.name) p.push(`hotelname=${encodeURIComponent(h.name)}`);
  if (h.address) p.push(`address=${encodeURIComponent(h.address)}`);
  if (h.lat != null && h.lng != null) p.push(`lat=${h.lat}`, `lng=${h.lng}`);
  p.push("campaign=gohonu_planner");
  return `https://www.stay22.com/allez/expedia?${p.join("&")}`;
};
const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
function expediaIdFor(h) {
  const ids = (data()._expediaIds ||= safe(() => loadJSON("data/expedia-hotels.json")) || {});
  const byName = (data()._expediaByName ||= Object.fromEntries(
    Object.values(ids).filter((v) => v.expediaId).map((v) => [normName(v.name), v])
  ));
  const hit = (h.slug && ids[h.slug]) || byName[normName(h.name)];
  return hit && hit.expediaId ? hit : null;
}
// Priority: curated exact URL -> resolved Expedia property page -> Stay22 exact-hotel -> search.
export const hotelLink = (h) => {
  if (h.expediaUrl) return expediaTrack(h.expediaUrl);
  const ex = expediaIdFor(h);
  if (ex) return expediaTrack(`https://www.expedia.com/h${ex.expediaId}.Hotel-Information`);
  if (h.lat != null && h.lng != null) return stay22Hotel(h);
  return expediaTrack(`https://www.expedia.com/Hotel-Search?destination=${encodeURIComponent(h.expediaDest || h.name)}`);
};

// Viator links must carry our affiliate params even if the feed ever drops them.
export function viatorTrack(url) {
  try {
    const u = new URL(url);
    if (!u.searchParams.get("pid")) u.searchParams.set("pid", "P00111627");
    if (!u.searchParams.get("mcid")) u.searchParams.set("mcid", "42383");
    if (!u.searchParams.get("medium")) u.searchParams.set("medium", "link");
    return u.toString();
  } catch {
    return url;
  }
}

export function carsLink() {
  return "https://www.discovercars.com/?a_aid=GoHonu";
}

/* ---------- area assignment ---------- */
function nearestArea(dest, lat, lng) {
  if (lat == null || lng == null || !dest.areas?.length) return dest.areas?.[0]?.key || "";
  let best = dest.areas[0], bd = Infinity;
  for (const a of dest.areas) {
    const d = (a.lat - lat) ** 2 + (a.lng - lng) ** 2;
    if (d < bd) {
      bd = d;
      best = a;
    }
  }
  return best.key;
}
function keywordArea(dest, name) {
  const n = (name || "").toLowerCase();
  for (const a of dest.areas || []) {
    const words = a.name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
    if (words.some((w) => n.includes(w))) return a.key;
  }
  return dest.areas?.[0]?.key || "";
}

/* ---------- inventory ---------- */
const score = (t) => (t.rating ? t.rating * Math.log10((Number(t.reviews) || 0) + 10) : -1);

export function getInventory(slug, { maxTours = 60 } = {}) {
  const dest = getDestination(slug);
  if (!dest) return null;
  const d = data();
  let tours = [];

  if (dest.sources.tours.provider === "fareharbor") {
    const island = dest.sources.tours.island;
    const curatedIds = new Set(
      d.curated.filter((t) => t.booking?.provider === "fareharbor").map((t) => String(t.booking.itemId))
    );
    tours = d.fh
      .filter((t) => t.island === island)
      .map((t) => {
        const r = d.ratings[(t.company || "").toLowerCase()] || {};
        return {
          id: t.slug,
          name: t.name,
          category: t.category,
          company: t.company,
          area: nearestArea(dest, t.locationLat, t.locationLong),
          tier: priceTier(t),
          rating: r.rating || null,
          reviews: r.reviews || null,
          avail: t.availNext30 || 0,
          localPick: curatedIds.has(String(t.itemId)),
          image: t.image || d.images[t.slug] || null,
          bookUrl: t.bookingUrl,
          partner: `${t.company} via FareHarbor`,
          detailPath: `/tours/${t.slug}/`,
        };
      })
      .sort((a, b) => Number(b.localPick) - Number(a.localPick) || score(b) - score(a))
      .slice(0, maxTours);
  } else {
    const bd = d.beyond.find((x) => x.slug === dest.sources.tours.slug);
    tours = (bd?.tours || []).map((t, i) => ({
      id: `${dest.sources.tours.slug}-v${i}`,
      name: t.name,
      category: t.category,
      company: "Viator",
      area: keywordArea(dest, t.name),
      tier: t.priceFrom != null ? (t.priceFrom < 50 ? 1 : t.priceFrom < 100 ? 2 : t.priceFrom < 200 ? 3 : 4) : 2,
      priceFrom: t.priceFrom ?? null,
      rating: t.rating || null,
      reviews: t.reviewCount || null,
      duration: t.duration || null,
      localPick: false,
      image: t.image || null,
      bookUrl: viatorTrack(t.bookingUrl),
      partner: "Viator",
      detailPath: null,
    }));
  }

  let hotels = [];
  if (dest.sources.hotels?.curated) {
    hotels = dest.sources.hotels.curated.flatMap((k) => d.hotels[k] || []);
  } else if (dest.sources.hotels?.discovered) {
    hotels = d.destHotels[dest.sources.hotels.discovered] || [];
  }
  hotels = hotels.map((h, i) => ({
    id: h.slug || `${slug}-h${i}`,
    name: h.name,
    area: h.area || null,
    rating: h.rating || null,
    reviews: h.reviews || null,
    tier: h.priceLevel || (h.priceFrom ? (h.priceFrom < 150 ? 2 : h.priceFrom < 350 ? 3 : 4) : null),
    bookUrl: hotelLink(h),
    image: h.image || null,
  }));

  return { dest, tours, hotels };
}

/* ---------- stable prompt rendering (byte-stable per destination => cacheable) ---------- */
export function inventoryPrompt(slug) {
  const inv = getInventory(slug);
  if (!inv) return null;
  const { dest, tours, hotels } = inv;
  const areaNames = Object.fromEntries((dest.areas || []).map((a) => [a.key, a.name]));
  const lines = [];
  lines.push(`DESTINATION: ${dest.name} (${dest.country})`);
  lines.push(`AREAS: ${(dest.areas || []).map((a) => `${a.key} = ${a.name}`).join("; ")}`);
  lines.push(`DRIVING: ${dest.driveNote}`);
  lines.push(`SEASONS: ${dest.seasons}`);
  lines.push(`RESERVATION-REQUIRED SPOTS (flag these when relevant to the trip):`);
  for (const r of dest.reservationSpots || []) {
    lines.push(`- ${r.name} [area:${r.area}] — ${r.note} ${r.opens}`.trim());
  }
  lines.push("");
  lines.push(`BOOKABLE TOURS & ACTIVITIES (the ONLY bookable inventory — reference by id):`);
  for (const t of tours) {
    lines.push(
      `- id:${t.id} | ${t.name} | ${t.category} | area:${t.area || "any"} | price:${
        t.priceFrom != null ? "from $" + t.priceFrom : TIER_LABEL[t.tier]
      }${t.duration ? " | " + t.duration : ""}${t.rating ? ` | ${t.rating}★(${t.reviews || 0})` : ""}${
        t.localPick ? " | LOCAL PICK" : ""
      }`
    );
  }
  lines.push("");
  lines.push(`BOOKABLE HOTELS (reference by id when suggesting where to stay):`);
  for (const h of hotels.slice(0, 20)) {
    lines.push(
      `- id:${h.id} | ${h.name}${h.area ? ` | ${areaNames[h.area] || h.area}` : ""}${
        h.rating ? ` | ${h.rating}★(${h.reviews || 0})` : ""
      }${h.tier ? ` | ${"$".repeat(h.tier)}` : ""}`
    );
  }
  return lines.join("\n");
}

/* ---------- resolve model output -> affiliate links ---------- */
export function resolvePlan(slug, plan) {
  const inv = getInventory(slug, { maxTours: 500 });
  if (!inv) return plan;
  const tourById = new Map(inv.tours.map((t) => [t.id, t]));
  const hotelById = new Map(inv.hotels.map((h) => [h.id, h]));
  const areaNames = Object.fromEntries((inv.dest.areas || []).map((a) => [a.key, a.name]));

  const attach = (item) => {
    if (!item) return item;
    if (item.tourId && tourById.has(item.tourId)) {
      const t = tourById.get(item.tourId);
      item.booking = {
        url: t.bookUrl,
        partner: t.partner,
        image: t.image,
        rating: t.rating,
        reviews: t.reviews,
        price: t.priceFrom != null ? `from $${t.priceFrom}` : TIER_LABEL[t.tier],
        localPick: !!t.localPick,
        detailPath: t.detailPath,
        name: t.name,
      };
    } else if (item.tourId) {
      // Model referenced an id we don't have -> treat as a free/own-steam activity.
      item.tourId = null;
    }
    return item;
  };

  for (const day of plan.days || []) {
    day.areaName = areaNames[day.area] || day.area;
    (day.items || []).forEach(attach);
    if (day.rainyBackup) attach(day.rainyBackup);
  }
  if (plan.staySuggestion?.hotelId && hotelById.has(plan.staySuggestion.hotelId)) {
    const h = hotelById.get(plan.staySuggestion.hotelId);
    plan.staySuggestion.booking = { url: h.bookUrl, name: h.name, rating: h.rating, image: h.image };
  }
  plan.carLink = carsLink();
  plan.staysPath = `/stays/${slug}/`;
  return plan;
}
