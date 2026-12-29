/* Honu 🐢 — GoHonu's on-site Hawaii assistant widget. Site-wide floating
   button + slide-out chat panel; streams answers from /api/chat. */
(function () {
  "use strict";
  if (window.__honu) return;
  window.__honu = 1;
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  // minimal formatting: **bold**, site-relative links, newlines
  function fmt(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])(\/(?:plan|guides|islands|stays|tours|flights|cars|beyond|attractions)\/[A-Za-z0-9\-\/]*)/g, '$1<a href="$2">$2</a>')
      .replace(/\n/g, "<br>");
  }
  var SUGGESTIONS = [
    "Which island is best for first-timers?",
    "When do Haleakalā sunrise reservations open?",
    "We're coming by cruise ship — what can we do in Kahului?",
    "Is Hanauma Bay worth it with kids?",
    "What's a realistic Road to Hana plan?"
  ];

  /* ---------- DOM ---------- */
  var root = document.createElement("div");
  root.id = "honu-root";
  root.innerHTML =
    '<div id="honu-bubble" hidden><span>Aloha, I\'m <b>Honu</b>! 🌺 Ask me anything about Hawaii.</span><button id="honu-bubble-x" aria-label="Dismiss">×</button></div>' +
    '<button id="honu-btn" aria-label="Chat with Honu, our Hawaii assistant"><span id="honu-glyph">🐢</span></button>' +
    '<div id="honu-walker" hidden><span id="honu-wface"><span id="honu-wglyph">🐢</span></span></div>' +
    '<button id="honu-stop" hidden aria-label="Stop Honu strolling" title="Stop Honu strolling">✕</button>' +
    '<div id="honu-panel" hidden>' +
    '  <div id="honu-head"><span class="honu-face">🐢</span><div><b>Honu</b><small>GoHonu\'s local Hawaii guide · AI</small></div><button id="honu-close" aria-label="Close">×</button></div>' +
    '  <div id="honu-msgs"></div>' +
    '  <div id="honu-chips"></div>' +
    '  <form id="honu-form"><input id="honu-in" autocomplete="off" maxlength="600" placeholder="Ask about Hawaii…" aria-label="Ask Honu"><button type="submit" aria-label="Send">➤</button></form>' +
    '  <div id="honu-foot">Answers are AI-generated — double-check the big stuff. Prices &amp; availability live on partner pages.</div>' +
    "</div>";
  document.body.appendChild(root);

  var $ = function (id) { return document.getElementById(id); };
  var panel = $("honu-panel"), msgs = $("honu-msgs"), input = $("honu-in"), chipsEl = $("honu-chips");
  var history = [];
  try { history = JSON.parse(sessionStorage.getItem("honu_chat") || "[]"); } catch (e) {}
  var busy = false;

  function track(ev) {
    try { fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: ev, destination: "all" }) }); } catch (e) {}
    try { if (window.gtag) gtag("event", ev, {}); } catch (e) {}
  }
  function save() { try { sessionStorage.setItem("honu_chat", JSON.stringify(history.slice(-12))); } catch (e) {} }
  function addMsg(role, html) {
    var d = document.createElement("div");
    d.className = "honu-m honu-m--" + role;
    d.innerHTML = html;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  }
  function renderChips() {
    chipsEl.innerHTML = history.length ? "" : SUGGESTIONS.map(function (s) { return '<button type="button" class="honu-chip">' + esc(s) + "</button>"; }).join("");
  }
  function renderHistory() {
    msgs.innerHTML = "";
    if (!history.length) addMsg("assistant", fmt("Aloha! I'm Honu, GoHonu's resident sea turtle 🐢 — ask me anything about visiting Hawaii: islands, beaches, reservations, cruise days, whatever you're wondering."));
    history.forEach(function (m) { addMsg(m.role, fmt(m.content)); });
    renderChips();
  }

  function openPanel() {
    panel.hidden = false;
    $("honu-bubble").hidden = true;
    $("honu-btn").classList.add("honu-btn--open");
    renderHistory();
    if (window.innerWidth > 640) input.focus();
    track("chat_open");
  }
  function closePanel() {
    panel.hidden = true;
    $("honu-btn").classList.remove("honu-btn--open");
  }

  function send(text) {
    if (busy || !text.trim()) return;
    busy = true;
    input.value = "";
    chipsEl.innerHTML = "";
    history.push({ role: "user", content: text.trim() });
    addMsg("user", fmt(text.trim()));
    var el = addMsg("assistant", '<span class="honu-typing">🐢 thinking…</span>');
    var acc = "";
    fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-12), page: location.pathname }),
    })
      .then(function (res) {
        if (!res.body) throw new Error("no stream");
        var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return;
            buf += dec.decode(r.value, { stream: true });
            var parts = buf.split("\n\n");
            buf = parts.pop();
            parts.forEach(function (chunk) {
              var ev = (chunk.match(/^event: (.+)$/m) || [])[1];
              var dat = (chunk.match(/^data: (.+)$/m) || [])[1];
              if (!ev || !dat) return;
              var d = JSON.parse(dat);
              if (ev === "delta") { acc += d.t; el.innerHTML = fmt(acc); msgs.scrollTop = msgs.scrollHeight; }
              if (ev === "error") { acc = d.message; el.innerHTML = fmt(acc); }
            });
            return pump();
          });
        }
        return pump();
      })
      .catch(function () { acc = acc || "🐢 Hmm, the waves got me — try that again?"; el.innerHTML = fmt(acc); })
      .finally(function () {
        if (acc) history.push({ role: "assistant", content: acc });
        save();
        busy = false;
        renderChips();
      });
  }

  /* ---------- events ---------- */
  $("honu-btn").addEventListener("click", function () { panel.hidden ? openPanel() : closePanel(); });
  $("honu-close").addEventListener("click", closePanel);
  $("honu-form").addEventListener("submit", function (e) { e.preventDefault(); send(input.value); });
  chipsEl.addEventListener("click", function (e) {
    var b = e.target.closest(".honu-chip");
    if (b) send(b.textContent);
  });
  $("honu-bubble-x").addEventListener("click", function (e) { e.stopPropagation(); $("honu-bubble").hidden = true; try { localStorage.setItem("honu_hi", "1"); } catch (ee) {} });
  $("honu-bubble").addEventListener("click", openPanel);

  function greet() {
    if (!panel.hidden) return;
    $("honu-bubble").hidden = false;
    setTimeout(function () { $("honu-bubble").hidden = true; }, 12000);
  }

  /* ---------- Honu strolls: climbs out of his ball, walks across the screen
     (slow, waddling), pauses, turns around and walks back into the ball.
     Happens on arrival + every 5 min, until the user taps ✕ to stop. ---------- */
  var OUT_MS = 7000, PAUSE_MS = 1100, BACK_MS = 6500, AUTO_MS = 300000;
  var walking = false, greeted = false, strollTimers = [], autoTimer = null, curAnim = null;

  function endStroll() {
    strollTimers.forEach(clearTimeout); strollTimers = [];
    if (curAnim) { try { curAnim.cancel(); } catch (e) {} curAnim = null; }
    var walker = $("honu-walker"), wface = $("honu-wface");
    walker.classList.remove("go"); walker.hidden = true;
    wface.classList.remove("right");
    $("honu-glyph").style.visibility = "";   // turtle back in the ball
    $("honu-stop").hidden = true;
    walking = false;
    if (!greeted) { greeted = true; greet(); }
  }

  function stroll() {
    if (walking || !panel.hidden || document.hidden) return;
    try { if (localStorage.getItem("honu_nowalk")) return; } catch (e) {}
    if (!$("honu-walker").animate) return;   // no Web Animations API -> stay in the ball
    walking = true;
    var walker = $("honu-walker"), wface = $("honu-wface"), stop = $("honu-stop");
    var farX = -(window.innerWidth - 92);    // stop ~92px from the left edge
    var total = OUT_MS + PAUSE_MS + BACK_MS;
    $("honu-glyph").style.visibility = "hidden"; // empty the ball
    wface.classList.remove("right");
    walker.hidden = false; walker.classList.add("go");
    stop.hidden = false;
    // one deterministic round-trip: out, pause, back home
    curAnim = walker.animate([
      { transform: "translateX(0)", easing: "ease-in" },
      { transform: "translateX(" + farX + "px)", offset: OUT_MS / total, easing: "linear" },
      { transform: "translateX(" + farX + "px)", offset: (OUT_MS + PAUSE_MS) / total, easing: "ease-in-out" },
      { transform: "translateX(0)" },
    ], { duration: total, fill: "forwards" });
    // turn to face home at the far side
    strollTimers.push(setTimeout(function () { wface.classList.add("right"); }, OUT_MS + PAUSE_MS / 2));
    curAnim.onfinish = endStroll;
    strollTimers.push(setTimeout(endStroll, total + 500)); // backstop if onfinish is missed
  }

  // tap the strolling turtle -> bring him home and open the chat
  $("honu-walker").addEventListener("click", function () { endStroll(); openPanel(); });
  // tap ✕ -> stop the periodic strolls for good (he still lives in his ball)
  $("honu-stop").addEventListener("click", function (e) {
    e.stopPropagation();
    try { localStorage.setItem("honu_nowalk", "1"); } catch (ee) {}
    if (autoTimer) clearInterval(autoTimer);
    endStroll();
  });

  try {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var stopped = false;
    try { stopped = !!localStorage.getItem("honu_nowalk"); } catch (e) {}
    if (!reduce && !stopped) {
      if (!sessionStorage.getItem("honu_walked")) {
        sessionStorage.setItem("honu_walked", "1");
        setTimeout(stroll, 1200);               // intro stroll on arrival
      } else {
        setTimeout(greet, 800);                 // returning page: just a hello
        greeted = true;
      }
      autoTimer = setInterval(stroll, AUTO_MS);  // ...then every 5 minutes
    } else {
      setTimeout(greet, 800);
    }
  } catch (e) {}
})();
