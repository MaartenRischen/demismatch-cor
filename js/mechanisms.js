/* ============================================================================
   Cor Portal v2 - mechanism INDEX renderer.
   Builds a scannable grid of all mechanisms from the baked snapshot
   (CorData). Whole card links to mechanism.html#<code>. Mechanisms with a
   derived proxy gradient carry the badge. Never fabricates: every count is live, a thin field is
   omitted, evidence is shown with an honest "index in progress" note.
   Degrades to a calm empty state; never white-screens, never throws.
   ============================================================================ */
(function () {
  "use strict";

  var D = window.CorData;
  var grid = document.getElementById("mx-grid");
  var empty = document.getElementById("mx-empty");
  var foot = document.getElementById("foot-counts");

  // ---- hero lead count (live, never hardcoded) -----------------------------
  // Inject the mechanism count in front of "systems". Mirror js/home.js: a
  // present count reads "<n> systems..."; a missing one leaves the word out
  // and the lead stays grammatical ("Systems that produce...").
  if (D) {
    try {
      var leadN = (D.counts() || {}).mechanisms;
      if (typeof leadN === "number" && isFinite(leadN)) {
        var countEl = document.getElementById("mx-count");
        var sysEl = document.getElementById("mx-lead-systems");
        if (countEl) countEl.textContent = leadN + " ";
        if (sysEl) sysEl.textContent = "systems";
      }
    } catch (e) { /* leave the static lead as-is */ }
  }

  // ---- footer counts (live, never hardcoded) -------------------------------
  // Mirror js/home.js: " - " join + singular/plural guard so it never reads
  // "1 mechanisms".
  if (D && foot) {
    try {
      var counts = D.counts() || {};
      var footBits = [];
      var pushCount = function (key, singular, plural) {
        var v = counts[key];
        if (typeof v === "number" && isFinite(v)) {
          footBits.push(v + " " + (v === 1 ? singular : plural));
        }
      };
      pushCount("mechanisms", "mechanism", "mechanisms");
      pushCount("convergences", "convergence", "convergences");
      pushCount("works", "work", "works");
      foot.textContent = footBits.length ? footBits.join(" - ") : "";
    } catch (e) { /* leave footer empty rather than break */ }
  }

  if (!D || !grid) { if (empty) empty.hidden = false; return; }

  var esc = D.esc, clean = D.clean;

  // 16 Dec 2026 (Maarten, Open Brain 7977; 7978 item 3): no ladder is shown, so no card carries the badge.
  var SHOW_LADDER = false;
  function hasGradient(m) {
    if (!SHOW_LADDER) return false;
    var pg = m && m.proxy_gradient_parsed;
    return !!(pg && ((pg.levels && pg.levels.length) || (pg.axes && pg.axes.length)));
  }

  function card(m) {
    var ev = D.evidenceCount(m.code);
    // 26 Nov 2026: no single grade and no tier per system. The card shows how many
    // of the system's findings carry each public label (rubric order, zero labels out).
    // 15 Dec 2026 (Open Brain 7932, 7940 item 8): the counts per grade word are off the page.
    var labels = [];

    var top =
      "<div class='mx-top'>" +
        "<span class='mx-code'>" + esc(m.code) + "</span>" +
        labels.map(function (r) {
          return "<span class='mx-tier'>" + esc(r.n) + " " + esc(r.label) + "</span>";
        }).join("") +
        (hasGradient(m)
          ? "<span class='mx-badge'><span class='pip' aria-hidden='true'></span>Proxy gradient</span>"
          : "") +  // an empty gradient prints nothing (step 5, A5)
      "</div>";

    var name = "<h2 class='mx-name'>" + clean(m.name || m.code) + "</h2>";

    var gloss = m.eli5
      ? "<p class='mx-gloss'>" + clean(m.eli5) + "</p>"
      : "";

    // Live count only. If it cannot be resolved, say so - never a fake figure.
    var hasEv = typeof ev === "number" && ev >= 0;
    var evRow = hasEv
      ? "<div class='mx-stat'>" +
          "<span class='n'>" + esc(ev) + "</span>" +
          "<span class='lbl'>evidence links</span>" +
          "<span class='mx-progress'>index in progress</span>" +
        "</div>"
      : "<div class='mx-stat'><span class='lbl'>evidence count unavailable</span></div>";

    // 25 Nov 2026: no depth bars and no single age per system on the card. Since 15 Dec 2026 the ages are not
    // printed anywhere until each part has its finding (Open Brain 7933 item 5).
    var phyloRow = "";

    var foot = "<div class='mx-foot'>" + evRow + phyloRow + "</div>";

    return "<a class='mx-card' href='mechanism.html#" + esc(m.code) + "'>" +
             top + name + gloss + foot +
           "</a>";
  }

  var rows;
  try { rows = D.mechanismsOrdered() || []; }
  catch (e) { rows = []; }

  if (!rows.length) { empty.hidden = false; return; }

  var html = "";
  for (var i = 0; i < rows.length; i++) {
    try { html += "<li>" + card(rows[i]) + "</li>"; }
    catch (e) { /* skip one bad row, keep the grid */ }
  }

  if (!html) { empty.hidden = false; return; }
  grid.innerHTML = html;
})();
