/* ============================================================================
   the-gap.js - renders the EEA-baseline records, with a plain layer:
   - three records (EEA-SOC-01, EEA-CARE-01, EEA-DIET-02) open with one or two
     everyday sentences, their public label with the reason for it, and a line on
     how to read the card. Every plain sentence was checked against its record.
     The sentences add no claim the record does not make.
   - row names in plain words; raw data, the evidence list and the rubric-v1
     notes folded into <details>, still in the HTML for crawlers and AIs.
   - one "contested" badge where the grade and the contested flag both say it.
   ============================================================================ */
(function (global) {
  "use strict";

  var D = global.CorData || null;
  var X = global.CorXref || null;

  // Narrative domain order (social mismatch is primary) + display labels.
  var DOMAIN_ORDER = [
    "social_structure", "mating_reproduction", "care_development", "touch_contact", "circadian_sensory",
    "subsistence_timeuse", "diet_metabolic", "threat_safety", "information_environment",
  ];
  var DOMAIN_LABELS = {
    social_structure: "Social structure",
    mating_reproduction: "Mating & reproduction",
    care_development: "Care & development",
    touch_contact: "Touch & contact",
    circadian_sensory: "Circadian & sensory",
    subsistence_timeuse: "Subsistence & time-use",
    diet_metabolic: "Diet & metabolic",
    threat_safety: "Threat & safety",
    information_environment: "Information environment",
  };
  // Grade -> confidence tier (drives the badge colour class). Reuses Cor's own
  // evidence_quality vocab; never invents a grade.
  // Keyed by PUBLIC label (GRADING-RUBRIC-v2.md); the raw value maps through
  // CorData.gradePublic first, so the badge text and its colour always agree.
  var GRADE_TIER = {
    "tested many times": "strong",
    "tested once": "moderate", "seen in animals": "moderate",
    "argued, not yet tested": "neutral",
    "contested": "weak",
  };
  function label(g) { return D && D.gradePublic ? D.gradePublic(g) : String(g || ""); }

  function esc(s) { return D ? D.esc(s) : String(s == null ? "" : s); }
  function clean(s) { return D ? D.clean(s) : esc(s); }
  function cleanML(s) { return D ? D.cleanMultiline(s) : esc(s); }

  // Build extraction_id -> work lookup once from the snapshot so every ext#N
  // shows author/year + clickable /corpus.html#e=N + DOI link when available.
  var _extWork = null;
  function workForExt(eid) {
    if (!_extWork) {
      _extWork = {};
      var exts = (D && D.table) ? D.table("extractions") : [];
      for (var i = 0; i < exts.length; i++) {
        var e = exts[i];
        if (e && e.id != null && e.work_id != null && D.workById) {
          var w = D.workById(e.work_id);
          if (w) _extWork[e.id] = w;
        }
      }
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


  // ---- the plain layer (three records so far) -------------------------------
  var PLAIN = {
    "EEA-SOC-01": {
      says: [
        "In the world humans evolved in, people were known in rings, each about three times the size of the one inside: about 5 to lean on, 15 whose loss would hurt deeply, about 50 friends, and about 150 kept up with at one time, the ceiling. A camp held about 30 of them.",
        "Today a person can have hundreds or thousands of contacts, and the inner rings stay just as small."
      ],
      why: "The rings hold up in modern network data. The exact sizes are disputed, 150 most of all, so read them as rough."
    },
    "EEA-CARE-01": {
      says: [
        "In the world humans evolved in, a baby was cared for by many people: the father, grandmothers, aunts, older brothers and sisters, and trusted people outside the family.",
        "The modern household leaves that work to one or two adults. That is a shortage of hands, and no failure of the parents."
      ],
      why: "Separate field teams saw many people caring for babies in forager groups from the Hadza to the Aka. How much of the care came from others varied a lot. The idea that humans are cooperative breeders, and the calorie argument behind it, are Sarah Hrdy's reading. The label does not cover them."
    },
    "EEA-DIET-02": {
      says: [
        "Ancestral food was full of fiber and bulk and slow to eat, so feeling full kept pace with the calories eaten.",
        "Ultra-processed food is built to the levels of sugar, fat and salt that make people crave it most, with the fiber stripped out, so people keep eating after the body would have stopped them."
      ],
      why: "The modern half rests on Michael Moss's reporting from inside the food industry. The ancestral half rests on reconstructions, and the ancestral fiber figure (100 to 150 grams a day, against about 20 today) is disputed."
    }
  };
  var HOW_TO_READ = "How to read this card: EEA means the world humans evolved in. The label says how well the ancestral picture was tested. Below are the ancestral picture, today's, the gap between them, and the findings behind it.";

  function plainBlock(p) {
    var pl = PLAIN[p.code];
    if (!pl) return "";
    var l = label(p.evidence_grade);
    var lab = l ? '<b class="pv-lab pv-lab--' + esc(GRADE_TIER[l] || "neutral") + '">' + esc(l.charAt(0).toUpperCase() + l.slice(1)) + ".</b> " : "";
    var says = pl.says.map(function (t) { return esc(t); }).join(" ");
    return '<div class="pv-plain">' +
      '<p class="pv-says">' + says + "</p>" +
      '<p class="pv-why">' + lab + esc(pl.why) + "</p>" +
      '<p class="pv-how">' + esc(HOW_TO_READ) + "</p>" +
      "</div>" +
      '<p class="pv-detail-h">The detail</p>';
  }

  function gradeBadge(grade) {
    var l = label(grade);
    if (!l) return "";  // an empty grade shows nothing (blank labels, 1 Dec 2026)
    var tier = GRADE_TIER[l] || "neutral";
    return '<span class="gap-grade gap-grade--' + esc(tier) + '" title="how well tested (Cor evidence label)">' + clean(l) + "</span>";
  }

  function mechChips(codes) {
    if (!codes || !codes.length) return "";
    var chips = codes.map(function (c) {
      if (X && typeof X.chip === "function") return X.chip(c);
      return '<span class="xref">' + esc(c) + "</span>";
    }).join("");
    return '<div class="gap-mechs"><span class="pv-mechs-k">Systems involved</span>' + chips + "</div>";
  }

  // eea_value (object|null) -> a compact mono block (pretty JSON), or "".
  function valueBlock(v) {
    if (v == null || (typeof v === "object" && !Object.keys(v).length)) return "";
    var json;
    try { json = JSON.stringify(v, null, 2); } catch (e) { return ""; }
    return '<details class="pv-fold"><summary>Raw data</summary>' +
      '<pre class="gap-json">' + esc(json) + "</pre></details>";
  }

  function evidenceBlock(ev) {
    // No linked findings prints nothing: the row's own text names its studies (step 5, A5, 15 Dec 2026).
    if (!ev || !ev.length) return "";
    var items = ev.map(function (e) {
      var w = workForExt(e.extraction_id);
      var citeText = "";
      if (w) {
        var sa = shortAuth(w.authors);
        citeText = [sa, w.year].filter(Boolean).join(" ");
      }
      var linkLabel = citeText
        ? (clean(citeText) + " (ext#" + esc(e.extraction_id) + ")")
        : ("ext#" + esc(e.extraction_id));
      var extLink = '<a class="gap-ev-link" href="/corpus.html#e=' + esc(e.extraction_id) + '">' + linkLabel + '</a>';
      var doiVal = w && (w.doi || (global.COR_DOIS && global.COR_DOIS[String(w.id)]));
      var doiLink = doiVal
        ? ' &middot; <a class="gap-ev-doi" href="https://doi.org/' + encodeURI(doiVal) + '" target="_blank" rel="noopener">DOI &#8599;</a>'
        : "";
      var meta = extLink + doiLink +
        (e.evidence_quality ? " &middot; " + clean(label(e.evidence_quality)) : "") +
        (e.evidence_role ? " &middot; " + clean(e.evidence_role) : "");
      var quote = e.author_quote
        ? '<q class="gap-quote">' + clean(e.author_quote) + "</q>"
        : (e.content ? '<span class="gap-snippet">' + clean(e.content) + "</span>" : "");
      return '<li class="gap-ev"><span class="gap-ev-meta">' + meta + "</span>" + quote + "</li>";
    }).join("");
    return '<details class="pv-fold"><summary>The ' + ev.length + (ev.length === 1 ? " finding" : " findings") + ' behind this record</summary>' +
      '<ul class="gap-ev-list">' + items + "</ul></details>";
  }

  function row(k, v) {
    if (v == null || !String(v).trim()) return "";
    var body = (D && D.renderField) ? D.renderField(v, { paraClass: "gap-p", foldClass: "cor-fold--ref" }) : cleanML(v);
    return '<div class="gap-row"><div class="gap-k">' + esc(k) + '</div>' +
      '<div class="gap-v">' + body + "</div></div>";
  }

  // Maarten, 15 Dec 2026, 06:40: an empty "life now" line is never shown as "no information". The modern side of the
  // row is in the entries it is tied to, so the card points there, by name, in one fixed line.
  function nowPointer(p) {
    var codes = p.mechanism_codes || [];
    var links = codes.map(function (c) {
      var mo = D.mechanismByCode ? D.mechanismByCode(c) : null;
      var name = mo && mo.name ? mo.name : c;
      return '<a href="mechanism.html#' + esc(c) + '">' + clean(name) + "</a>";
    });
    if (!links.length) return "";
    var list = links.length === 1 ? links[0]
      : links.slice(0, -1).join(", ") + " and " + links[links.length - 1];
    return '<div class="gap-row gap-row--now"><div class="gap-k">How humans live now</div>' +
      '<div class="gap-v"><p class="gap-p">How this goes now is in: ' + list + ".</p></div></div>";
  }

  // Confidence note: the rubric-v2 line stays in view; the v1 history folds.
  function confidence(p) {
    var note = p.confidence_note;
    if (!note || !String(note).trim()) return "";
    var parts = String(note).split(/\n\s*\n(?=Earlier grading notes)/);
    var current = /^Grade, rubric v2/.test(parts[0]) ? parts[0] : "";
    var older = current ? parts.slice(1).join("\n\n") : String(note);
    var out = "";
    if (current) out += '<div class="gap-row gap-row--conf"><div class="gap-k">Why this label</div><div class="gap-v">' + cleanML(current) + "</div></div>";
    if (older) out += '<details class="pv-fold"><summary>' + (current ? "Earlier grading notes" : "Grading notes") + "</summary>" +
      '<div class="pv-fold-txt">' + cleanML(older) + "</div></details>";
    return out;
  }

  function card(p) {
    var l = label(p.evidence_grade);
    var contested = (p.contested && l !== "contested")
      ? '<span class="gap-contested" title="genuinely disputed in the literature">contested</span>'
      : "";
    var isPlain = !!PLAIN[p.code];
    var mAttr = (p.mechanism_codes || []).join(" ");
    var gAttr = l || "";
    return '<article class="gap-card"' + (isPlain ? ' data-plain="1"' : "") +
      ' data-grade="' + esc(gAttr) + '" data-mechs="' + esc(mAttr) + '" id="' + esc(p.code) + '">' +
      '<header class="gap-card-head">' +
        '<div class="gap-card-h">' +
          '<h3 class="gap-card-title">' + clean(p.name) + "</h3>" +
          '<p class="gap-card-code">' + esc(p.code) + " &middot; " + clean((DOMAIN_LABELS[p.domain] || p.domain)) + "</p>" +
        "</div>" +
        '<div class="gap-card-badges">' + gradeBadge(p.evidence_grade) + contested + "</div>" +
      "</header>" +
      plainBlock(p) +
      mechChips(p.mechanism_codes) +
      row("How humans lived", p.eea_baseline) +
      (p.modern_default && String(p.modern_default).trim() ? row("How humans live now", p.modern_default) : nowPointer(p)) +
      row("The gap", p.gap_statement) +
      row("What counts", p.resolution_unit) +
      confidence(p) +
      valueBlock(p.eea_value) +
      evidenceBlock(p.evidence) +
      "</article>";
  }

  function honestyBanner() {
    var raw = D.eeaGradeCounts ? D.eeaGradeCounts() : {};
    var counts = {};
    Object.keys(raw).forEach(function (g) { var l = label(g); counts[l] = (counts[l] || 0) + raw[g]; });
    var order = D.PUBLIC_GRADE_ORDER || Object.keys(counts);
    var legend = order.filter(function (l) { return counts[l]; }).map(function (l) {
      return '<span class="gap-leg ' + "gap-grade--" + (GRADE_TIER[l] || "neutral") + '">' + esc(l) + " &middot; " + counts[l] + "</span>";
    }).join("");
    var banner =
      "This layer holds EEA numbers <b>next to</b> the spec, not inside it. Each label says how well the " +
      "ancestral figure was tested: <b>tested many times</b>, <b>tested once</b>, <b>seen in animals</b>, " +
      "<b>argued, not yet tested</b> or <b>contested</b>. Most of the information environment is held out. " +
      "Exact figures from single forager populations are <b>illustrative, not constants</b>.";
    return '<p class="gap-banner-txt">' + banner + "</p>" +
      (legend ? '<div class="gap-legend">' + legend + "</div>" : "");
  }

  function render() {
    if (!D) return;
    var asof = document.getElementById("gap-asof");
    var built = (D.meta() || {}).built_at;
    if (asof && built) asof.textContent = "As of the " + String(built).slice(0, 10) + " build.";

    var hon = document.getElementById("gap-honesty");
    if (hon) hon.innerHTML = honestyBanner();

    var body = document.getElementById("gap-body");
    if (!body) return;
    var params = D.eeaParameters ? D.eeaParameters() : [];
    if (!params.length) {
      body.innerHTML = '<p class="gap-empty">The EEA-baseline layer is not in this build yet. ' +
        "Re-bake the snapshot to populate it.</p>";
      return;
    }

    // group by domain, in narrative order; unknown domains appended.
    var byDom = {};
    params.forEach(function (p) { (byDom[p.domain] = byDom[p.domain] || []).push(p); });
    var domains = DOMAIN_ORDER.filter(function (d) { return byDom[d]; })
      .concat(Object.keys(byDom).filter(function (d) { return DOMAIN_ORDER.indexOf(d) === -1; }));

    // Build 9-domain jump bar + grade & mechanism filter chips
    var jumpLinks = domains.map(function (dom) {
      return '<a class="gap-jump-link" href="#dom-' + esc(dom) + '">' +
        clean(DOMAIN_LABELS[dom] || dom) + ' <span class="gap-jump-n">' + byDom[dom].length + '</span></a>';
    }).join("");

    var gradeOrder = D.PUBLIC_GRADE_ORDER || [];
    var gradeCounts = {};
    params.forEach(function (p) {
      var gl = label(p.evidence_grade) || "ungraded";
      gradeCounts[gl] = (gradeCounts[gl] || 0) + 1;
    });
    var gradeChips = '<button type="button" class="gap-chip is-on" data-fg="all" aria-pressed="true">All grades (' + params.length + ')</button>' +
      gradeOrder.filter(function (gl) { return gradeCounts[gl]; }).map(function (gl) {
        return '<button type="button" class="gap-chip" data-fg="' + esc(gl) + '" aria-pressed="false">' +
          esc(gl) + ' (' + gradeCounts[gl] + ')</button>';
      }).join("");

    var mechSeen = {};
    params.forEach(function (p) { (p.mechanism_codes || []).forEach(function (mc) { mechSeen[mc] = (mechSeen[mc] || 0) + 1; }); });
    var mechCodes = Object.keys(mechSeen).sort(function (a, b) {
      var na = parseInt(a.replace(/\D+/g, ""), 10) || 0;
      var nb = parseInt(b.replace(/\D+/g, ""), 10) || 0;
      return na - nb;
    });
    var mechChips = '<button type="button" class="gap-chip is-on" data-fm="all" aria-pressed="true">All systems</button>' +
      mechCodes.map(function (mc) {
        var mo = D.mechanismByCode ? D.mechanismByCode(mc) : null;
        var title = mo && mo.name ? (mc + " - " + mo.name) : mc;
        return '<button type="button" class="gap-chip" data-fm="' + esc(mc) + '" aria-pressed="false" title="' + esc(title) + '">' +
          esc(mc) + '</button>';
      }).join("");

    var navBar =
      '<div class="gap-nav-wrap">' +
        '<nav class="gap-jump" aria-label="Jump to domain">' +
          '<span class="gap-nav-lbl">Domains</span>' +
          '<div class="gap-jump-list">' + jumpLinks + '</div>' +
        '</nav>' +
        '<div class="gap-filters" aria-label="Filter baseline records">' +
          '<div class="gap-frow"><span class="gap-nav-lbl">Grade</span><div class="gap-chips" id="gap-fgrade">' + gradeChips + '</div></div>' +
          '<div class="gap-frow"><span class="gap-nav-lbl">System</span><div class="gap-chips" id="gap-fmech">' + mechChips + '</div></div>' +
          '<div class="gap-fstatus" id="gap-fstatus" aria-live="polite"></div>' +
        '</div>' +
      '</div>';

    var html = navBar + domains.map(function (dom) {
      var rows = byDom[dom].slice().sort(function (a, b) {
        return String(a.code).localeCompare(String(b.code));
      });
      var cards = rows.map(card).join("");
      return '<section class="gap-domain" id="dom-' + esc(dom) + '">' +
        '<header class="gap-domain-head">' +
          '<h2 class="gap-domain-title">' + clean(DOMAIN_LABELS[dom] || dom) + "</h2>" +
          '<span class="gap-domain-count">' + rows.length + "</span>" +
        "</header>" +
        '<div class="gap-cards">' + cards + "</div>" +
        "</section>";
    }).join("");
    body.innerHTML = html;

    // Wire grade + mechanism filter chips (hides via [hidden], preserving all DOM nodes)
    var selGrade = "all", selMech = "all";
    var statusEl = document.getElementById("gap-fstatus");
    function applyGapFilters() {
      var cards = body.querySelectorAll(".gap-card");
      var shown = 0;
      for (var i = 0; i < cards.length; i++) {
        var el = cards[i];
        var g = el.getAttribute("data-grade") || "";
        var ms = (el.getAttribute("data-mechs") || "").split(/\s+/);
        var okG = selGrade === "all" || g === selGrade;
        var okM = selMech === "all" || ms.indexOf(selMech) !== -1;
        var vis = okG && okM;
        el.hidden = !vis;
        if (vis) shown++;
      }
      var secs = body.querySelectorAll(".gap-domain");
      for (var s = 0; s < secs.length; s++) {
        var visCards = secs[s].querySelectorAll(".gap-card:not([hidden])").length;
        secs[s].hidden = visCards === 0;
        var cnt = secs[s].querySelector(".gap-domain-count");
        if (cnt) cnt.textContent = String(visCards);
      }
      if (statusEl) {
        if (selGrade === "all" && selMech === "all") statusEl.textContent = "";
        else statusEl.textContent = "Showing " + shown + " of " + params.length + " baseline records.";
      }
    }
    var fgWrap = document.getElementById("gap-fgrade");
    if (fgWrap) fgWrap.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-fg]"); if (!b) return;
      selGrade = b.getAttribute("data-fg");
      [].forEach.call(fgWrap.querySelectorAll("button"), function (x) {
        var on = x === b; x.classList.toggle("is-on", on); x.setAttribute("aria-pressed", String(on));
      });
      applyGapFilters();
    });
    var fmWrap = document.getElementById("gap-fmech");
    if (fmWrap) fmWrap.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-fm]"); if (!b) return;
      selMech = b.getAttribute("data-fm");
      [].forEach.call(fmWrap.querySelectorAll("button"), function (x) {
        var on = x === b; x.classList.toggle("is-on", on); x.setAttribute("aria-pressed", String(on));
      });
      applyGapFilters();
    });
    // The cards render after load, so the browser cannot jump to #EEA-... by
    // itself (the live page is pre-rendered and can). Jump once they exist.
    var id = decodeURIComponent((global.location.hash || "").slice(1));
    var target = id && document.getElementById(id);
    if (target) target.scrollIntoView({ block: "start" });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();
})(window);
