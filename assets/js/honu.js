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

  // First arrival of the session: Honu walks in across the bottom of the
  // screen, settles into his corner, then says hi. Once per session (not on
  // every page), and skipped for reduced-motion users (he just appears).
  function greet() {
    if (!panel.hidden) return;
    $("honu-bubble").hidden = false;
    setTimeout(function () { $("honu-bubble").hidden = true; }, 12000);
  }
  try {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!sessionStorage.getItem("honu_walked")) {
      sessionStorage.setItem("honu_walked", "1");
      var btn = $("honu-btn");
      if (reduce) {
        setTimeout(greet, 800);
      } else {
        setTimeout(function () {
          btn.classList.add("honu-walking");
          btn.addEventListener("animationend", function onEnd(e) {
            if (e.animationName !== "honu-walk") return;
            btn.removeEventListener("animationend", onEnd);
            btn.classList.remove("honu-walking");
            greet();
          });
        }, 900);
      }
    }
  } catch (e) {}
})();
