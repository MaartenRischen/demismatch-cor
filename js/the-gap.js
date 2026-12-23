/* ============================================================================
   the-gap.js - the Gap page (design "numbers, then the list", Maarten, 24 Dec 2026).
   Six charts, then one line per baseline record: a short name, then, now, and a
   clear "Read more" button that opens the whole record. The short lines and the
   charts stand in js/gap-lines.js; everything inside a record is Cor's own text.
   All of it is in the HTML, folded in <details>, for crawlers and AIs.
   ============================================================================ */
(function (global) {
  "use strict";

  var D = global.CorData || null;
  var PAGE = global.COR_GAP_PAGE || { lines: {}, charts: [] };

  // Subject order (social mismatch is primary) + the words on the page.
  var DOMAINS = [
    ["social_structure", "Social structure"], ["mating_reproduction", "Mating and reproduction"],
    ["care_development", "Care and development"], ["touch_contact", "Touch and contact"],
    ["circadian_sensory", "Circadian and sensory"], ["subsistence_timeuse", "Subsistence and use of time"],
    ["diet_metabolic", "Food and metabolism"], ["threat_safety", "Threat and safety"],
    ["information_environment", "Information"]
  ];

  function esc(s) { return D ? D.esc(s) : String(s == null ? "" : s); }
  function clean(s) { return D ? D.clean(s) : esc(s); }

  // extraction id -> work, built once.
  var _extWork = null;
  function workForExt(eid) {
    if (!_extWork) {
      _extWork = {};
      (D.table("extractions") || []).forEach(function (e) {
        if (e && e.id != null && e.work_id != null) { var w = D.workById(e.work_id); if (w) _extWork[e.id] = w; }
      });
    }
    return _extWork[eid] || null;
  }
  function shortAuth(authors) {
    if (!authors) return "";
    var parts = String(authors).split(/,\s*(?=[A-Z])|;\s*|\s+and\s+/i).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!parts.length) return "";
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return parts[0] + " & " + parts[1];
    return parts[0] + " et al.";
  }
  function sourceCount(p) {
    var seen = {};
    (p.evidence || []).forEach(function (e) { var w = workForExt(e.extraction_id); if (w) seen[w.id] = 1; });
    return Object.keys(seen).length;
  }

  // ---- one record ------------------------------------------------------------
  // A line on how firm the figures are, for three records. Checked against the record; adds no claim to it.
  var FIRM = {
    "EEA-SOC-01": "The rings hold up in modern network data. The exact sizes are disputed, 150 most of all, so read them as rough.",
    "EEA-CARE-01": "Separate field teams saw many people caring for babies in forager groups from the Hadza to the Aka. How much of the care came from others varied a lot. The idea that humans are cooperative breeders, and the calorie argument behind it, are Sarah Hrdy's reading.",
    "EEA-DIET-02": "The modern half rests on Michael Moss's reporting from inside the food industry. The ancestral half rests on reconstructions, and the ancestral fiber figure (100 to 150 grams a day, against about 20 today) is disputed."
  };

  // Three records open with one or two everyday sentences, checked against the record.
  var SAYS = {
    "EEA-SOC-01": "In the world humans evolved in, people were known in rings, each about three times the size of the one inside: about 5 to lean on, 15 whose loss would hurt deeply, about 50 friends, and about 150 kept up with at one time, the ceiling. A camp held about 30 of them. Today a person can have hundreds or thousands of contacts, and the inner rings stay just as small.",
    "EEA-CARE-01": "In the world humans evolved in, a baby was cared for by many people: the father, grandmothers, aunts, older brothers and sisters, and trusted people outside the family. The modern household leaves that work to one or two adults. That is a shortage of hands, and no failure of the parents.",
    "EEA-DIET-02": "Ancestral food was full of fiber and bulk and slow to eat, so feeling full kept pace with the calories eaten. Ultra-processed food is built to the levels of sugar, fat and salt that make people crave it most, with the fiber stripped out, so people keep eating after the body would have stopped them."
  };

  function systems(p, before) {
    var links = (p.mechanism_codes || []).map(function (c) {
      var mo = D.mechanismByCode ? D.mechanismByCode(c) : null;
      return '<a href="mechanism.html#' + esc(c) + '">' + clean(mo && mo.name ? mo.name : c) + "</a>";
    });
    if (!links.length) return "";
    return before + (links.length === 1 ? links[0] : links.slice(0, -1).join(", ") + " and " + links[links.length - 1]);
  }
  // Every paragraph stands open: the reader already pressed a button to get here.
  function part(title, v) {
    if (v == null || !String(v).trim()) return "";
    return "<h4>" + esc(title) + "</h4>" + String(v).split(/\n\s*\n/).map(function (x) { return D.renderField(x); }).join("");
  }
  function evidence(p) {
    var ev = p.evidence || [];
    if (!ev.length) return "";  // the record's own text names its studies
    var items = ev.map(function (e) {
      var w = workForExt(e.extraction_id), cite = w ? [shortAuth(w.authors), w.year].filter(Boolean).join(" ") : "";
      var doi = w && (w.doi || (global.COR_DOIS && global.COR_DOIS[String(w.id)]));
      var said = e.author_quote ? '<q>' + clean(e.author_quote) + "</q>" : (e.content ? "<span>" + clean(e.content) + "</span>" : "");
      return '<li><span class="g-cite"><a href="/corpus.html#e=' + esc(e.extraction_id) + '">' +
        (cite ? clean(cite) + " (ext#" + esc(e.extraction_id) + ")" : "ext#" + esc(e.extraction_id)) + "</a>" +
        (doi ? ' &middot; <a href="https://doi.org/' + encodeURI(doi) + '" target="_blank" rel="noopener">DOI &#8599;</a>' : "") +
        (e.evidence_role ? " &middot; " + clean(e.evidence_role) : "") + "</span>" + said + "</li>";
    }).join("");
    return '<details class="g-fold"><summary>' + (ev.length === 1 ? "The finding" : "The " + ev.length + " findings") +
      " behind this record</summary><ul>" + items + "</ul></details>";
  }
  function raw(p) {
    var v = p.eea_value;
    if (v == null || (typeof v === "object" && !Object.keys(v).length)) return "";
    var json;
    try { json = JSON.stringify(v, null, 2); } catch (e) { return ""; }
    return '<details class="g-fold"><summary>Raw data</summary><pre>' + esc(json) + "</pre></details>";
  }

  function record(p) {
    var l = PAGE.lines[p.code] || [p.name, "", ""], n = sourceCount(p), now = p.modern_default && String(p.modern_default).trim();
    var nowLine = l[2] ? esc(l[2]) : systems(p, "See ").replace(/<\/?a[^>]*>/g, "");
    return '<details class="gap-card" id="' + esc(p.code) + '" data-mechs="' + esc((p.mechanism_codes || []).join(" ")) + '">' +
      "<summary><h3>" + esc(l[0]) + "</h3>" +
        '<span class="g-then"><i>Then</i><em>' + esc(l[1]) + "</em></span>" +
        '<span class="g-now' + (l[2] ? "" : " is-ref") + '"><i>Now</i><em>' + nowLine + "</em></span>" +
        '<span class="g-go"><b><span class="g-o">Read more</span><span class="g-c">Close</span></b>' +
        (n ? "<small>" + n + (n === 1 ? " source" : " sources") + "</small>" : "") + "</span></summary>" +
      '<div class="g-full">' +
        '<p class="g-meta">' + clean(p.name) + ", " + esc(p.code) + ". " + systems(p, "Systems: ") + ".</p>" +
        (SAYS[p.code] ? "<p>" + esc(SAYS[p.code]) + "</p>" : "") +
        part("How humans lived", p.eea_baseline) +
        (now ? part("How humans live now", p.modern_default)
          // 15 Dec 2026: an empty "now" is never shown as "no information"; it points to the systems.
          : "<h4>How humans live now</h4><p>" + systems(p, "How this goes now is in: ") + ".</p>") +
        part("The gap", p.gap_statement) +
        part("What counts", p.resolution_unit) +
        (FIRM[p.code] ? "<h4>How firm this is</h4><p>" + esc(FIRM[p.code]) + "</p>" : "") +
        evidence(p) + raw(p) +
        '<button type="button" class="g-shut">Close</button>' +
      "</div></details>";
  }

  // ---- the charts ------------------------------------------------------------
  function bar(v, max, cls, who) {
    return '<div class="g-bar"><span>' + esc(who) + '</span><s><u class="' + cls + '" style="width:' + (100 * v[0] / max).toFixed(1) + '%"></u></s><b>' + esc(v[1]) + "</b></div>";
  }
  function charts() {
    if (!PAGE.charts.length) return "";
    return '<section class="g-num"><h2>The gap in numbers</h2><div class="g-charts">' + PAGE.charts.map(function (c) {
      return '<figure><figcaption><a href="#' + esc(c.code) + '">' + esc(c.title) + "</a></figcaption>" +
        bar(c.then, c.max, "is-then", c.then[2]) + bar(c.now, c.max, "is-now", c.now[2]) + "</figure>";
    }).join("") + "</div></section>";
  }

  function render() {
    var body = document.getElementById("gap-body");
    if (!D || !body) return;
    var params = D.eeaParameters ? D.eeaParameters() : [];
    if (!params.length) { body.innerHTML = "<p>The records are not in this build yet.</p>"; return; }

    var by = {};
    params.forEach(function (p) { (by[p.domain] = by[p.domain] || []).push(p); });
    var doms = DOMAINS.filter(function (d) { return by[d[0]]; })
      .concat(Object.keys(by).filter(function (k) { return !DOMAINS.some(function (d) { return d[0] === k; }); }).map(function (k) { return [k, k]; }));

    body.innerHTML = charts() +
      '<nav class="g-sub" aria-label="Subjects">' + doms.map(function (d) {
        return '<a href="#dom-' + esc(d[0]) + '">' + esc(d[1]) + "<i>" + by[d[0]].length + "</i></a>";
      }).join("") + "</nav>" +
      '<p class="g-pick"><label for="g-sys">Show</label> <select id="g-sys"><option value="">all systems</option>' +
      D.mechanismsOrdered().map(function (m) { return '<option value="' + esc(m.code) + '">' + esc(m.name) + "</option>"; }).join("") +
      '</select> <span id="g-status" aria-live="polite"></span></p>' +
      doms.map(function (d) {
        var recs = by[d[0]].slice().sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); });
        return '<section class="gap-domain" id="dom-' + esc(d[0]) + '"><h2>' + esc(d[1]) + "</h2>" +
          '<div class="g-head" aria-hidden="true"><span></span><span>Then</span><span>Now</span><span></span></div>' +
          recs.map(record).join("") + "</section>";
      }).join("");

    body.addEventListener("click", function (e) {
      var b = e.target.closest(".g-shut");
      if (!b) return;
      var r = b.closest(".gap-card"), s = r.querySelector("summary");
      r.open = false;
      s.focus({ preventScroll: true });
      r.scrollIntoView({ block: "center" });
    });

    var sel = document.getElementById("g-sys"), status = document.getElementById("g-status");
    function filter() {
      var code = sel.value, shown = 0;
      [].forEach.call(body.querySelectorAll(".gap-card"), function (r) {
        r.hidden = !!code && (r.getAttribute("data-mechs") || "").split(/\s+/).indexOf(code) === -1;
        if (!r.hidden) shown++;
      });
      [].forEach.call(body.querySelectorAll(".gap-domain"), function (s) { s.hidden = !s.querySelector(".gap-card:not([hidden])"); });
      status.textContent = code ? shown + " of " + params.length : "";
    }
    sel.addEventListener("change", filter);

    // A link to #EEA-... opens that record, on load and from the charts.
    function go() {
      var id = decodeURIComponent((global.location.hash || "").slice(1)), t = id && document.getElementById(id);
      if (!t) return;
      if (t.classList.contains("gap-card")) { if (t.hidden) { sel.value = ""; filter(); } t.open = true; }
      t.scrollIntoView({ block: "start" });
    }
    global.addEventListener("hashchange", go);
    go();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();
})(window);
