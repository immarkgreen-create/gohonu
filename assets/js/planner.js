/* GoHonu trip planner — client. Reads window.GH_PLANNER (inlined by build.js):
   { destinations: {slug:{name, areas:[{key,name}], hasSpots}}, presets: {typeSlug: preset} } */
(function () {
  "use strict";
  var CFG = window.GH_PLANNER || { destinations: {}, presets: {} };
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return [].slice.call((el || document).querySelectorAll(s)); };
  var form = $("#planner-form");
  if (!form) return;

  function track(ev, dest) {
    try {
      fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: ev, destination: dest || destSlug() }) });
    } catch (e) {}
    try { if (window.gtag) gtag("event", ev, { destination: dest || destSlug() }); } catch (e) {}
  }
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };

  /* ---------- form wiring ---------- */
  var destSel = $("#pf-dest");
  function destSlug() { return destSel.value; }
  function fillAreas() {
    var d = CFG.destinations[destSlug()];
    var sel = $("#pf-area");
    sel.innerHTML = '<option value="">Not sure yet — suggest one</option>' +
      (d ? d.areas.map(function (a) { return '<option value="' + esc(a.name) + '">' + esc(a.name) + "</option>"; }).join("") : "");
  }
  destSel.addEventListener("change", fillAreas);

  // chip groups (single + multi select)
  $$(".pf-chips").forEach(function (group) {
    group.addEventListener("click", function (e) {
      var b = e.target.closest(".pf-chip");
      if (!b) return;
      if (group.getAttribute("data-multi") === "1") b.classList.toggle("active");
      else { $$(".pf-chip", group).forEach(function (x) { x.classList.remove("active"); }); b.classList.add("active"); }
    });
  });
  function chipVal(id) { var a = $("#" + id + " .pf-chip.active"); return a ? a.getAttribute("data-v") : null; }
  function chipVals(id) { return $$("#" + id + " .pf-chip.active").map(function (b) { return b.getAttribute("data-v"); }); }

  // kids ages
  var kidsWrap = $("#pf-kids");
  $("#pf-add-kid").addEventListener("click", function () {
    if ($$(".pf-kid", kidsWrap).length >= 6) return;
    var inp = document.createElement("input");
    inp.type = "number"; inp.min = 0; inp.max = 17; inp.value = 5; inp.className = "pf-kid"; inp.setAttribute("aria-label", "Child age");
    kidsWrap.insertBefore(inp, $("#pf-add-kid"));
  });
  kidsWrap.addEventListener("dblclick", function (e) { if (e.target.classList.contains("pf-kid")) e.target.remove(); });

  // date defaults + prefill from query params
  (function init() {
    var qp = new URLSearchParams(location.search);
    var t = new Date(); var start = new Date(t.getTime() + 30 * 864e5); var end = new Date(t.getTime() + 35 * 864e5);
    var iso = function (d) { return d.toISOString().slice(0, 10); };
    $("#pf-start").value = iso(start); $("#pf-end").value = iso(end);
    $("#pf-start").min = iso(t); $("#pf-end").min = iso(t);
    var dest = qp.get("dest");
    if (dest && CFG.destinations[dest]) destSel.value = dest;
    fillAreas();
    var preset = CFG.presets[qp.get("type")];
    if (preset) {
      if (preset.pace) setChip("pf-pace", preset.pace);
      if (preset.budget) setChip("pf-budget", preset.budget);
      (preset.interests || []).forEach(function (i) { setChip("pf-interests", i, true); });
      if (preset.kids) $("#pf-add-kid").click();
    }
    if (qp.get("area")) $("#pf-area").value = qp.get("area");
  })();
  function setChip(id, v, additive) {
    var b = $("#" + id + ' .pf-chip[data-v="' + v + '"]');
    if (!b) return;
    if (!additive) $$("#" + id + " .pf-chip").forEach(function (x) { x.classList.remove("active"); });
    b.classList.add("active");
  }

  /* ---------- generation ---------- */
  var out = $("#planner-result");
  var statusEl = $("#planner-status");
  var currentPlan = null, currentPlanId = null, currentShareUrl = null;
  var WAIT_LINES = [
    "Checking which days fit which side of the island…",
    "Matching tours from our partner catalog…",
    "Sanity-checking drive times…",
    "Picking rainy-day backups…",
    "Flagging reservations that sell out…",
    "Almost there — formatting your days…"
  ];

  form.addEventListener("submit", function (e) { e.preventDefault(); generate(null); });

  function params(edit) {
    var p = {
      destination: destSlug(),
      startDate: $("#pf-start").value,
      endDate: $("#pf-end").value,
      stayArea: $("#pf-area").value,
      adults: Number($("#pf-adults").value) || 2,
      kids: $$(".pf-kid", kidsWrap).map(function (i) { return Number(i.value) || 0; }),
      budget: chipVal("pf-budget") || "mid",
      pace: chipVal("pf-pace") || "balanced",
      interests: chipVals("pf-interests"),
      notes: $("#pf-notes").value
    };
    if (edit) { p.edit = edit; p.basePlanId = currentPlanId; }
    return p;
  }

  function generate(edit) {
    var p = params(edit);
    if (!p.destination) return setStatus("Pick a destination first.", true);
    if (!p.startDate || !p.endDate || p.endDate <= p.startDate) return setStatus("Check your dates — the trip needs at least one night.", true);
    track(edit ? "planner_start" : "planner_start");
    lock(true);
    out.innerHTML = "";
    var li = 0;
    setStatus("🐢 Building your " + (CFG.destinations[p.destination] || {}).name + " plan… " + WAIT_LINES[0]);
    var waitTimer = setInterval(function () { li = (li + 1) % WAIT_LINES.length; setStatus("🐢 Still working… " + WAIT_LINES[li]); }, 7000);

    fetch("/api/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) })
      .then(function (res) {
        if (!res.ok && res.headers.get("content-type") && res.headers.get("content-type").indexOf("json") > -1) {
          return res.json().then(function (j) { throw new Error(j.error || "Request failed"); });
        }
        if (!res.body) throw new Error("Streaming not supported in this browser.");
        return readSSE(res.body, function (ev, dat) {
          if (ev === "plan") {
            currentPlan = dat.plan; currentPlanId = dat.planId; currentShareUrl = dat.shareUrl;
            renderPlan(dat.plan);
            track("plan_complete_client");
          } else if (ev === "error") {
            throw new Error(dat.message || "Planner error");
          }
        });
      })
      .then(function () { setStatus(""); })
      .catch(function (err) { setStatus(err.message || "Something went wrong — please try again.", true); })
      .finally(function () { clearInterval(waitTimer); lock(false); });
  }

  function readSSE(body, onEvent) {
    var reader = body.getReader(); var dec = new TextDecoder(); var buf = "";
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return;
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split("\n\n"); buf = parts.pop();
        parts.forEach(function (chunk) {
          var ev = (chunk.match(/^event: (.+)$/m) || [])[1];
          var dat = (chunk.match(/^data: (.+)$/m) || [])[1];
          if (ev && dat) onEvent(ev, JSON.parse(dat));
        });
        return pump();
      });
    }
    return pump();
  }

  function lock(b) { $("#pf-go").disabled = b; $("#pf-go").textContent = b ? "Planning…" : "✨ Plan my trip"; }
  function setStatus(msg, isErr) {
    statusEl.textContent = msg || "";
    statusEl.className = "planner-status" + (isErr ? " planner-status--err" : "");
  }

  /* ---------- rendering ---------- */
  var TIME_LABEL = { early: "Early", morning: "Morning", midday: "Midday", afternoon: "Afternoon", sunset: "Sunset", evening: "Evening" };
  var KIND_ICON = { tour: "🎟️", free: "🌺", food: "🍽️", rest: "🏖️", transfer: "🚗" };

  function itemHTML(i) {
    var b = i.booking;
    return '<div class="pl-item">' +
      '<div class="pl-item-meta">' + (KIND_ICON[i.kind] || "") + " " + esc(TIME_LABEL[i.time] || i.time) +
        (i.driveFromPrev ? " · 🚗 " + esc(i.driveFromPrev) : "") + (i.durationHint ? " · " + esc(i.durationHint) : "") + "</div>" +
      '<div class="pl-item-name">' + esc(b ? b.name : i.name) +
        (b && b.localPick ? ' <span class="pl-badge pl-badge--pick">Local pick</span>' : "") +
        (i.reservationRequired ? ' <span class="pl-badge pl-badge--resv">Reservation required</span>' : "") + "</div>" +
      '<div class="pl-item-why">' + esc(i.why || "") + "</div>" +
      (b ? '<div class="pl-item-book"><a class="btn btn--book pl-book" data-book data-kind="tour" data-partner="planner" target="_blank" rel="noopener sponsored" href="' + esc(b.url) + '">Book now' + (b.price ? " · " + esc(b.price) : "") + "</a>" +
        (b.rating ? ' <span class="muted">★ ' + b.rating + (b.reviews ? " (" + Number(b.reviews).toLocaleString() + ")" : "") + " · " + esc(b.partner || "") + "</span>" : "") + "</div>" : "") +
      "</div>";
  }

  function renderPlan(plan) {
    var h = '<div class="pl-head"><h2>Your ' + plan.days.length + "-day " + esc(plan.meta.destinationName) + " plan</h2>" +
      '<p class="pl-summary">' + esc(plan.summary || "") + "</p>" +
      '<div class="pl-actions">' +
      '<button class="pl-act" id="pl-share">🔗 Share</button>' +
      '<button class="pl-act" id="pl-email">✉️ Email me this plan</button>' +
      '<button class="pl-act" id="pl-save">💾 Save</button>' +
      "</div></div>";

    if (plan.staySuggestion) {
      h += '<section class="pl-card"><h3>🏨 Where to stay</h3><p>' + esc(plan.staySuggestion.note) + "</p>" +
        (plan.staySuggestion.booking ? '<a class="btn btn--book" data-book data-kind="stay" target="_blank" rel="noopener sponsored" href="' + esc(plan.staySuggestion.booking.url) + '">Check prices: ' + esc(plan.staySuggestion.booking.name) + "</a> " : "") +
        '<a class="pl-more" href="' + esc(plan.staysPath || "#") + '">Compare more hotels →</a></section>';
    }

    if ((plan.reservations || []).length) {
      h += '<section class="pl-card pl-card--resv"><h3>⏰ Book these before you go</h3>' +
        plan.reservations.map(function (r) {
          return '<div class="pl-resv"><b>' + esc(r.name) + "</b> <span>(" + esc(r.daySuggestion) + ")</span><br>" + esc(r.opens) + "</div>";
        }).join("") +
        '<form class="pl-alert-form" id="pl-alert-form"><input type="email" required placeholder="you@email.com" aria-label="Email for alerts">' +
        '<button type="submit">Remind me when booking opens</button></form><div class="pl-alert-done" hidden>✅ We\'ll email you when these windows open.</div></section>';
    }

    h += plan.days.map(function (d) {
      return '<section class="pl-day"><div class="pl-day-head"><h3>Day ' + d.day + (d.date ? " · " + esc(d.date) : "") + " — " + esc(d.title) + "</h3>" +
        '<span class="pl-area">📍 ' + esc(d.areaName || d.area) + "</span></div>" +
        (d.items || []).map(itemHTML).join("") +
        (d.rainyBackup ? '<div class="pl-rain"><b>🌧️ Rainy-day backup:</b> ' + esc(d.rainyBackup.booking ? d.rainyBackup.booking.name : d.rainyBackup.name) + " — " + esc(d.rainyBackup.note) +
          (d.rainyBackup.booking ? ' <a data-book target="_blank" rel="noopener sponsored" href="' + esc(d.rainyBackup.booking.url) + '">Book →</a>' : "") + "</div>" : "") +
        "</section>";
    }).join("");

    h += '<section class="pl-card"><h3>✏️ Tweak this plan</h3><div class="pf-chips" id="pl-edit-chips">' +
      ['Make it cheaper', 'More kid-friendly', 'Fewer long drives', 'More adventure', 'More food & culture', 'Slower pace'].map(function (c) {
        return '<button type="button" class="pf-chip" data-v="' + c + '">' + c + "</button>";
      }).join("") + "</div>" +
      '<div class="pl-edit-row"><select id="pl-swap-day"><option value="">Swap a day…</option>' +
      plan.days.map(function (d) { return '<option value="' + d.day + '">Swap day ' + d.day + "</option>"; }).join("") + "</select>" +
      '<input id="pl-edit-text" placeholder="…or tell us anything: “add a luau”, “no boats”">' +
      '<button class="btn btn--book" id="pl-edit-go">Regenerate</button></div>' +
      '<p class="muted" style="font-size:.8rem">🚗 Need wheels? <a href="' + esc(plan.carLink || "/cars/") + '" data-book data-kind="car" target="_blank" rel="noopener sponsored">Compare rental cars →</a></p></section>';

    out.innerHTML = h;
    out.scrollIntoView({ behavior: "smooth", block: "start" });

    $("#pl-share").addEventListener("click", share);
    $("#pl-email").addEventListener("click", emailModal);
    $("#pl-save").addEventListener("click", savePlan);
    $("#pl-edit-go").addEventListener("click", function () {
      var parts = [];
      $$("#pl-edit-chips .pf-chip.active").forEach(function (b) { parts.push(b.getAttribute("data-v")); });
      var sd = $("#pl-swap-day").value; if (sd) parts.push("Replace day " + sd + " with something different");
      var txt = $("#pl-edit-text").value.trim(); if (txt) parts.push(txt);
      if (!parts.length) return setStatus("Pick a tweak or type one first.", true);
      generate(parts.join("; "));
    });
    var af = $("#pl-alert-form");
    if (af) af.addEventListener("submit", function (e) {
      e.preventDefault();
      subscribe(af.querySelector("input").value, "alert-reservation").then(function (ok) {
        if (ok) { af.hidden = true; $(".pl-alert-done", af.parentElement).hidden = false; }
      });
    });
    out.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("a[data-book]")) track("plan_book_click");
    });
  }

  /* ---------- share / email / save ---------- */
  function share() {
    if (!currentShareUrl) return;
    track("plan_share");
    if (navigator.share) {
      navigator.share({ title: "My " + currentPlan.meta.destinationName + " itinerary", url: currentShareUrl }).catch(function () {});
    } else {
      navigator.clipboard.writeText(currentShareUrl).then(function () { setStatus("Link copied: " + currentShareUrl); });
    }
  }
  function subscribe(email, type, tipsOptIn) {
    return fetch("/api/subscribe", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: email, type: type, destination: destSlug(),
        startDate: $("#pf-start").value, endDate: $("#pf-end").value,
        planId: currentPlanId, tipsOptIn: !!tipsOptIn
      })
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }
  function emailModal() {
    var m = $("#pl-modal");
    m.hidden = false;
    $("#pl-modal-send").onclick = function () {
      var email = $("#pl-modal-email").value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return;
      $("#pl-modal-send").disabled = true;
      subscribe(email, "plan-email", $("#pl-modal-optin").checked).then(function (ok) {
        $("#pl-modal-body").innerHTML = ok
          ? "<p>📬 Sent! Check your inbox (and spam, the first time).</p><p class='muted'>Your plan also lives at:<br><a href='" + esc(currentShareUrl) + "'>" + esc(currentShareUrl) + "</a></p>"
          : "<p>Saved your email — the plan link is:<br><a href='" + esc(currentShareUrl) + "'>" + esc(currentShareUrl) + "</a></p>";
      });
    };
    $("#pl-modal-close").onclick = function () { m.hidden = true; };
  }
  function savePlan() {
    try {
      var saved = JSON.parse(localStorage.getItem("gh_plans") || "[]");
      if (currentPlanId && !saved.some(function (s) { return s.id === currentPlanId; })) {
        saved.unshift({ id: currentPlanId, url: currentShareUrl, dest: currentPlan.meta.destinationName, days: currentPlan.days.length, ts: Date.now() });
        localStorage.setItem("gh_plans", JSON.stringify(saved.slice(0, 20)));
      }
      renderSaved();
      setStatus("Saved on this device — find it under “My saved plans” below.");
    } catch (e) {}
  }
  function renderSaved() {
    var box = $("#planner-saved");
    try {
      var saved = JSON.parse(localStorage.getItem("gh_plans") || "[]");
      if (!saved.length) { box.hidden = true; return; }
      box.hidden = false;
      $("#planner-saved-list").innerHTML = saved.map(function (s) {
        return '<a class="pl-saved" href="' + esc(s.url) + '">🐢 ' + s.days + "-day " + esc(s.dest) + ' plan <span class="muted">' + new Date(s.ts).toLocaleDateString() + "</span></a>";
      }).join("");
    } catch (e) {}
  }
  renderSaved();
})();
