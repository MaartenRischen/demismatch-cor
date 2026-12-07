/* ============================================================================
   search-log-filter.js - lightweight filter pills + text search for search-logs/*.html
   Injects filter controls lazily when <details class="sl-papers"> is opened
   (or immediately if already open). Zero external dependencies.
   ============================================================================ */
(function () {
  "use strict";

  function injectStyles() {
    if (document.getElementById("slf-css")) return;
    var st = document.createElement("style");
    st.id = "slf-css";
    st.textContent =
      ".slf-bar{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin:14px 0 12px;padding:10px 12px;background:var(--parchment-soft,#f4ebda);border:1px solid var(--border,rgba(58,18,24,.18));border-radius:8px}" +
      ".slf-pills{display:flex;flex-wrap:wrap;gap:6px}" +
      ".slf-pill{font-family:var(--mono);font-size:11px;letter-spacing:.04em;text-transform:uppercase;padding:6px 10px;border:1px solid var(--border,rgba(58,18,24,.2));border-radius:999px;background:var(--parchment,#ece0c4);color:var(--oxblood-ink,#3a1218);cursor:pointer}" +
      ".slf-pill:hover,.slf-pill:focus-visible{border-color:var(--teal,#2d6b6b);color:var(--teal-deep,#1f4f4f)}" +
      ".slf-pill.is-on{background:var(--oxblood,#3a1218);border-color:var(--oxblood,#3a1218);color:var(--parchment-soft,#f4ebda)}" +
      ".slf-q{flex:1 1 200px;min-width:160px;font-family:var(--serif);font-size:14px;padding:6px 10px;border:1px solid var(--border,rgba(58,18,24,.2));border-radius:6px;background:#faf8f2;color:var(--ink,#241812)}" +
      ".slf-q:focus{outline:none;border-color:var(--teal,#2d6b6b)}" +
      ".slf-ct{font-family:var(--mono);font-size:11px;color:var(--muted-warm,#6a5a3c);margin-left:auto;white-space:nowrap}";
    document.head.appendChild(st);
  }

  function initPanel(details) {
    if (details._slfInit) return;
    var table = details.querySelector("table");
    var tbody = table && table.tBodies && table.tBodies[0];
    if (!tbody) return;
    details._slfInit = true;

    injectStyles();

    var rows = Array.prototype.slice.call(tbody.rows);
    var meta = new Array(rows.length);
    var nClears = 0, nAgainst = 0, nSplit = 0;

    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      var oCell = tr.querySelector("td.o");
      var oTxt = (oCell ? oCell.textContent : "").trim().toLowerCase();
      var clears = oTxt.indexOf("clears the bar") === 0;
      var against = oTxt.indexOf("against") !== -1 && oTxt.indexOf("split") !== 0;
      var split = oTxt.indexOf("split") === 0;
      if (clears) nClears++;
      if (against) nAgainst++;
      if (split) nSplit++;
      meta[i] = {
        tr: tr,
        clears: clears,
        against: against,
        split: split,
        text: null
      };
    }

    var bar = document.createElement("div");
    bar.className = "slf-bar";
    bar.innerHTML =
      '<div class="slf-pills" role="group" aria-label="Filter by outcome">' +
        '<button type="button" class="slf-pill is-on" data-f="all" aria-pressed="true">All (' + rows.length + ')</button>' +
        '<button type="button" class="slf-pill" data-f="clears" aria-pressed="false">Clears bar (' + nClears + ')</button>' +
        '<button type="button" class="slf-pill" data-f="against" aria-pressed="false">Against (' + nAgainst + ')</button>' +
        '<button type="button" class="slf-pill" data-f="split" aria-pressed="false">Split (' + nSplit + ')</button>' +
      '</div>' +
      '<input type="search" class="slf-q" placeholder="Filter papers by title, journal, or reason" aria-label="Filter papers in this log">' +
      '<span class="slf-ct" aria-live="polite">Showing ' + rows.length + ' of ' + rows.length + '</span>';

    table.parentNode.insertBefore(bar, table);

    var mode = "all";
    var q = "";
    var ctEl = bar.querySelector(".slf-ct");
    var qEl = bar.querySelector(".slf-q");

    function apply() {
      var shown = 0;
      for (var j = 0; j < meta.length; j++) {
        var m = meta[j];
        var ok = true;
        if (mode === "clears") ok = m.clears;
        else if (mode === "against") ok = m.against;
        else if (mode === "split") ok = m.split;
        if (ok && q) {
          if (m.text === null) m.text = (m.tr.textContent || "").toLowerCase();
          if (m.text.indexOf(q) === -1) ok = false;
        }
        m.tr.style.display = ok ? "" : "none";
        if (ok) shown++;
      }
      ctEl.textContent = "Showing " + shown + " of " + rows.length;
    }

    bar.querySelector(".slf-pills").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-f]");
      if (!b) return;
      mode = b.getAttribute("data-f");
      var all = bar.querySelectorAll(".slf-pill");
      for (var k = 0; k < all.length; k++) {
        var on = all[k] === b;
        all[k].classList.toggle("is-on", on);
        all[k].setAttribute("aria-pressed", String(on));
      }
      apply();
    });

    var timer;
    qEl.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        q = qEl.value.trim().toLowerCase();
        apply();
      }, 100);
    });
  }

  function boot() {
    var panels = document.querySelectorAll("details.sl-papers");
    for (var i = 0; i < panels.length; i++) {
      (function (d) {
        if (d.open) initPanel(d);
        d.addEventListener("toggle", function () { if (d.open) initPanel(d); });
      })(panels[i]);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
