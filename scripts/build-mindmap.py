#!/usr/bin/env python3
"""
build-mindmap.py - regenerate the Cor mind map from the baked snapshot.

The mind map is NOT hand-maintained. It is a markmap (markdown -> interactive
tree) generated entirely from data/snapshot.json - the same read-only projection
of Cor v2 that the rest of the portal renders from. Re-run this after
build-snapshot.py and the map's counts, foundations, convergences, mechanisms,
tiers, evidence numbers, applications, demonstrations, domains, researchers and
their deep-links into the portal all update together. Nothing is invented; a
field that is absent simply does not render (no fabrication).

Output:
  js/mindmap-data.js  -> window.COR_MINDMAP_MD (the markmap source string) +
                         window.COR_MINDMAP_META (provenance + counts)

Run:
  python3 scripts/build-snapshot.py   # refresh the snapshot from live Cor (read-only)
  python3 scripts/build-mindmap.py    # regenerate the map from that snapshot

Every node that has a canonical code is emitted already linked to its v2 surface
(relative URLs, so they resolve in staging now and on cor.demismatch.com after
the swap):
  foundations -> derivation.html#deriv-<layer>
  mechanisms  -> mechanism.html#<CODE>
  convergences-> reference.html#ref-convergences
  demonstr.   -> reference.html#ref-demonstrations
  applications-> reference.html#ref-applications   (A7/A8 are cut from the portal
                 display, so they render as plain text - no dead links, ever)
  domains     -> reference.html#ref-domains
  researchers -> reference.html#ref-thinkers
  gaps        -> reference.html#ref-gaps
"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from grade_labels import PUBLIC_GRADE, PUBLIC_GRADE_ORDER  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAPSHOT = os.path.join(ROOT, "data", "snapshot.json")
OUT_JS = os.path.join(ROOT, "js", "mindmap-data.js")

# Cor identity palette for the markmap branch colors (teal, gold, oxblood, olive,
# amber-rust, teal-deep) - inherited from tokens.css. colorFreezeLevel:2 gives
# each top-level section its own steady Cor colour.
COLORS = ["#2d6b6b", "#c4962c", "#5a2a32", "#6f8f55", "#b5702a", "#1f4f4f"]

LAYER_ORDER = ["frame", "premise", "property", "consequence"]
LAYER_LABEL = {"frame": "L0 - Frame", "premise": "L1 - Premises",
               "property": "L2 - Properties", "consequence": "L3 - Consequences"}


def md_escape(s):
    # markmap renders markdown; keep link/emphasis syntax from leaking out of data.
    return str(s or "").replace("[", "(").replace("]", ")").replace("\n", " ").strip()


def brief(s, limit=180):
    """A map node is read at a glance: keep the first sentence, capped at `limit`.
    The full text always lives on the linked surface; the map is the overview."""
    s = md_escape(s)
    if not s:
        return s
    # prefer a sentence boundary
    for end in (". ", "; "):
        i = s.find(end)
        if 0 < i <= limit:
            return s[: i + 1].strip()
    if len(s) > limit:
        cut = s.rfind(" ", 0, limit)
        return s[: cut if cut > 0 else limit].rstrip() + "..."
    return s


def link(text, href):
    return "[" + md_escape(text) + "](" + href + ")" if href else md_escape(text)


def code_href(code):
    """Map any canonical code to its v2 surface (relative). None -> plain text."""
    if not code:
        return None
    c = code.strip().upper()
    if c in MECH_LAYER:                       # mechanisms from snapshot
        return "mechanism.html#" + c
    if c in FOUND_LAYER:                      # OF*/P*/DA*/DC*
        return "derivation.html#deriv-" + FOUND_LAYER[c]
    if c.startswith("C"):
        return "reference.html#ref-convergences"
    if c.startswith("ED"):
        return "reference.html#ref-demonstrations"
    if c.startswith("A"):
        # A7/A8 are cut from the portal's Applications display -> no link.
        return "reference.html#ref-applications" if c in DISPLAYED_APPS else None
    if c.startswith("G"):
        return "reference.html#ref-gaps"
    if c.startswith("BT"):
        return "reference.html#ref-papers"
    return None


def chip(code):
    """A code rendered as a deep-link where a surface exists, else plain text."""
    href = code_href(code)
    return link(code, href) if href else code


def load():
    if not os.path.exists(SNAPSHOT):
        sys.exit("snapshot.json not found - run scripts/build-snapshot.py first.")
    with open(SNAPSHOT) as f:
        return json.load(f)


snap = load()
T = snap.get("tables", {})
COUNTS = snap.get("counts", {})
DERIVED = snap.get("derived", {})
META = snap.get("meta", {})

foundations = T.get("foundations", [])
mechanisms = T.get("mechanisms", [])
convergences = T.get("convergences", [])
applications = T.get("applications", [])
demonstrations = T.get("empirical_demonstrations", [])
domains = T.get("domains", [])
researchers = T.get("researchers", [])


def people_groups(records):
    """The same people js/reference.js lists and scripts/corcounts.py counts (js/people-data.js): a record that holds two
    names gives two people, a person in two records stands once, and a framework is no person. A role that is only a note
    about work still to do in the database is left out."""
    raw = open(os.path.join(ROOT, "js", "people-data.js"), encoding="utf-8").read()
    table = json.loads(raw[raw.index("window.COR_PEOPLE = ") + len("window.COR_PEOPLE = "):].rstrip().rstrip(";"))
    seen, groups, frames = set(), [], []
    for tval, tlabel in (("foundational", "Foundational"), ("empirical", "Empirical"), ("adjacent", "Adjacent / Challenge")):
        rows = []
        for r in records:
            if (r.get("tier") or "").lower() != tval:
                continue
            if r["name"] in table["frameworks"]:
                frames.append((table["frameworks"][r["name"]], ""))
                continue
            role = (r.get("spec_role") or "").strip()
            if re.search(r"\bv1\b|\bpending\b|placeholder", role):
                role = ""
            for p in table["people"].get(r["name"], [["", r["name"]]]):
                name = (p[0] + " " + p[1]).strip()
                if name not in seen:
                    seen.add(name)
                    rows.append((name, role))
        groups.append((tlabel, rows))
    return len(seen), groups + [("Frameworks", frames)]


N_PEOPLE, PEOPLE_GROUPS = people_groups(researchers)
gaps = T.get("gaps", [])
extractions = T.get("extractions", [])

# Lookups used by code_href / chip.
FOUND_LAYER = {f["code"].upper(): f.get("layer", "") for f in foundations}
MECH_LAYER = {m["code"].upper(): True for m in mechanisms}
# Portal cut A7 + A8 from the Applications display; mirror that for linking only.
DISPLAYED_APPS = {a["code"].upper() for a in applications if a["code"].upper() not in ("A7", "A8")}

EV_BY_MECH = DERIVED.get("evidence_counts_by_mechanism", {})

# Per-foundation evidence count, derived from extractions if the table carries
# foundation_codes; absent -> the evidence line is simply omitted (no fabrication).
EV_BY_FOUND = {}
for x in extractions:
    for fc in (x.get("foundation_codes") or []):
        EV_BY_FOUND[fc.upper()] = EV_BY_FOUND.get(fc.upper(), 0) + 1

# Per-system public-label counts (each finding once), rubric order, zero labels left out.
_EQ = {x.get("id"): x.get("evidence_quality") for x in extractions}
_LAB = {}
for _r in {(r.get("mechanism_code"), r.get("extraction_id")) for r in T.get("mechanism_evidence", [])}:
    _l = PUBLIC_GRADE.get(_EQ.get(_r[1]))
    if _l and _r[0]:
        _c = _LAB.setdefault(_r[0].upper(), {})
        _c[_l] = _c.get(_l, 0) + 1
LABELS_BY_MECH = {k: " · ".join(f"{v[l]} {l}" for l in PUBLIC_GRADE_ORDER if v.get(l)) for k, v in _LAB.items()}


def _mech_key(m):
    code = (m.get("code") or "").upper()
    digits = "".join(ch for ch in code if ch.isdigit())
    return (0 if code.startswith("M") else 1, int(digits) if digits else 0)


FOUND_NAME = {f["code"].upper(): f.get("name", "") for f in foundations}
MECH_NAME = {m["code"].upper(): m.get("name", "") for m in mechanisms}


def lines_to_md(lines):
    return "\n".join(lines)


def build():
    L = []
    # --- frontmatter ---
    L.append("---")
    L.append("markmap:")
    L.append("  color: " + json.dumps(COLORS))
    L.append("  maxWidth: 420")
    L.append("  initialExpandLevel: 2")
    L.append("  colorFreezeLevel: 2")
    L.append("---")
    L.append("")
    L.append("# Cor")
    L.append("")

    # --- Snapshot ---
    L.append("## Snapshot")
    L.append("- What Cor is")
    L.append("  - An evidence-graded atlas of the human motivational-emotional architecture: what the organism needs before what it prefers")
    L.append("  - Cor is currently an atlas. The specification is the operational layer it is being built toward.")
    L.append("  - Derivation: frame -> premises -> properties -> consequences -> convergences -> mechanisms")
    L.append("  - Built to ground AI alignment, clinical practice, environment design, policy")
    L.append("- Canonical counts (live from the snapshot)")
    order = [("foundations", "Foundations"), ("convergences", "Convergences"),
             ("mechanisms", "Systems"), ("researchers", "Researchers"),
             ("works", "Works / corpus"), ("extractions", "Extractions"),
             ("mechanism_evidence", "Mechanism-evidence links"),
             ("empirical_demonstrations", "Empirical demonstrations"),
             ("applications", "Applications"), ("domains", "Research domains"),
             ("bridge_theses", "Bridge theses"), ("gaps", "Open questions"),
             ("eea_parameters", "EEA baseline parameters (The Gap)")]
    for key, label in order:
        if key == "researchers":
            L.append("  - " + str(N_PEOPLE) + " " + label)
        elif key in COUNTS:
            L.append("  - " + f"{COUNTS[key]:,}" + " " + label)
    L.append("")

    # --- Foundations (by layer) ---
    L.append("## Foundations (" + str(COUNTS.get("foundations", len(foundations))) + ")")
    for layer in LAYER_ORDER:
        rows = [f for f in foundations if f.get("layer") == layer]
        if not rows:
            continue
        L.append("### " + LAYER_LABEL[layer] + " (" + str(len(rows)) + ")")
        for f in rows:
            code = f["code"].upper()
            href = "derivation.html#deriv-" + layer
            L.append("- " + link(code + " - " + f.get("name", ""), href))
            if f.get("statement"):
                L.append("  - " + brief(f["statement"]))
            if code in EV_BY_FOUND:
                L.append("  - evidence: " + f"{EV_BY_FOUND[code]:,}")
    L.append("")

    # --- Convergences: where separate fields of research agree ---
    # 15 Dec 2026 (Maarten, 18:02 and 18:28; Open Brain 7931, 7940 item 12): no forcing split, no arrow to a system
    # and no grade. The stored forces_mechanism and epistemic_grade stay in the data, unshown.
    L.append("## Convergences (" + str(COUNTS.get("convergences", len(convergences))) + ")")

    def _conv_key(c):
        d = "".join(ch for ch in (c.get("code") or "") if ch.isdigit())
        return int(d) if d else 0

    def conv_block(c):
        code = c["code"].upper()
        head = link(code + " - " + c.get("name", ""), "reference.html#ref-convergences")
        L.append("- " + head)
        lits = c.get("independent_literatures") or []
        if lits:
            L.append("  - independent literatures")
            for lit in lits:
                L.append("    - " + md_escape(lit))

    for c in sorted(convergences, key=_conv_key):
        conv_block(c)
    L.append("")

    # --- Mechanisms (by code) ---
    # 26 Nov 2026: systems are not grouped by tier and carry no single grade (both
    # fields go out of use). Listed by code; each shows how many of its findings
    # carry each public label.
    L.append("## Systems (" + str(COUNTS.get("mechanisms", len(mechanisms))) + ")")
    for m in sorted(mechanisms, key=_mech_key):
        code = m["code"].upper()
        L.append("- " + link(code + " - " + m.get("name", ""), "mechanism.html#" + code))
        meta = []
        if code in EV_BY_MECH:
            meta.append("evidence: " + f"{EV_BY_MECH[code]:,}")
        # No counts per grade word (Open Brain 7940 item 8).
        if meta:
            L.append("  - " + " - ".join(meta))
    L.append("")

    # --- The Gap (EEA baseline vs modern default) ---
    eea_params = T.get("eea_parameters", [])
    if eea_params:
        GAP_DOM_ORDER = ["social_structure", "mating_reproduction", "care_development", "touch_contact",
                         "circadian_sensory", "subsistence_timeuse", "diet_metabolic",
                         "threat_safety", "information_environment"]
        GAP_DOM_LABEL = {
            "social_structure": "Social structure", "mating_reproduction": "Mating & reproduction", "care_development": "Care & development",
            "touch_contact": "Touch & contact", "circadian_sensory": "Circadian & sensory",
            "subsistence_timeuse": "Subsistence & time-use", "diet_metabolic": "Diet & metabolic",
            "threat_safety": "Threat & safety", "information_environment": "Information environment"}
        L.append("## The Gap (" + str(len(eea_params)) + ")")
        L.append("- " + link("Each mechanism's matched environment vs the modern default", "the-gap.html"))
        L.append("  - Measured numbers held *next to* the spec, not inside it; figures illustrative, not constants")
        by_dom = {}
        for p in eea_params:
            by_dom.setdefault(p.get("domain"), []).append(p)
        dom_seq = [d for d in GAP_DOM_ORDER if d in by_dom] + \
                  [d for d in by_dom if d not in GAP_DOM_ORDER]
        for dom in dom_seq:
            rows = sorted(by_dom[dom], key=lambda x: x.get("code", ""))
            L.append("### " + GAP_DOM_LABEL.get(dom, dom) + " (" + str(len(rows)) + ")")
            for p in rows:
                code = (p.get("code") or "").upper()
                L.append("- " + link(code + " - " + p.get("name", ""), "the-gap.html#" + code))
                meta = []
                # No grade and no contested flag (Open Brain 7940 items 8 and 12).
                mc = p.get("mechanism_codes") or []
                if mc:
                    meta.append("serves " + ", ".join(chip(x) for x in mc))
                if meta:
                    L.append("  - " + " - ".join(meta))
                if p.get("gap_statement"):
                    L.append("  - " + brief(p["gap_statement"]))
        L.append("")

    # --- Applications ---
    L.append("## Applications (" + str(COUNTS.get("applications", len(applications))) + ")")
    for a in applications:
        code = a["code"].upper()
        href = "reference.html#ref-applications" if code in DISPLAYED_APPS else None
        L.append("- " + link(code + " - " + a.get("name", ""), href))
        if a.get("description"):
            L.append("  - " + brief(a["description"]))
        mechs = a.get("relevant_mechanisms") or []
        if mechs:
            L.append("  - mechanisms: " + ", ".join(chip(x) for x in mechs))
    L.append("")

    # --- Empirical demonstrations ---
    L.append("## Empirical Demonstrations (" + str(COUNTS.get("empirical_demonstrations", len(demonstrations))) + ")")
    for d in demonstrations:
        code = (d.get("code") or "").upper()
        head = code + " - " + d.get("name", "") if code else d.get("name", "")
        L.append("- " + link(head, "reference.html#ref-demonstrations"))
        if d.get("what_it_demonstrates"):
            L.append("  - " + brief(d["what_it_demonstrates"]))
        metric = d.get("primary_metric_display") or d.get("effect_size")
        if metric:
            L.append("  - metric: " + md_escape(metric))
        grounds = d.get("grounds_mechanisms") or []
        if grounds:
            L.append("  - grounds: " + ", ".join(chip(x) for x in grounds))
    L.append("")

    # --- Research domains (mechanism-aligned vs cross-cutting) ---
    L.append("## Research Domains (" + str(COUNTS.get("domains", len(domains))) + ")")
    aligned = [d for d in domains if not d.get("cross_cutting")]
    crossd = [d for d in domains if d.get("cross_cutting")]
    L.append("### Mechanism-aligned (" + str(len(aligned)) + ")")
    for d in aligned:
        head = link(d.get("name", ""), "reference.html#ref-domains")
        if d.get("primary_mechanism"):
            head += "  ->  " + chip(d["primary_mechanism"])
        L.append("- " + head)
    L.append("### Cross-cutting (" + str(len(crossd)) + ")")
    for d in crossd:
        L.append("- " + link(d.get("name", ""), "reference.html#ref-domains"))
    L.append("")

    # --- Researchers (by tier), one line per person, as on reference.html#ref-thinkers ---
    L.append("## Researchers (" + str(N_PEOPLE) + ")")
    for tlabel, rows in PEOPLE_GROUPS:
        if not rows:
            continue
        L.append("### " + tlabel + " (" + str(len(rows)) + ")")
        for name, role in rows:
            label = name
            if role:
                # role is a code list ("OF1", "P2, DA6"); gloss the first with its
                # foundation/mechanism name so the link reads in plain language.
                first = role.split(",")[0].strip().upper()
                gloss = FOUND_NAME.get(first) or MECH_NAME.get(first)
                label = name + " - " + role + ((" (" + gloss + ")") if gloss else "")
            L.append("- " + link(label, "reference.html#ref-thinkers"))
    L.append("")

    # --- Open questions ---
    if gaps:
        L.append("## Open Questions (" + str(COUNTS.get("gaps", len(gaps))) + ")")
        # Code order: gap priority orders nothing on a page (15 Dec 2026, Open Brain 7940 item 12).
        for g in sorted(gaps, key=lambda x: int("".join(ch for ch in str(x.get("code") or "") if ch.isdigit()) or 0)):
            code = (g.get("code") or "").upper()
            head = code + " - " + g.get("name", "") if code else g.get("name", "")
            L.append("- " + link(head, "reference.html#ref-gaps"))
            if g.get("what_is_missing"):
                L.append("  - " + brief(g["what_is_missing"]))
        L.append("")

    return lines_to_md(L).rstrip() + "\n"


def main():
    md = build()
    meta = {
        "generated_from_snapshot_built_at": META.get("built_at"),
        "counts": COUNTS,
        "link_target": "v2 (relative deep-links)",
    }
    payload = (
        "/* AUTO-GENERATED by scripts/build-mindmap.py from data/snapshot.json.\n"
        "   Do not hand-edit. Re-run after build-snapshot.py to resync with Cor. */\n"
        "window.COR_MINDMAP_MD = " + json.dumps(md) + ";\n"
        "window.COR_MINDMAP_META = " + json.dumps(meta) + ";\n"
    )
    with open(OUT_JS, "w") as f:
        f.write(payload)
    nodes = md.count("\n- ") + md.count("\n  - ")
    print("Wrote " + os.path.relpath(OUT_JS, ROOT) +
          " (" + str(len(md)) + " chars, ~" + str(nodes) + " nodes).")
    print("Counts: " + ", ".join(str(v) + " " + k for k, v in COUNTS.items()))


if __name__ == "__main__":
    main()
