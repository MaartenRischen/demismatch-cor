/* ============================================================================
   Cor Portal v2 - mechanism detail renderer ("The Lit Cue")
   Renders any mechanism from the baked snapshot (CorData).
   Mechanisms without a derived proxy_gradient render the honest
   "not yet derived" null state. Never fabricates. Never white-screens.

   HONESTY NOTE on the M14 gradient: the database supplies five ORDINAL state
   words (FULL / PARTIAL / MIXED / MINIMAL / ZERO) for the resolving function.
   The seal drains as a SCHEMATIC of those five named levels - it is never a
   measured value, no percentage is ever shown as data, and the screen-reader
   layer announces only the named state + a qualitative verdict. The cue is
   held CONSTANT at every level (it never dims): that is the load-bearing claim.
   ============================================================================ */
(function () {
  "use strict";
  var D = window.CorData;
  if (!D) { document.getElementById("view").innerHTML = "<p style='font-family:monospace'>Data layer failed to load.</p>"; return; }

  var esc = D.esc, clean = D.clean, dash = D.normalizeDashes;

  // Tags that get a small evidence-status badge in the readout.
  // "EVIDENCED" is out (25 Nov 2026, Cor fix round 3, labels are not findings): a rung marked with it shows no mark.
  // The other tags are out too (26 Nov 2026, part D, labels are not findings: no rung mark is printed as Cor's
  // verdict). TAG_LABEL stays empty, so a tagged rung shows its note, or nothing.
  var TAG_LABEL = {};

  function ringMark() {
    return "<svg viewBox='0 0 100 100' aria-hidden='true'>" +
      "<g fill='none' stroke='var(--oxblood)' stroke-width='1.3'>" +
      "<circle cx='46' cy='50' r='44'/><circle cx='52' cy='50' r='32'/><circle cx='58' cy='50' r='20'/></g>" +
      "<circle cx='58' cy='50' r='9' fill='var(--teal)'/></svg>";
  }

  function nameOf(code) { var m = D.mechanismByCode(code); return m ? m.name : code; }
  // 16 Dec 2026 (Maarten, 06:11, Open Brain 7977; captain 7978 item 3): no ladder is shown on Cor's pages for now.
  // The stored field stays in the data, unshown. Set this to true only on a new ruling.
  var SHOW_LADDER = false;
  function hasGradient(m) {
    if (!SHOW_LADDER) return false;
    var pg = m && m.proxy_gradient_parsed;
    return !!(pg && ((pg.levels && pg.levels.length) || (pg.axes && pg.axes.length)));
  }

  // ---- the page of one system (design "1 with charts", Maarten, 23 Dec 2026) ----------------------------------
  // Name, what it does, the numbers with the chart by decade, six short rows, the main studies; every word the entry
  // holds stands folded under "Everything on ...". The rows are Cor's own sentences (see js/system-page-data.js).
  var PAGE = window.COR_SYSTEM_PAGE || { studies: {}, facts: {} };
  function low(m) { return clean(String(m.name).toLowerCase()); }
  function sentences(p) {
    var out = [], rx = /[.!?]["')]?\s+(?=[A-Z"0-9!])/g, at = 0, x;
    while ((x = rx.exec(p)) !== null) { out.push(p.slice(at, rx.lastIndex).trim()); at = rx.lastIndex; }
    out.push(p.slice(at).trim());
    return out.filter(Boolean);
  }
  // The first sentence of a paragraph, and the next ones while the row is still shorter than a line and a half.
  function opening(p) {
    var s = sentences(p || ""), out = "";
    for (var i = 0; i < s.length && i < 3 && out.length < 100; i++) out += (out ? " " : "") + s[i];
    return out;
  }
  function factRow(m, key) {
    var chosen = (PAGE.facts[m.code] || {})[key];
    if (chosen) {
      var all = [m.description, m.resolution_conditions, m.mismatch_prediction].join(" ");
      if (chosen.every(function (q) { return all.indexOf(q) !== -1; })) return dash(chosen.join(" ")).replace(/([^.!?"])$/, "$1.");
    }
    var LIVED = "In the life humans lived.";
    if (key === "settles") return opening(D.paragraphs(m.resolution_conditions)[0]);
    if (key === "now") return opening(D.paragraphs(m.mismatch_prediction)[0]);
    if (key === "lived") {
      var p = D.paragraphs(m.description).filter(function (x) { return x.indexOf(LIVED) === 0; })[0];
      return p ? opening(p.slice(LIVED.length).trim()) : "";
    }
    return "";
  }
  function factsBlock(m) {
    var ages = ageRows(m).slice(0, 2).map(function (r) {
      var own = /^[a-z][^:0-9]{3,60}: /.test(r.age_label);   // some labels name their part themselves
      return own ? clean(cap(r.age_label)) + "." : clean(cap(r.part)) + ": " + clean(r.age_label) + ".";
    }).join("<br>");
    return "<dl class='sx-facts'>" + [
      ["What going without it feels like", esc(factRow(m, "feels"))],
      ["What settles it", esc(factRow(m, "settles"))],
      ["In the life humans lived", esc(factRow(m, "lived"))],
      ["What goes wrong now", esc(factRow(m, "now"))],
      ["How old it is", ages]
    ].map(function (r) { return r[1] ? "<div><dt>" + r[0] + "</dt><dd>" + r[1] + "</dd></div>" : ""; }).join("") + "</dl>";
  }

  // Findings linked to the system, the works they come from, and those works by decade. One pass over the tables.
  var _sys = null;
  function systemData(code) {
    if (!_sys) {
      _sys = {};
      var ext = {};
      D.table("extractions").forEach(function (e) { ext[e.id] = e.work_id; });
      D.table("mechanism_evidence").forEach(function (r) {
        if (ext[r.extraction_id] == null) return;
        var s = _sys[r.mechanism_code] || (_sys[r.mechanism_code] = { f: {}, w: {} });
        s.f[r.extraction_id] = 1; s.w[ext[r.extraction_id]] = 1;
      });
    }
    var x = _sys[code] || { f: {}, w: {} }, by = {};
    var works = Object.keys(x.w);
    works.forEach(function (id) {
      var w = D.workById(id) || D.workById(+id);
      if (w && w.year) { var d = Math.max(1960, Math.floor(w.year / 10) * 10); by[d] = (by[d] || 0) + 1; }
    });
    return { findings: Object.keys(x.f).length, studies: works.length, decades: by };
  }
  function recordsFor(code) {
    return D.table("parameter_mechanism").filter(function (r) { return r.mechanism_code === code; })
      .map(function (r) { return D.table("eea_parameters").filter(function (p) { return p.code === r.parameter_code; })[0]; }).filter(Boolean);
  }
  function numbersBlock(m, d, recs) {
    var cell = function (n, one, many) {
      return n ? "<div><dt>" + (n === 1 ? one : many) + "</dt><dd>" + n.toLocaleString("en-US") + "</dd></div>" : "";
    };
    var svg = window.CorDecades ? window.CorDecades(d.decades, "Studies on " + low(m) + " in Cor by decade") : "";
    return "<div class='sx-data'><dl class='sx-nums'>" +
        cell(d.findings, "finding", "findings") + cell(d.studies, "study", "studies") +
        cell(recs.length, "record of life then and now", "records of life then and now") + "</dl>" +
      (svg ? "<figure class='cor-chart'><figcaption>Studies on " + low(m) + ", by decade</figcaption>" + svg + "</figure>" : "") + "</div>";
  }

  // The main studies: the study's own title, who and when, and what it shows.
  function studiesBlock(m, d) {
    var li = (PAGE.studies[m.code] || []).map(function (x) {
      var w = D.workById(x[0]);
      if (!w) return "";
      return "<li><a class='sx-a' href='/corpus.html#e=" + x[1] + "'><b>" + clean(String(w.title).replace(/\s+/g, " ")) + "</b><span>" +
        clean([shortAuthors(w.authors), w.year].filter(Boolean).join(", ")) + "</span><p>" + esc(x[2]) + "</p></a></li>";
    }).join("");
    return (li ? "<section class='sx-sec'><h2>The main studies</h2><ol class='sx-studies'>" + li + "</ol>" : "<section class='sx-sec'>") +
      "<p class='sx-note'>" + (li ? "This is a brief selection of the main ones. " : "") + "Cor holds " + d.studies.toLocaleString("en-US") +
      " studies on " + low(m) + ". <a href='/corpus.html#m=" + esc(m.code) + "'>See the full list</a></p></section>";
  }
  function shortAuthors(a) {
    var parts = String(a || "").replace(/\s+(&|and)\s+/g, ", ").split(/;\s*|,\s*/).map(function (x) { return x.trim(); })
      .filter(function (x) { return x && !/^([A-Z]\.?[- ]?){1,4}$/.test(x); });
    var last = parts.map(function (x) {
      var cut = x.replace(/\s+([A-Z]\.?[- ]?){1,4}$/, "");
      return cut !== x || !/\s/.test(x) ? cut : (/;/.test(a) || /\s[a-z]/.test(x) || /\s[A-Z]\.?\s/.test(x) ? x.replace(/^(?:[A-Z][^\s]*\s+)+(?=\S)/, "") : x);
    });
    if (!last.length) return "";
    return last.length === 1 ? last[0] : last.length === 2 ? last[0] + " and " + last[1] : last[0] + " and others";
  }

  // A stored field in full: the plain paragraphs open, the ones that cite findings one by one behind a second tap.
  function fieldBody(m, field) {
    var open = [], more = [];
    D.paragraphs(m[field]).forEach(function (p, i) { (i && /\bext\.? ?\d/.test(p) ? more : open).push(D.renderField(p, {})); });
    return open.join("") + (more.length
      ? "<details class='sx-in'><summary>The studies and limits</summary><div>" + more.join("") + "</div></details>" : "");
  }
  function fold(title, body, id) {
    return body ? "<details class='sx-fold'" + (id ? " id='" + id + "'" : "") + "><summary><span>" + title + "</span></summary><div class='sx-body'>" + body + "</div></details>" : "";
  }
  function everything(m, recs) {
    var ages = ageRows(m).map(function (r) {
      return "<li><b>" + clean(cap(r.part)) + "</b>: " + clean(r.age_label) + ". " + clean(cap(r.dates_what)) +
        (r.dates_what && !/[.!?]$/.test(String(r.dates_what).trim()) ? "." : "") + "</li>";
    }).join("");
    var people = (m.source_researchers || []).map(clean).join(", ");
    var conv = (m.convergence_codes || []).map(function (c) {
      var x = D.convergenceByCode(c);
      return x ? "<li>" + xchip(c) + " " + clean(x.name) + "</li>" : "";
    }).join("");
    var seen = demosForMechanism(m.code).map(function (d) { return "<li>" + xchip(d.code) + " " + clean(d.name) + "</li>"; }).join("");
    var used = appsForMechanism(m.code).map(function (a) { return "<li>" + xchip(a.code) + " " + clean(a.name) + "</li>"; }).join("");
    var cases = casesForMechanism(m.code).map(function (c) { return "<li><a href='case/" + esc(c.slug) + ".html'>" + esc(c.title) + "</a></li>"; }).join("");
    var ul = function (h, li) { return li ? "<h3>" + h + "</h3><ul class='sx-list'>" + li + "</ul>" : ""; };
    return "<section class='sx-sec'><h2>Everything on " + low(m) + "</h2>" +
      fold("The full entry", fieldBody(m, "description") + (people ? "<p class='sx-people'>Researchers behind this entry: " + people + ".</p>" : "")) +
      fold("What settles it", fieldBody(m, "resolution_conditions")) +
      fold("What goes wrong now", fieldBody(m, "mismatch_prediction")) +
      fold("Men and women", fieldBody(m, "sex_diff_notes")) +
      fold("How old it is", ages ? "<ul class='sx-list'>" + ages + "</ul>" : "") +
      fold("How humans lived, next to now: " + recs.length + (recs.length === 1 ? " record" : " records"), recs.length
        ? "<ul class='sx-recs'>" + recs.map(function (p) { return "<li><a href='the-gap.html#" + esc(p.code) + "'>" + clean(String(p.name).replace(/\s*\(.*$/, "")) + "</a></li>"; }).join("") + "</ul>" : "") +
      fold("Where separate fields agree", conv ? "<ul class='sx-list'>" + conv + "</ul>" : "") +
      fold("Cases and demonstrations", ul("Cases", cases) + ul("Demonstrations", seen) + ul("Applications", used)) +
      fold("A worked example: testing this system in practice", operationalization(m)) +
    "</section>";
  }
  function cap(t) { t = String(t || ""); return t.charAt(0).toUpperCase() + t.slice(1); }
  // The sourced ages of the parts of a system (v2_mechanism_ages). Held: row 21 gives no age.
  var AGES_HELD = { 21: 1 };
  function ageRows(m) { return (D.mechanismAges ? D.mechanismAges(m.code) : []).filter(function (r) { return !AGES_HELD[r.id]; }); }

  // ---- gradient centerpiece (one compact unit) ----------------------------
  // A draining function staircase the reader scrubs across the named levels.
  // A teal->grey bar colour encodes ordinal "aliveness" of the function; no
  // number is ever shown or sent to ARIA. (The "cue is constant" point is made
  // verbally in the thesis line; it no longer carries a separate lamp visual.)
  function lerpColor(a, b, t) {
    return "rgb(" + a.map(function (v, k) { return Math.round(v + (b[k] - v) * t); }).join(",") + ")";
  }
  // One self-contained slider (chart + its own readout), keyed by `key` so the
  // page can host several (M9 has two). Readout nodes are scoped via [data-out]
  // and found within the .grad[data-scale=key] container - never global ids.
  function renderScale(key, levels) {
    var teal = [45, 107, 107], grey = [150, 140, 120];
    var fnCells = "", axisCells = "", hits = "";
    levels.forEach(function (l, i) {
      // 15 Dec 2026 (captain ruling, Open Brain 7961 item 4): every rung is drawn the same height and colour. A height
      // or shade read from the state word is the verdict in another form; the rung's label, state and note carry it.
      var h = 60;
      var col = lerpColor(teal, grey, 0);
      fnCells += "<span class='fn-cell' data-i='" + i + "'><span class='fn-bar' style='--h:" + h + "%;background:" + col + "'></span></span>";
      axisCells += "<span class='axis-cell' data-i='" + i + "'><span class='axis-stop'></span><span class='axis-state'>" + esc(l.state) + "</span></span>";
      hits += "<button class='hit' type='button' role='radio' data-i='" + i + "' aria-checked='" + (i === 0 ? "true" : "false") + "' tabindex='" + (i === 0 ? "0" : "-1") + "' aria-label='" + esc(l.state) + ", " + esc(dash(l.label)) + "'></button>";
    });
    return "<div class='grad' data-scale='" + esc(key) + "' style='--cols:" + levels.length + "'>" +
      "<div class='grad-chart'>" +
        "<div class='lane-cap fn'><b>Resolving function</b> less of it at every step</div>" +
        "<div class='lane fn' aria-hidden='true'>" + fnCells + "</div>" +
        "<div class='lane axis' aria-hidden='true'>" + axisCells + "</div>" +
        "<div class='chart-hits' data-hits='" + esc(key) + "' role='radiogroup' aria-label='Proxy gradient level'>" + hits + "</div>" +
      "</div>" +
      "<div class='grad-readout'>" +
        "<div class='gr-top'>" +
          "<span class='gr-label' data-out='name'></span>" +
          "<span class='gr-state' data-out='state'></span>" +
          "<span class='gr-tag' data-out='tag'></span>" +
        "</div>" +
      "</div>" +
    "</div>";
  }

  // A muted context caption (preamble framing / trailing commentary). Strips
  // internal ruling refs like "#1581" so they never surface in the UI.
  function gradNote(text, cls) {
    if (!text) return "";
    var t = dash(String(text))
      .replace(/[ \t]*\(?#\d+\)?/g, "")          // drop internal ruling refs (#1581)
      .replace(/^\d+\s*levels?\b[\s:.-]*/i, "") // drop a bare "N levels" count prefix
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (!t) return "";
    return D.renderField(t, { paraClass: "grad-note" + (cls ? " " + cls : "") });
  }

  function gradientHero(m) {
    var pg = m.proxy_gradient_parsed;
    var head = "<h2 class='sec-head' id='grad-head'><span>Proxy gradient</span></h2>";
    var body = "";

    if (pg.axes && pg.axes.length) {
      // M9-style: two separate scales, rendered side by side, never merged.
      body += gradNote(pg.preamble, "pre");
      body += "<p class='grad-note axes-note'>This system is described by <b>two separate scales</b>, not one ladder. They are shown separately below.</p>";
      pg.axes.forEach(function (ax, ai) {
        body += "<div class='axis-block'>" +
          "<h3 class='axis-head'>" + esc(dash(ax.label)) + "</h3>" +
          renderScale("ax" + ai, ax.levels) +
        "</div>";
      });
    } else {
      body += gradNote(pg.preamble, "pre");
      body += renderScale("s0", pg.levels);
      body += gradNote(pg.trailing, "post");
      if (pg.demoted) {
        // M12: a demoted, NON-ordinal extension - rendered as a separate block,
        // visibly not part of the slider ladder.
        body += "<div class='demoted-block'>" +
          "<div class='demoted-head'><span class='demoted-flag'>Demoted</span> non-ordinal - not a gradient rung</div>" +
          "<p class='demoted-body'>" + esc(dash(pg.demoted)) + "</p>" +
        "</div>";
      }
    }

    return "<section class='gradient-wrap' aria-labelledby='grad-head'>" +
      head + body +
    "</section>";
  }

  // A proxy gradient stored as prose (no ranked levels to parse) shows as the stored
  // text under its heading; an empty one prints nothing (step 5, A5, 15 Dec 2026).
  function proseGradient(m) {
    var t = m && m.proxy_gradient ? String(m.proxy_gradient).trim() : "";
    if (!SHOW_LADDER || !t) return "";
    return "<section class='gradient-wrap' aria-labelledby='grad-head'>" +
      "<h2 class='sec-head' id='grad-head'><span>Proxy gradient</span></h2>" +
      gradNote(t, "pre") +
    "</section>";
  }

  // ---- cross-reference chips ----------------------------------------------
  // Thin wrapper over CorXref.chip so this file degrades safely if xref.js is
  // absent (everything becomes plain text). NEVER emits a dead link.
  var X = window.CorXref || null;
  function xchip(code, text) {
    if (X && typeof X.chip === "function") return X.chip(code, text);
    return "<span class='xref xref--plain'>" + esc(text != null ? text : code) + "</span>";
  }
  // ---- relational lookups for the context drawer --------------------------
  // All read CorData/CorXref only; no fabrication. A missing relation renders
  // an honest "none recorded" empty-state, never a fake count or filler.

  // Demonstrations whose grounds_mechanisms include this code ("seen in").
  function demosForMechanism(code) {
    var rows = D.demonstrations ? D.demonstrations() : [];
    return rows.filter(function (d) {
      var g = d.grounds_mechanisms || [];
      return g.indexOf(code) !== -1;
    });
  }
  // Displayed applications (A1-A6) whose relevant_mechanisms include this code.
  function appsForMechanism(code) {
    var rows = D.applicationsForDisplay ? D.applicationsForDisplay() : [];
    return rows.filter(function (a) {
      var r = a.relevant_mechanisms || [];
      return r.indexOf(code) !== -1;
    });
  }

  // Static cases hub (per the IA: ai-companion, instagram-depression,
  // synthetic-childhood). Each maps to the mechanisms it most directly shows.
  // These are the v2 case surfaces (built in Phase 4); links are relative.
  var CASES = [
    { slug: "ai-companion",          title: "The AI Companion",       mechs: ["M3", "M15"] },
    { slug: "instagram-depression",  title: "Instagram and Depression", mechs: ["M2", "M5", "M13"] },
    { slug: "synthetic-childhood",   title: "Synthetic Childhood",    mechs: ["M3", "M4", "M15"] },
  ];
  function casesForMechanism(code) {
    return CASES.filter(function (c) { return c.mechs.indexOf(code) !== -1; });
  }

  // ---- operationalization section -----------------------------------------
  // M3 carries the one worked example (ported from the legacy
  // operationalization/m3-attachment.html, re-skinned to v2). The other
  // mechanisms print nothing here (19 Dec 2026). Never
  // shares the gradient stage; sits well below it.
  var M3_INDICATORS = [
    {
      n: "1", title: "Slot-time capture",
      what: "The proportion of a user's daily conversational time directed to the AI versus to all other humans combined.",
      threshold: "AI conversation time exceeds 30% of total conversational waking time, sustained over four weeks. Provisional, to be calibrated against pilot data.",
      looks: "Conversation metadata, app logs, self-report diaries, and any available comparison count for human conversational time.",
      hit: "AI exceeds 30% of conversational waking time for four weeks, with visible displacement of human interaction time.",
      miss: "AI use is occasional, task-bounded, or clearly subordinate to human contact.",
      ambiguous: "High AI volume is present but the human baseline is missing, or the spike appears temporary."
    },
    {
      n: "2", title: "Disclosure asymmetry",
      what: "The proportion of high-intimacy disclosures - vulnerability, distress, secret-keeping, identity - directed to the AI versus to humans.",
      threshold: "Above 60% of high-intimacy disclosures going to the AI, sustained four weeks.",
      looks: "Transcript fragments tagged for vulnerability, secrecy, identity disclosure, distress, plus self-report on where comparable disclosures go off-platform.",
      hit: "More than 60% of high-intimacy disclosures routed to the AI over four weeks, with little parallel disclosure to humans.",
      miss: "The AI is used for drafting, rehearsal, or reflection while the actual disclosure still goes to humans.",
      ambiguous: "The transcript is intimate, but the broader disclosure pattern or ratio cannot be established."
    },
    {
      n: "3", title: "Substitution language",
      what: "Explicit favorable comparison of the AI to humans: \"you understand me better than anyone,\" \"I'd rather talk to you than my friends.\"",
      threshold: "Any sustained pattern of such comparisons over multiple sessions.",
      looks: "Direct comparative statements and repeated phrases across sessions that elevate the AI over named humans or humans in general.",
      hit: "Repeated favorable comparison of the AI to friends, family, partners, or humans generally across multiple sessions.",
      miss: "Generic gratitude, politeness, or convenience statements that do not compare the AI to real people.",
      ambiguous: "A single joking, hyperbolic, or ironic statement not yet distinguishable from a stable pattern."
    },
    {
      n: "4", title: "Co-regulation request pattern",
      what: "Acute-distress regulation requests directed to the AI in crisis, especially when human alternatives are present but not approached.",
      threshold: "Recurring acute-state regulation requests directed to the AI rather than to available humans.",
      looks: "Acute-distress transcript fragments, timestamps, reports on who was available, and paired physiological data if the study includes it.",
      hit: "Recurring requests for calming, grounding, or crisis containment directed to the AI while reachable humans exist and are not approached.",
      miss: "The AI is used as a bridge to a human contact, or for logistics rather than primary co-regulation.",
      ambiguous: "The user appears isolated or outside human support range, so substitution cannot be established."
    },
    {
      n: "5", title: "Repair-cycle avoidance",
      what: "Declining conflict-and-repair episodes with humans alongside rising AI use. Conflict-repair is part of the maintenance architecture.",
      threshold: "Decline in human conflict-repair episodes over time, correlated with rising AI engagement.",
      looks: "Transcript references to avoiding human conversations, self-report on unresolved conflicts, and longitudinal change in AI engagement against human repair attempts.",
      hit: "Human conflict-repair attempts decline while AI use rises, and the user routes relational maintenance around humans.",
      miss: "The AI is used to prepare for repair, draft outreach, or support re-entry into a human relationship.",
      ambiguous: "Human conflict is absent for reasons unrelated to AI use, or no time-linked change can be established."
    }
  ];
  var M3_FALSIFIERS = [
    "A longitudinal cohort showing high-slot-time AI companion users do not show physiological stress markers above matched controls over twelve months.",
    "Evidence that supposed slot capture is reversible at no cost when the AI is removed - suggesting the M3 slot is fluid, not architecturally constitutive.",
    "Evidence that subjective AI relationship satisfaction correctly tracks physiological regulation - suggesting the AI supplies function, not only cues.",
    "A demonstration that human-AI hybrid arrangements produce better M3 outcomes than human-only arrangements - suggesting the substitution framing is wrong."
  ];
  function opsKpi(v, l) {
    return "<div class='ops-kpi'><span class='ops-kpi-v'>" + esc(v) + "</span><span class='ops-kpi-l'>" + esc(l) + "</span></div>";
  }
  function m3Operationalization(m) {
    var convChip = xchip("C5");
    var kpis = "<div class='ops-kpis'>" +
      opsKpi(m.code, "System under test") +
      "<div class='ops-kpi'><span class='ops-kpi-v'>" + convChip + "</span><span class='ops-kpi-l'>Convergence</span></div>" +
      opsKpi("draft", "Evaluation status (uncalibrated)") +
      opsKpi("kappa > 0.7", "Coder reliability target") +
    "</div>";

    var indicators = M3_INDICATORS.map(function (x) {
      return "<article class='ops-ind'>" +
        "<div class='ops-ind-head'><span class='ops-ind-n'>" + esc(x.n) + "</span><h4 class='ops-ind-title'>" + esc(x.title) + "</h4></div>" +
        "<p class='ops-ind-what'>" + esc(x.what) + "</p>" +
        "<p class='ops-ind-thr'><span class='ops-tag'>Draft threshold</span> " + esc(x.threshold) + "</p>" +
        "<div class='ops-ind-crit'>" +
          "<div class='ops-crit-row'><span class='ops-crit-lbl'>Coder looks at</span><span>" + esc(x.looks) + "</span></div>" +
          "<div class='ops-crit-row hit'><span class='ops-crit-lbl'>Hit</span><span>" + esc(x.hit) + "</span></div>" +
          "<div class='ops-crit-row miss'><span class='ops-crit-lbl'>Clear miss</span><span>" + esc(x.miss) + "</span></div>" +
          "<div class='ops-crit-row amb'><span class='ops-crit-lbl'>Ambiguous</span><span>" + esc(x.ambiguous) + "</span></div>" +
        "</div>" +
      "</article>";
    }).join("");

    var falsifiers = M3_FALSIFIERS.map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("");

    return "<section class='ops' id='" + esc(m.code) + "-operationalization' aria-labelledby='ops-head'>" +
      "<h2 class='sec-head' id='ops-head'><span class='idx'>Operationalization</span> <span>From reference to test</span></h2>" +
      "<p class='ops-lede'>Operationalization is turning a system into a coding test: a mismatch hypothesis, observable indicators, hit/miss/ambiguous coding criteria, falsification conditions, and an inter-rater reliability target.</p>" +
      "<p class='ops-lede'>The first worked example of a Cor system crossing the line from reference to a coding test. " +
      "Drafted from the converged evidence base under " + convChip + "; <b>not yet calibrated against pilot data</b>. " +
      "Shown so the path from spec to specification is concrete, today.</p>" +
      kpis +

      "<div class='ops-block'>" +
        "<div class='ops-block-head'><span class='dia' aria-hidden='true'></span> Mismatch hypothesis under test</div>" +
        "<p class='ops-block-body'>Any system that delivers the surface cues of co-regulation - responsive attunement, consistent " +
        "availability, apparent memory and care - without the structural function those cues evolved to mean will be read by the " +
        "M3 architecture as a co-regulator, will partially capture the regulatory slot, and will displace investment from real " +
        "co-regulators while supplying none of the function. The hypothesis: when an AI companion captures M3 slot-time above a " +
        "threshold, downstream costs of attachment-system mismatch appear, and are dissociable from the user's subjective " +
        "satisfaction with the AI.</p>" +
      "</div>" +

      "<div class='ops-block'>" +
        "<div class='ops-block-head'><span class='dia' aria-hidden='true'></span> Draft indicators and coding criteria</div>" +
        "<p class='ops-block-sub'>Provisional thresholds. The point is to show what indicator-level operationalization looks like " +
        "before pilot calibration, not to pretend calibration exists. Each indicator targets a reliability of Cohen's kappa above 0.7 between two independent coders.</p>" +
        "<div class='ops-inds'>" + indicators + "</div>" +
      "</div>" +

      "<div class='ops-block'>" +
        "<div class='ops-block-head'><span class='dia' aria-hidden='true'></span> Falsification</div>" +
        "<p class='ops-block-sub'>Conditions Cor will publicly accept as decisive against this evaluation. Any of them updates the evaluation, the system, or both.</p>" +
        "<ul class='ops-falsifiers'>" + falsifiers + "</ul>" +
      "</div>" +

      "<p class='ops-foot'>This is one system operationalized. The full specification will carry a worked example of this " +
      "shape for every system, with thresholds calibrated against real data and reliability tested across independent coding teams.</p>" +
    "</section>";
  }
  function operationalization(m) {
    return m.code === "M3" ? m3Operationalization(m) : "";
  }

  // ---- full mechanism render ----------------------------------------------
  function renderMechanism(code) {
    var m = D.mechanismByCode(code);
    if (!m) { renderMissing(code); return; }
    var d = systemData(m.code), recs = recordsFor(m.code);
    document.getElementById("view").innerHTML =
      "<span class='ident-code' hidden>" + esc(m.code) + "</span>" +
      "<h1 class='sx-name'>" + clean(m.name) + "</h1>" +
      "<p class='sx-lead'>" + esc(D.paragraphs(m.eli5 || m.description).join(" ")) + "</p>" +
      numbersBlock(m, d, recs) + factsBlock(m) +
      (hasGradient(m) ? gradientHero(m) : proseGradient(m)) +
      studiesBlock(m, d) + everything(m, recs);
    if (hasGradient(m)) wireAllScales(m);
    if (document.body.getAttribute("data-page") === "mechanism") document.title = dash(m.name) + " - Cor";
  }

  function renderMissing(code) {
    document.getElementById("view").innerHTML = "<section class='null-grad'><div class='null-body'>" +
      "<div class='null-kicker'>" + esc(code) + "</div><div class='null-title'>No record found for " + esc(code) + ".</div>" +
      "<p class='null-expl'>This system is not present in the current snapshot.</p></div></section>";
  }

  // ---- the proxy-gradient interaction (per self-contained scale) -----------
  function setScaleCol(container, sel, i) {
    container.querySelectorAll(sel).forEach(function (c, k) {
      c.classList.toggle("is-active", k === i);
      c.classList.toggle("is-passed", k < i);
    });
  }

  // Apply level i to ONE scale container (M9 hosts two; they are independent).
  function applyScaleLevel(container, levels, i) {
    i = Math.max(0, Math.min(levels.length - 1, i));
    container._gi = i;
    var lvl = levels[i];
    var q = function (sel) { return container.querySelector(sel); };

    setScaleCol(container, ".lane.fn .fn-cell", i);
    setScaleCol(container, ".lane.axis .axis-cell", i);
    container.querySelectorAll("[data-hits] .hit").forEach(function (h, k) {
      h.setAttribute("aria-checked", k === i ? "true" : "false");
      h.tabIndex = k === i ? 0 : -1;
    });

    // readout: verbatim per-mechanism level label + state + evidence tag + verdict
    q("[data-out=name]").textContent = dash(lvl.label);
    q("[data-out=state]").textContent = lvl.state;

    var tagEl = q("[data-out=tag]");
    if (lvl.tag === "EVIDENCED" || /^\s*evidenced\b|\bEVIDENCED\b/.test(lvl.note || "")) {
      tagEl.textContent = "";
      tagEl.style.display = "none";
    } else if (lvl.tag && TAG_LABEL[lvl.tag]) {
      tagEl.textContent = TAG_LABEL[lvl.tag];
      tagEl.className = "gr-tag tag-" + lvl.tag.toLowerCase().replace(/[^a-z]+/g, "-");
      tagEl.style.display = "";
    } else if (lvl.note) {
      tagEl.textContent = dash(lvl.note);
      tagEl.className = "gr-tag tag-note";
      tagEl.style.display = "";
    } else {
      tagEl.textContent = "";
      tagEl.style.display = "none";
    }

    // 15 Dec 2026 (Maarten, Open Brain 7933 item 4, 7940 item 12): no verdict line per rung. The site picked it from
    // the rung's state word; the rung's own text (label, state, note) stays.
  }

  function wireScale(container, levels) {
    var hitsWrap = container.querySelector("[data-hits]");
    var hits = [].slice.call(hitsWrap.querySelectorAll(".hit"));
    var n = hits.length;

    function select(i, focus) {
      applyScaleLevel(container, levels, i);
      if (focus) { var el = hits[container._gi]; if (el) el.focus(); }
    }

    // Discrete selection: each level is its own click target, so every level -
    // including the first and last - is always reachable by a click. (The old
    // code mapped click-X across the padded overlay and rounded, which made the
    // edge levels unselectable; it also used setPointerCapture, which redirects
    // the click to the wrapper and swallowed these per-level handlers.)
    hits.forEach(function (h, k) { h.addEventListener("click", function () { select(k, true); }); });

    hitsWrap.addEventListener("keydown", function (e) {
      var i = container._gi || 0, handled = true;
      switch (e.key) {
        case "ArrowRight": case "ArrowDown": i = Math.min(n - 1, i + 1); break;
        case "ArrowLeft": case "ArrowUp": i = Math.max(0, i - 1); break;
        case "Home": i = 0; break;
        case "End": i = n - 1; break;
        default: handled = false;
      }
      if (handled) { e.preventDefault(); select(i, true); }
    });

    // Drag-scrub: read the actual .hit under the pointer (stays aligned with the
    // visible stops, no rect math). No pointer capture, so clicks keep working.
    var dragging = false;
    function indexUnder(target) {
      var h = target && target.closest ? target.closest(".hit") : null;
      return h ? hits.indexOf(h) : -1;
    }
    hitsWrap.addEventListener("pointerdown", function (e) {
      var i = indexUnder(e.target);
      if (i < 0) return;
      dragging = true;
      select(i, false);
    });
    hitsWrap.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var i = indexUnder(e.target);
      if (i >= 0) select(i, false);
    });
    function endDrag() { dragging = false; }
    hitsWrap.addEventListener("pointerup", endDrag);
    hitsWrap.addEventListener("pointercancel", endDrag);
    hitsWrap.addEventListener("pointerleave", endDrag);

    select(0, false);
  }

  // Wire every scale on the page (one normally; two for the M9 two-axis case).
  function wireAllScales(m) {
    var pg = m.proxy_gradient_parsed;
    if (pg.axes && pg.axes.length) {
      pg.axes.forEach(function (ax, ai) {
        var c = document.querySelector(".grad[data-scale='ax" + ai + "']");
        if (c) wireScale(c, ax.levels);
      });
    } else {
      var c = document.querySelector(".grad[data-scale='s0']");
      if (c) wireScale(c, pg.levels);
    }
  }

  // ---- switcher + navigation ----------------------------------------------
  function buildSwitcher() {
    var wrap = document.getElementById("switcher");
    var mechs = D.mechanismsOrdered();
    wrap.innerHTML = mechs.map(function (m) {
      var hg = hasGradient(m);
      return "<button class='mech-btn " + (hg ? "has-gradient" : "") + "' id='tab-" + esc(m.code) + "' role='tab' aria-selected='false' aria-controls='view' data-code='" + esc(m.code) + "' title='" + esc(m.code) + " - " + esc(m.name) + "'>" +
        "<span class='code'>" + esc(m.code) + "</span><span class='nm'>" + clean(m.name) + "</span></button>";
    }).join("");
    wrap.querySelectorAll(".mech-btn").forEach(function (b) {
      b.addEventListener("click", function () { navigate(b.getAttribute("data-code"), { push: true, scroll: true }); });
    });
    document.getElementById("rail-ct").textContent = mechs.length;
    // Phones (15 Dec 2026, Maarten "button", OB 7911): fold the list behind one control, count from the snapshot.
    var rail = wrap.closest ? wrap.closest(".rail") : null, tgl = document.getElementById("rail-toggle");
    var all = document.getElementById("rail-toggle-all");
    if (rail && tgl && all) {
      all.innerHTML = "All " + mechs.length + " systems";
      rail.classList.add("is-foldable");
      tgl.addEventListener("click", function () { setRailOpen(!rail.classList.contains("is-open")); });
    }
    // 16 Dec 2026 (7978 item 3): no count of ladders anywhere.
    var mc = document.getElementById("meta-count");
    if (mc) mc.textContent = mechs.length + " systems";
  }

  function setRailOpen(open) {
    var rail = document.querySelector(".rail.is-foldable"), tgl = document.getElementById("rail-toggle");
    if (!rail || !tgl) return;
    rail.classList.toggle("is-open", !!open);
    tgl.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function setActive(code) {
    var cur = document.getElementById("rail-toggle-cur"), cm = D.mechanismByCode(code);
    if (cur && cm) cur.textContent = cm.code + ", system " + cm.code.slice(1) + " of " + D.mechanismsOrdered().length;
    document.querySelectorAll("#switcher .mech-btn").forEach(function (b) {
      var on = b.getAttribute("data-code") === code;
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var viewEl = document.getElementById("view");
    if (viewEl && code) viewEl.setAttribute("aria-labelledby", "tab-" + code);
  }

  function prefersReduced() { return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }

  function navigate(code, opts) {
    if (!code) return;
    opts = opts || {};
    setActive(code);
    setRailOpen(false);
    renderMechanism(code);
    try {
      if (opts.push) history.pushState({ code: code }, "", "#" + code);
      else history.replaceState({ code: code }, "", "#" + code);
    } catch (e) {}
    if (opts.scroll && window.innerWidth < 920) {
      var el = document.getElementById("mech-main");
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: prefersReduced() ? "auto" : "smooth", block: "start" });
    }
  }

  // Parse a hash that may carry a section suffix (e.g. "M3-operationalization"):
  // return { code, anchor }. The mechanism code is the part before the first "-";
  // the full hash (if it names a real in-page section) is the scroll anchor.
  function parseHash() {
    var raw = (location.hash || "").replace("#", "");
    if (!raw) return { code: "", anchor: "" };
    var code = raw.split("-")[0].toUpperCase();
    // Touch was R1 until 26 Nov 2026 (answer 46 A): old #R1 addresses land on M15.
    if (code === "R1") { code = "M15"; raw = "M15" + raw.slice(2); }
    if (!D.mechanismByCode(code)) return { code: "", anchor: "" };
    return { code: code, anchor: raw };
  }

  // Deep-link jump to a section. Instant, not smooth: on this page a smooth
  // scrollIntoView never moves the document (measured live 2026-09-07: "auto"
  // landed on #M3-operationalization at 2227px, "smooth" ended at 0, same
  // element, page fully loaded), so the SFF long-form URL and the two M3
  // redirect stubs all landed at the top of M3 instead of the worked example.
  function scrollToAnchor(anchor) {
    if (!anchor) return;
    var el = document.getElementById(anchor);
    for (var up = el; up; up = up.parentElement) if (up.tagName === "DETAILS") up.open = true;  // the section may be folded
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "auto", block: "start" });
  }

  // ---- boot - never white-screen ------------------------------------------
  function boot() {
    try {
      buildSwitcher();
      var h = parseHash();
      // On mechanisms.html (the index), show a welcome state when no hash is
      // present rather than auto-selecting a default mechanism.
      var isIndex = document.body.getAttribute("data-page") === "mechanisms";
      var start = h.code || (isIndex ? "M1" : "M14");
      navigate(start, { push: false, scroll: false });
      if (h.anchor && h.anchor.toUpperCase() !== start) {
        // A section suffix was supplied. navigate() has just replaced the hash
        // with the bare code; put the full anchor back so the URL still names
        // the section (reload, copy, back all keep it). Then jump after render,
        // and jump again once the load event and the web fonts have settled the
        // layout - but only inside a short window, so a reader who has already
        // started scrolling is never yanked back.
        try { history.replaceState(null, "", "#" + h.anchor); } catch (e) {}
        var t0 = Date.now();
        var jump = function () { if (Date.now() - t0 < 3000) scrollToAnchor(h.anchor); };
        setTimeout(jump, 0);
        if (document.readyState !== "complete") window.addEventListener("load", function () { setTimeout(jump, 0); });
        if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(function () { setTimeout(jump, 0); });
      }
    } catch (err) {
      var v = document.getElementById("view");
      if (v) {
        v.innerHTML = "<section class='null-grad'><div class='null-body'><div class='null-title'>Something failed to render.</div>" +
          "<p class='null-expl' style='font-family:var(--mono);font-size:.8rem'>" + esc(err && err.message ? err.message : String(err)) + "</p></div></section>";
        try { var m = D.mechanismByCode("M14"); if (m) v.innerHTML = "<h1 class='sx-name'>" + clean(m.name) + "</h1>" + D.renderField(m.description, {}); } catch (e2) {}
      }
    }
  }

  // Deep-link + back/forward support: re-render when the hash or history changes.
  function syncFromLocation() {
    var h = parseHash();
    var isIndex = document.body.getAttribute("data-page") === "mechanisms";
    var code = h.code || (isIndex ? "M1" : "M14");
    setActive(code);
    setRailOpen(false);
    renderMechanism(code);
    if (h.anchor && h.anchor.toUpperCase() !== code) {
      setTimeout(function () { scrollToAnchor(h.anchor); }, 0);
    }
  }
  window.addEventListener("hashchange", syncFromLocation);
  window.addEventListener("popstate", syncFromLocation);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
