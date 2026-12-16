#!/usr/bin/env python3
"""
Cor Portal v2 - build-time snapshot layer (READ-ONLY).

Fetches the live Cor v2 Supabase tables via the public anon REST endpoint,
validates each row, strips/quarantines editing-scaffolding artifacts at build
time (logging every one for a later human-gated source fix), parses the M14
proxy_gradient string into structured levels, and bakes a single clean
snapshot.json that the static portal reads. NEVER writes to the database.
NEVER fabricates a missing field - null stays null and renders as an honest
"not yet derived" state in the UI.

Usage:  python3 scripts/build-snapshot.py
Outputs: data/snapshot.json, data/cleanup-candidates.json
"""
import json
import re
import sys
import urllib.request
import urllib.error
from pathlib import Path
from datetime import datetime, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
from grade_labels import public_grade  # noqa: E402

API_URL = "https://usgsgroxdblteosyxary.supabase.co/rest/v1"
# Public anon key (RLS anon-SELECT only) - identical to what the live site uses.
API_KEY = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzZ3Nncm94ZGJsdGVvc3l4YXJ5Iiwicm9sZSI6ImFub24i"
    "LCJpYXQiOjE3NzUxMTkyNjksImV4cCI6MjA5MDY5NTI2OX0."
    "xuZOTQHtA8u1t8uBHwkcJevfniqf3QttioxFc1yKMMU"
)
HEADERS = {"apikey": API_KEY, "Authorization": f"Bearer {API_KEY}"}

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)

# ----------------------------------------------------------------------------
# Scaffolding-artifact detection (brief Section 6).
# These patterns flag draft annotations that leaked into stored content. The
# match is REMOVED from the rendered field and LOGGED for a later source fix.
# Conservative on purpose: only obvious scaffolding, never real content.
# ----------------------------------------------------------------------------
ARTIFACT_PATTERNS = [
    # Bracketed handoff / epistemic-grade authoring notes, e.g.
    # "[epistemic_grade full phrasing from handoff: ...]"
    (r"\[\s*epistemic_grade[^\]]*\]", "epistemic_grade-note"),
    (r"\[[^\]]*\bfrom handoff\b[^\]]*\]", "handoff-note"),
    (r"\[[^\]]*\bhandoff\b[^\]]*\]", "handoff-bracket"),
    (r"\[[^\]]*\bTODO\b[^\]]*\]", "todo-bracket"),
    (r"\[[^\]]*\bFIXME\b[^\]]*\]", "fixme-bracket"),
    (r"\[[^\]]*\bstored primary label\b[^\]]*\]", "label-note"),
    # Bare draft markers.
    (r"\bTODO\b:?", "todo-marker"),
    (r"\bFIXME\b:?", "fixme-marker"),
    (r"\bXXX\b:?", "xxx-marker"),
    # Dead agent identifiers / handoff filenames leaking into copy.
    (r"\b[A-Z][A-Z0-9_]{4,}-HANDOFF\.md\b", "handoff-filename"),
    (r"\b(corchestrator|cor-web|cor-spec|cor-app|claude-code|claude-web)\b", "agent-id"),
]
ARTIFACT_RE = [(re.compile(p, re.IGNORECASE), tag) for p, tag in ARTIFACT_PATTERNS]

cleanup_log = []
_seen_artifacts = set()


def scrub(value, table, code, field):
    """Return cleaned text; log any artifact removed. Non-str passes through."""
    if not isinstance(value, str):
        return value
    cleaned = value
    for rx, tag in ARTIFACT_RE:
        for m in rx.finditer(value):
            snippet = m.group(0)
            # Dedupe: one log entry per unique (table, code, field, string).
            key = (table, str(code), field, snippet)
            if key in _seen_artifacts:
                continue
            _seen_artifacts.add(key)
            cleanup_log.append({
                "table": table,
                "code": code,
                "field": field,
                "artifact_type": tag,
                "offending_string": snippet,
                "full_field_preview": value[:280],
            })
        cleaned = rx.sub("", cleaned)
    # Tidy whitespace left behind by removals, preserve paragraph breaks.
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    cleaned = re.sub(r"[ \t]+\n", "\n", cleaned)
    return cleaned.strip()


def scrub_row(row, table):
    code = row.get("code") or row.get("id") or "?"
    out = {}
    for k, v in row.items():
        if k == "search_tsv":
            continue
        if isinstance(v, str):
            out[k] = scrub(v, table, code, k)
        elif isinstance(v, list):
            out[k] = [scrub(x, table, code, k) if isinstance(x, str) else x for x in v]
        else:
            out[k] = v
    return out


# Hyphens-only house rule for DB-sourced prose. This mirrors normalizeDashes in
# js/data.js, but runs at BUILD time over the whole snapshot so every consumer
# inherits it - the render-time normalizer only reaches fields routed through
# CorData.clean(); raw-rendered fields, the markmap Map, and the prerender bake
# bypass it, which is how em dashes leaked onto mechanisms / the-gap / mindmap.
# Horizontal-whitespace only, so paragraph breaks (\n\n) are preserved.
_DASH_RE = re.compile(r"[ \t]*[—–―−][ \t]*")


def normalize_dashes(s):
    if not isinstance(s, str):
        return s
    s = _DASH_RE.sub(" - ", s)
    s = re.sub(r"[ \t]{2,}", " ", s)
    return s


def normalize_dashes_deep(obj):
    """Recursively normalize em/en dashes in every string in a nested object."""
    if isinstance(obj, str):
        return normalize_dashes(obj)
    if isinstance(obj, list):
        return [normalize_dashes_deep(x) for x in obj]
    if isinstance(obj, dict):
        return {k: normalize_dashes_deep(v) for k, v in obj.items()}
    return obj


def _norm_name(s):
    """Normalize a demonstration name for duplicate detection: lowercase, drop a
    leading 'the ', strip all non-alphanumerics. Tight on purpose so only
    near-identical names collide ('Roseto Effect' == 'The Roseto Effect')."""
    s = (s or "").lower().strip()
    s = re.sub(r"^the\s+", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def dedupe_demonstrations(rows):
    """Collapse empirical-demonstration rows that are the SAME study entered twice
    in the source DB (e.g. 'Roseto Effect' / ED4 and 'The Roseto Effect' / ED10:
    same source_work_id, same mechanisms, same effect). We keep the richest row
    (longest narrative) and drop the rest FROM THE RENDER ONLY, logging each drop
    to cleanup-candidates.json for the human-gated source fix. The DB is never
    touched (read-only constraint, and no demonstration-edit endpoint exists).
    Match is exact-on-normalized-name so distinct demonstrations are never merged,
    and every drop is auditable - no silent collapse."""
    groups, order = {}, []
    for r in rows:
        key = _norm_name(r.get("name"))
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(r)
    kept = []
    for key in order:
        group = groups[key]
        if len(group) == 1:
            kept.append(group[0])
            continue
        # Keep the longest narrative; tie-break stably on code so rebakes match.
        group = sorted(
            group,
            key=lambda r: (len(r.get("narrative") or ""), str(r.get("code") or "")),
            reverse=True,
        )
        keep = group[0]
        kept.append(keep)
        for drop in group[1:]:
            cleanup_log.append({
                "table": "empirical_demonstrations",
                "code": drop.get("code") or drop.get("id"),
                "field": "name",
                "artifact_type": "duplicate_row",
                "offending_string": drop.get("name"),
                "full_field_preview": (
                    f'Duplicate of {keep.get("code")} "{keep.get("name")}" - same study '
                    f'(source_work_id={drop.get("source_work_id")}, mechanisms='
                    f'{drop.get("grounds_mechanisms")}). Dropped from the render; '
                    f'{keep.get("code")} kept. The source DB still holds both rows - '
                    f'delete this one ({drop.get("code")}, id={drop.get("id")}) at the source.'
                ),
            })
    return kept


def fetch(table, params="select=*"):
    # Paginated (2026-11-16): PostgREST caps a response at 1000 rows, and
    # v2_mechanism_evidence passed that, so earlier bakes silently held only the
    # first 1000 links and undercounted evidence per mechanism.
    url = f"{API_URL}/v2_{table}?{params}"
    try:
        data, count, off, page = [], None, 0, 1000
        while True:
            req = urllib.request.Request(url, headers={**HEADERS, "Prefer": "count=exact",
                                                       "Range-Unit": "items", "Range": f"{off}-{off + page - 1}"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                cr = resp.headers.get("Content-Range")
                if cr and "/" in cr:
                    c = cr.split("/")[-1]
                    count = int(c) if c.isdigit() else count
                rows = json.loads(resp.read().decode("utf-8"))
            data += rows
            if len(rows) < page or (count is not None and len(data) >= count):
                return data, count
            off += page
    except urllib.error.HTTPError as e:
        print(f"  ! HTTP {e.code} on {table}: {e.read().decode('utf-8')[:200]}", file=sys.stderr)
        return [], None
    except Exception as e:  # noqa: BLE001 - build-time, fail loud
        print(f"  ! error on {table}: {e}", file=sys.stderr)
        return [], None


# ----------------------------------------------------------------------------
# Parse a proxy_gradient prose string into structured levels.
#
# The stored string is authoritative; we ONLY extract structure already present
# in it and NEVER invent levels. The take-2 gradients are richer than M14's
# minimal "label (STATE) -> ..." shape, so the parser handles:
#   * a leading framing preamble: "N levels (axis...):" / "TWO scales (...):" /
#     "3-rung ... gradient (FULL->PARTIAL->MIXED):"  (stripped before stops)
#   * stop state tokens carrying a tag suffix: "(FULL; EVIDENCED)" -> FULL + tag
#   * arrows (->) that appear INSIDE a level's prose, not as level delimiters
#     (we key off recognised STATE parens, NEVER a bare arrow split)
#   * trailing commentary ("Most contestable: ...", "Off-gradient: ...") which
#     must NOT become a stop (kept separately as a caption)
#   * Kind B states (ATTENUATED / DEFEATED) and M9 Axis-A states
#     (REDUCED / THIN / EMPTY SHELF)
#   * M9: TWO separate axes -> {"axes": [...]} (never collapsed to one ladder)
#   * M12: a DEMOTED, non-ordinal extension -> {"demoted": "..."} (not a rung)
# ----------------------------------------------------------------------------
STATE_ORDER = ["FULL", "ATTENUATED", "PARTIAL", "MIXED", "REDUCED", "THIN",
               "MINIMAL", "ZERO", "DEFEATED", "EMPTY SHELF"]
# Longest / multi-word first so the alternation matches correctly.
_STATE_ALT = "|".join(re.escape(s) for s in
                      ["EMPTY SHELF", "ATTENUATED", "DEFEATED", "REDUCED",
                       "MINIMAL", "PARTIAL", "MIXED", "FULL", "THIN", "ZERO"])
# A "stop" is a parenthetical that STARTS with a recognised state word.
_STOP_RE = re.compile(r"\(\s*(" + _STATE_ALT + r")\b([^)]*)\)", re.IGNORECASE)
_KNOWN_TAGS = [
    ("ARCHITECTURE-DERIVED", re.compile(r"architecture[-\s]?derived", re.I)),
    # "EVIDENCED" is out (25 Nov 2026, Cor fix round 3, labels are not findings): no rung gets that tag, and
    # _norm_tag returns no tag and no note for a rung marked with it.
    ("CONTESTABLE",          re.compile(r"contestable", re.I)),
    ("SPECULATIVE",          re.compile(r"speculative", re.I)),
]


def _strip_preamble(text):
    """Return (body, preamble): split at the first top-level (outside-parens)
    ': ' separating the framing preamble from the level list."""
    depth = 0
    for i, ch in enumerate(text):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0 and (i + 1 >= len(text) or text[i + 1] in " \t"):
            return text[i + 1:].strip(), text[:i].strip()
    return text.strip(), ""


def _norm_tag(suffix):
    """From a state-paren suffix ('; EVIDENCED', '; deprivation floor...') return
    (canonical_tag_or_None, note_text)."""
    note = suffix.strip().lstrip(";-").strip()
    if re.search(r"^evidenced\b|\bEVIDENCED\b", note, flags=re.I if note[:9].lower() == "evidenced" else 0):
        return None, ""  # the EVIDENCED mark and the gloss that rode with it are not shown (25 Nov 2026)
    if not note:
        return None, ""
    for canon, rx in _KNOWN_TAGS:
        if rx.search(note):
            return canon, note
    return None, note


def _clean_label(text):
    text = re.sub(r"^[\s→\->–—:;,.]+", "", text)
    return text.strip().rstrip(".").strip()


_ARROW_RE = re.compile(r"→|->|➔")


def _extract_stops(body):
    """Return (stops, trailing) by keying off recognised state parens, never a
    bare arrow split (arrows inside a level's prose are preserved in the label).

    Stops are arrow-chained: each stop after the first must be separated from the
    previous one by an arrow. A recognised state-paren that is NOT arrow-chained
    is trailing commentary (e.g. "Most contestable: ...(MIXED)... (MINIMAL)...")
    and ends extraction, so it never becomes a spurious stop."""
    stops, last, idx = [], 0, 0
    for m in _STOP_RE.finditer(body):
        if idx > 0 and not _ARROW_RE.search(body[last:m.start()]):
            break  # not chained -> commentary; leave it (and the rest) as trailing
        tag, note = _norm_tag(m.group(2))
        stops.append({
            "index": idx,
            "label": _clean_label(body[last:m.start()]),
            "state": m.group(1).upper(),
            "tag": tag,
            "note": note,
        })
        idx += 1
        last = m.end()
    trailing = body[last:].strip().lstrip(".").strip()
    return stops, trailing


def _split_demoted(trailing):
    """Separate a DEMOTED / non-ordinal extension (M12) from ordinary trailing."""
    if re.search(r"▼|\bDEMOTED\b|non-?ordinal", trailing, re.I):
        return "", trailing
    return trailing, ""


def parse_gradient(raw):
    if not isinstance(raw, str) or not raw.strip():
        return None

    # M9-style TWO-axis gradient: parse each axis separately, never merge.
    if re.search(r"\bAxis A\b", raw) and re.search(r"\bAxis B\b", raw):
        ia, ib = raw.find("Axis A"), raw.find("Axis B")
        intro = raw[:ia].strip().rstrip(".").strip()
        axes = []
        for region in (raw[ia:ib], raw[ib:]):
            body, label = _strip_preamble(region.strip())
            stops, _ = _extract_stops(body)
            if stops:
                axes.append({"label": label, "levels": stops})
        if axes:
            return {"raw": raw, "preamble": intro, "axes": axes, "levels": [],
                    "trailing": "", "demoted": "", "state_order": STATE_ORDER}

    # Standard single-ladder gradient.
    body, preamble = _strip_preamble(raw)
    stops, trailing = _extract_stops(body)
    if not stops:
        return None
    trailing, demoted = _split_demoted(trailing)
    return {"raw": raw, "preamble": preamble, "levels": stops,
            "trailing": trailing, "demoted": demoted, "axes": [],
            "state_order": STATE_ORDER}


# ----------------------------------------------------------------------------
# Public references (2026-11-16, dispatch "Cor public references").
# Decode pages cite every source as a full reference linking to
# corpus.html#w=<work id> (and #e=<extraction id> for one finding). So:
#   * every work in BOTH tiers carries journal / volume / issue / pages / DOI /
#     PMID / ISBN / tier. v2_works has no journal column: those fields come from
#     data/work-citations.json, filled by scripts/fetch-work-citations.py
#     (Crossref by DOI, PubMed by PMID, background summary as fallback).
#   * every extraction in BOTH tiers carries id / work_id / grade / tier.
#   * background rows live under snapshot["background"], never in "tables" or
#     "counts", so every public count stays core-only.
#   * corpus.html reads js/corpus-data.js (all works, both tiers) and lazily
#     data/corpus-findings.json (finding text per work, both tiers).
# ----------------------------------------------------------------------------
CITE_FIELDS = ("journal", "container", "volume", "issue", "pages")


def _load_citations():
    p = DATA / "work-citations.json"
    if not p.exists():
        print("  ! data/work-citations.json missing - run scripts/fetch-work-citations.py", file=sys.stderr)
        return {}
    return json.loads(p.read_text(encoding="utf-8"))


def _ref_work(w, cites):
    c = cites.get(str(w.get("id"))) or {}
    out = {
        "id": w.get("id"), "tier": w.get("tier") or "core",
        "title": w.get("title"), "authors": w.get("authors"), "year": w.get("year"),
        "work_type": w.get("work_type"),
    }
    for f in CITE_FIELDS:
        out[f] = w.get(f) or c.get(f)
    out["doi"] = w.get("doi")
    out["pmid"] = w.get("pmid")
    out["isbn"] = w.get("isbn")
    out["in_physical_collection"] = bool(w.get("in_physical_collection"))
    # v2_works.url (added 30 Nov 2026): a work's permanent web address where it has no DOI, PMID or ISBN. "url" in the
    # snapshot stays the internal corpus link; the web address travels as "web_url".
    out["web_url"] = w.get("web_url") or (w.get("url") if not str(w.get("url") or "").startswith("corpus.html") else None)
    out["url"] = f"corpus.html#w={w.get('id')}"
    return out


def _ref_extraction(e):
    return {
        "id": e.get("id"), "work_id": e.get("work_id"),
        "grade": public_grade(e.get("evidence_quality")),
        "evidence_quality": e.get("evidence_quality"),
        "tier": e.get("tier") or "core",
        "url": f"corpus.html#e={e.get('id')}",
    }


def build_references(snapshot):
    cites = _load_citations()
    # Core rows already in tables: enrich in place (keys added, none removed).
    for w in snapshot["tables"]["works"]:
        r = _ref_work(w, cites)
        for k in ("journal", "container", "volume", "issue", "pages", "web_url", "url"):
            w[k] = r[k]
        w["tier"] = r["tier"]
    for e in snapshot["tables"]["extractions"]:
        e["grade"] = public_grade(e.get("evidence_quality"))
        e["tier"] = e.get("tier") or "core"
        e["url"] = f"corpus.html#e={e.get('id')}"

    bw, bw_count = fetch("works", "select=id,title,authors,year,work_type,doi,pmid,isbn,"
                                  "in_physical_collection,tier&tier=eq.background&order=id")
    be, be_count = fetch("extractions", "select=id,work_id,evidence_quality,tier&tier=eq.background&order=id")
    if bw_count is None or be_count is None or len(bw) != bw_count or len(be) != be_count:
        raise SystemExit("  ! background fetch incomplete - refusing to bake partial references")
    snapshot["background"] = {
        "note": ("Background tier: graded evidence used as backdrop on decode pages. Not part of "
                 "the atlas: never counted in 'counts', never linked to convergences. Same field "
                 "shape as tables.works / tables.extractions. Public grade labels in 'grade'."),
        "works": [_ref_work(scrub_row(w, "works"), cites) for w in bw],
        "extractions": [_ref_extraction(e) for e in be],
    }
    missing = [w["id"] for w in snapshot["tables"]["works"] + snapshot["background"]["works"]
               if str(w["id"]) not in cites]
    if missing:
        print(f"  ! {len(missing)} work(s) not in work-citations.json (run fetch-work-citations.py): {missing[:20]}",
              file=sys.stderr)
    print(f"  - references: {len(snapshot['tables']['works'])} core + {len(bw)} background works, "
          f"{len(snapshot['tables']['extractions'])} core + {len(be)} background extractions")
    return cites


REF_ONLY_KEYS = {
    "works": ("journal", "container", "volume", "issue", "pages", "web_url", "url", "doi", "pmid", "isbn",
              "in_physical_collection", "tier"),
    "extractions": ("grade", "url", "tier"),
}


# ----------------------------------------------------------------------------
# What went against Cor and what Cor did about it (22 Nov 2026, Maarten: "I'm happy to say where we changed our
# sentences because studies went against them. Only fair. And we can print summaries of the reasons to set aside").
# Three lists, every number counted here at bake time:
#   changed      sentences of Cor's own text changed because a study went against them. The old and new sentence
#                are read from _audit/fix_log.jsonl; which writes count is listed in
#                cor-needs/criticism/changed-sentences.json (one entry per write, with the study findings).
#   knocked_down findings whose caveats carry a dated "Did not hold" note (a stronger test went the other way);
#                weaker = "Weaker in a larger test".
#   set_aside    the records taken off the counted challenge list, grouped by reason (rules below).
# ----------------------------------------------------------------------------
# COR_WORKSPACE names the demismatch-workspace checkout to read the write log and triage files from, when the
# site clone does not sit inside an up-to-date one (step 5 preview, 15 Dec 2026).
import os as _os
WORKSPACE = Path(_os.environ["COR_WORKSPACE"]) if _os.environ.get("COR_WORKSPACE") else next(
    (p for p in (ROOT.parent, ROOT.parent.parent) if (p / "_audit" / "fix_log.jsonl").exists()),
    ROOT.parent,
)
CRIT_INPUTS = ROOT / "scripts" / "criticism-inputs.json"
CRIT_GROUPS = [
    # key, label, summary, pattern. Order matters: the first match wins.
    ("measured", "The study measured something else",
     "Set beside the sentence of Cor it was filed against, the study measured a different thing: another outcome, "
     "another exposure, another kind of society, or two modern groups that differ in nothing Cor names as a mismatch, "
     "which count neither for nor against Cor.",
     r"measured something else|the sentence of Cor it was filed against is about|rather than how a person feels"),
    ("weak", "Too weak to count against Cor",
     "It does not meet the standard a study has to meet to count for Cor. It is an argument, a letter, a commentary or a "
     "model with no data of its own, or it is smaller and weaker than the evidence behind the sentence, or a larger "
     "test of the same question outweighs it.",
     r"no data|reply letter|A letter is|an essay|commentary|model argument|computational theory|smaller than|"
     r"does not outweigh|far weaker|outweigh|count one trial twice|superseded|weak test|underpowered|Twelve people|"
     r"small series|A larger later study|argument with no new|An independent laboratory repeated|reviewer's statement|"
     r"interpretation written before|authors' reading|narrative review|opinion review|is an argument|"
     r"abstract gives no sizes|unadjusted link|One society where|result is unpublished"),
    ("nochange", "The change was no test of undoing a mismatch",
     "Cor reads a change by what it supplies. Here the change supplied none of what Cor's baseline names, or what it "
     "supplied was not measured, so the study is no test of undoing a mismatch. A trial that took a drug away and put "
     "nothing in its place does not test Cor's medication line. Where no defect is the cause, the drug gets replaced "
     "by the real thing, such as people who need you and give back. The real thing is hard to build under the "
     "influence, so the drug comes down while the real thing comes in. Tapering is not a rule for every medication: "
     "where stopping suddenly is biologically dangerous, as with certain drugs and with alcohol, never stop suddenly, "
     "and do it with a doctor. Where a defect is the cause, the drug may be treating a disease.",
     r"nothing against undoing a mismatch|put nothing in its place|with nothing in its place|was not studied"),
    ("noclaim", "Cor makes no claim the study bears on",
     "No sentence of Cor says what the study went against.",
     r"makes no claim this study bears on|No sentence of Cor|Cor holds no sentence|nothing in Cor to go against|"
     r"goes against no sentence|claims no inborn|does not use the claim|page caption|does not rest on it|"
     r"no sentence of Cor rests|which no sentence of Cor|none in Cor text|page line, not Cor"),
    ("holds", "Cor already says what the study found",
     "Cor's own text, or a finding already in the atlas, states what the study found, so the study goes against "
     "nothing in Cor.",
     r"holds what this study found|Cor holds this itself|states this finding itself|numbers themselves|"
     r"states this negative result itself|which Cor states itself|already record|already says|already counts|"
     r"already cites|already list"),
    ("supports", "The study backs Cor",
     "The study supports the sentence of Cor it was filed against.",
     r"supports the reading|Refiled as support|what Cor(?:'s reading)? predicts|fits Cor's principle|supports Cor's (?:reading|sentence)|"
     r"fits Cor's (?:reading|sentence)|fits DA|agrees with M|fits Cor's line|goes the same way"),
    ("measured2", None, None,
     r"It measured|does not test|two points inside modern life|one mismatch against another|is a form|"
     r"does not measure|does not go against the reading|describes one settled village|disputes the method|"
     r"is about adults|tests whether|did not measure|not the mobile-forager baseline|nothing measured what|"
     r"plant drugs at plant strength"),
]


CRIT_MOVES = {
    # citation: (group, reason or None to keep the reason)
    "Cohen et al. 2008": ("measured", None),
    "Pole 2007": ("measured", None),
    "Orben and Przybylski 2019": ("measured", None), "Ivie et al. 2020": ("measured", None),
    "Fassi et al. 2024": ("measured", None), "Lemahieu et al. 2025": ("measured", None),
    "Valkenburg et al. 2022": ("measured", None),
    "Costello et al. 2003": ("supports", None),
    "Fiedorowicz et al. 2026": ("holds", None),
    "Goodwin 1995": ("weak", "A reply letter with no data of its own, so it counts neither for nor against Cor. It stays in the atlas."),
    "Wood et al. 2021": ("holds", "Cor's own text cites it: EEA-DIET-03 and M10 give its 12.9 and 7.6 km a day for Hadza men and women. It stays in the atlas."),
}
CRIT_REWORD = [
    ("Cor's own text holds what this study found (page line, not Cor).",
     "It was filed against a page line; no sentence of Cor says what it went against."),
    ("It was filed against a page caption, not a sentence of Cor;", "It was filed against a page caption; no sentence of Cor says it;"),
    ("A lottery prize supplied none of what Cor's baseline names, so little change in mood years later is nothing against undoing a mismatch (DC3).",
     "What the prize supplied beyond money was not measured; life satisfaction rose a little and mood and mental health did not move, which is nothing against undoing a mismatch (DC3)."),
    ("The programmes gave contact or support through helpers. A small effect from them is nothing against undoing a mismatch (DC3), which names people who know and need you. It stays in the atlas. The programmes gave contact or support through helpers; the review describes none that built a circle of people who need the person.",
     "The programmes gave contact or support through helpers; the review describes none that built a circle of people who need the person. A small effect from them is nothing against undoing a mismatch (DC3), which names people who know and need you. It stays in the atlas."),
]
CRIT_REWORD += [
    # Function, never form (CLAUDE.md, 21 and 22 Nov 2026): a flat or a job is read by what it supplied.
    ("A flat of one's own is named in ruling 1 as no move toward Cor's baseline rows. DC3 lists this record as open; under ruling 1 it tests nothing there.",
     "Whether the flat brought what Cor's baseline rows name (people who know and need the person, a role, giving and getting back) was not measured, so the study does not test this sentence."),
    ("A paid data-entry job in a treatment workplace is a job among strangers, not a move toward Cor's baseline rows. Note for the main session: DC3 lists this record as an open point; under ruling 1 it tests nothing in DC3, so that open line may need rewording.",
     "Whether the paid job brought a role or people who need the person was not measured, so the study does not test this sentence."),
]
# Triage shorthand that means nothing to a reader of the page.
CRIT_CLEAN = [
    (r",? so for Cor this is \([a-d]\)", ""),
    (r"\s*\((?:compare )?ruling \d+\)", ""),
    (r"\(([^()]*?), ruling \d+\)", r"(\1)"),
    (r"\b[Uu]nder ruling \d+,? ", ""),
    (r"Filed against page line, not Cor\. The sentence of Cor:", "Filed against a page line. The nearest sentence of Cor:"),
    # Process notes (outside read 2, 22 Nov 2026): a refiling date, the team's rule names, priority grades.
    (r"Refiled on \d+ Nov 2026(?: \(one standard\))?[.:]?\s*", ""),
    (r"\s*\(one standard\)", ""),
    (r"\s*Filed against no part\.", ""),
    (r" and moved out of the core set", ""),
    (r"\s*Kept medium because ", " "),
    (r"\s*Page note[^.]*\.(?:[^.]*?drawing[^.]*\.)?", ""),
    # Working notes from whyyoufeelsobad.com drafts, in plain words (wording agreed by two readers, outside read 2).
    (r"\(page \d+ report, (?:runner-up, )?not on the live page\)", "(a draft for the animal page of whyyoufeelsobad.com that never went live)"),
    (r"\(raised and set aside in the page \d+ report\)", "(raised for the animal page of whyyoufeelsobad.com and set aside)"),
    (r"\(page \d+ report\)", "(a draft for the animal page of whyyoufeelsobad.com)"),
    (r"the content-plan film line", "the line planned for a film"),
    (r"which hub call \d+ already took off the page", "which has since been taken off the page"),
    (r"\(voice B and the page head\)", "(in a caption and the heading of the animal page of whyyoufeelsobad.com)"),
    (r"which the page work already dropped as not holding", "which was dropped from the page as not holding"),
    (r"\b([Tt])he hen page\b", r"\1he hen drawing on whyyoufeelsobad.com"),
    (r"\bthe live page\b", "the live animal page of whyyoufeelsobad.com"),
]
# A reason about stopping or lowering a drug carries the whole medication line (CLAUDE.md, Hold-the-Line).
MED_TOPIC = re.compile(r"discontinu|taper|come[s]? off|coming off|stopp\w* (?:the |a |taking )?(?:drug|pill|medic|lithium)|"
                       r"took the drug away|drug is taken away|drug away|withdrawal|lower(?:ed|ing)? the dose|"
                       r"after stopping|rapid-against-gradual|rebound", re.I)
# Where a clear physical defect is the cause the drug may be treating a disease; no taper line there.
DEFECT_TOPIC = re.compile(r"encephalitis|thyroid|clear (?:physical )?defect|autoimmune|antibod|tumou?r|monogenic|lesion", re.I)


def _node_texts(snapshot):
    out = {}
    for tname in ("foundations", "convergences", "mechanisms", "eea_parameters", "gaps", "applications",
                  "empirical_demonstrations", "bridge_theses"):
        for r in snapshot["tables"].get(tname) or []:
            if r.get("code"):
                out[r["code"]] = " ".join(v for v in r.values() if isinstance(v, str))
    return out


def _refresh_quotes(reason, nodes, log):
    """Quote each 'sentence of Cor' as Cor's text stands today; drop a quoted piece Cor no longer holds."""
    import difflib
    def fix(m):
        lead, against, q = m.group(1), m.group(2), m.group(3)
        codes = re.findall(r"\b[A-Z]{1,4}\d*(?:-[A-Z]+-\d+)?\b", against)
        text = " ".join(nodes.get(c, "") for c in codes)
        if not text.strip(): return m.group(0)
        norm = lambda t: re.sub(r"\s+", " ", t).strip()
        T, sents, kept = norm(text), _sentences(norm(text)), []
        for piece in _sentences(norm(q)) or [norm(q)]:
            if piece.rstrip(".") in T: kept.append(piece); continue
            best = max(sents, key=lambda c: difflib.SequenceMatcher(None, piece, c).ratio(), default="")
            if best and difflib.SequenceMatcher(None, piece, best).ratio() >= 0.6:
                if best not in kept: kept.append(best)
            else: log.append((against, piece[:80]))
        if not kept: return f"{lead}{against}. "
        return f'{lead}{against}. The sentence of Cor: ' + " and ".join(f'"{k}"' for k in kept) + " "
    return re.sub(r'(Filed against )([^."]{1,80}?)\. The (?:nearest )?sentence of Cor: "([^"]+)"\s*', fix, reason)
MED_WHOLE = ("Where no defect is the cause, the drug gets replaced by the real thing, such as people who need you and give "
             "back. The real thing is hard to build under the influence, so the drug comes down while the real thing comes "
             "in. Tapering is not a rule for every medication: where stopping suddenly is biologically dangerous, as with "
             "certain drugs and with alcohol, never stop suddenly, and do it with a doctor. Where a defect is the cause, the "
             "drug may be treating a disease.")


def _surname(chunk):
    chunk = re.sub(r"\([^)]*\)", "", chunk).strip()
    if "," in chunk: return chunk.split(",")[0].strip()
    words = chunk.split()
    if not words: return ""
    if len(words) > 1 and re.fullmatch(r"(?:[A-Z]{1,3}|(?:[A-Z]\.\s?)+)", words[-1]):
        return " ".join(w for w in words[:-1] if not re.fullmatch(r"(?:[A-Z]{1,3}|(?:[A-Z]\.\s?)+)", w))
    return words[-1]


def _short_cite(w):
    a = re.sub(r"\s+", " ", (w.get("authors") or "").strip())
    if ";" in a:
        parts = [p.strip() for p in a.split(";") if p.strip()]
    else:
        parts = [p.strip() for p in a.split(",") if p.strip()]
        if any(len(p.split()) == 1 for p in parts) and len(parts) % 2 == 0:
            parts = [parts[i] + ", " + parts[i + 1] for i in range(0, len(parts), 2)]
    names = [_surname(p) for p in parts if _surname(p)] or ["Anon"]
    if names[-1] in ("al.", "al"): names = names[:1] + ["x", "y"]
    who = names[0] if len(names) == 1 else (f"{names[0]} and {names[1]}" if len(names) == 2 else f"{names[0]} et al.")
    return f"{who} {w.get('year') or ''}".strip()


def _full_cite(w):
    bits = [f"{(w.get('authors') or '').strip()} ({w.get('year') or 'n.d.'})", (w.get("title") or "").strip().rstrip(".")]
    src = (w.get("journal") or w.get("container") or "").strip()
    src = re.sub(r"\s*:\s*a journal of .*$", "", src, flags=re.I)  # PubMed long journal titles
    if src and src == src.lower() or re.fullmatch(r"[A-Z][a-z]+(?: (?:on|of|and|in|for|the|[a-z]+))+", src or ""):
        src = " ".join(x if x in ("on", "of", "and", "in", "for", "the") and i else x[:1].upper() + x[1:]
                       for i, x in enumerate(src.split()))
    if src: bits.append(src)
    out = ""
    for b in (b for b in bits if b):
        out += (" " if out.endswith(("?", "!")) else (". " if out else "")) + b
    return out if out.endswith(("?", "!", ".")) else out + "."


def _sentences(t):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-Z(])", t or "") if s.strip()]


def build_criticism(snapshot, cites):
    import difflib
    works, _ = fetch("works", "select=id,title,authors,year,work_type,doi,pmid,isbn,journal,volume,issue,pages,in_physical_collection,tier&order=id")
    exts, _ = fetch("extractions", "select=id,work_id,content,caveats,evidence_quality,tier,knockdown_status,knockdown_note&order=id")
    if not works or not exts:
        raise SystemExit("  ! criticism fetch failed - refusing to bake without it")
    W = {w["id"]: _ref_work(w, cites) for w in works}
    E = {e["id"]: e for e in exts}

    def study(eid):
        e = E.get(eid)
        if not e: return None
        w = W.get(e["work_id"]) or {}
        return {"finding": eid, "url": f"corpus.html#e={eid}", "work_url": w.get("url"),
                "short": _short_cite(w), "cite": _full_cite(w), "grade": public_grade(e.get("evidence_quality"))}

    def link_ext(text):
        # Cor's stored text points at findings as "ext 1234". On this page each becomes the study's short name,
        # linked to its finding; the full reference is listed with the entry.
        ids = []
        def rep(m):
            out, before = [], m.string[max(0, m.start() - 120):m.start()]
            for i in re.findall(r"\d+", m.group(0)):
                s = study(int(i))
                if not s: continue
                ids.append(int(i))
                name, year = s["short"].split()[0], s["short"].split()[-1]
                if name in before and year in before: continue  # the text already names this study
                if s["short"] not in out: out.append(s["short"])
            return ", ".join(out) if out else "\x00"
        t = re.sub(r"\b(?:ext|finding|Cor finding)s? \d+(?:(?:, | and )(?:ext )?\d+)*", rep, text or "")
        t = re.sub(r"[;,]\s*\x00|\x00\s*[;,]\s*|\s*\(\x00\)|\x00", "", t)
        return t, ids

    # 1. Changed sentences.
    # The inputs come from the workspace. The daily refresh on GitHub has no workspace, so a build that has one saves
    # the fields used here in scripts/criticism-inputs.json, and a build without one reads that file (17 Dec 2026).
    changed, saved = [], {"changed": [], "triage": [], "fixes": {}}
    spec_p = WORKSPACE / "cor-needs" / "criticism" / "changed-sentences.json"
    log_p = WORKSPACE / "_audit" / "fix_log.jsonl"
    has_ws = spec_p.exists() and log_p.exists()
    if not has_ws:
        if not CRIT_INPUTS.exists():
            raise SystemExit("  ! no workspace and no scripts/criticism-inputs.json: the criticism lists cannot be built")
        saved = json.loads(CRIT_INPUTS.read_text(encoding="utf-8"))
        print(f"  - criticism: no workspace, inputs read from {CRIT_INPUTS.name}")
    # The write log was rotated on 1 Dec 2026 (OB 6144): older writes are in _audit/fix_log-archive/<date>.jsonl,
    # newer ones in fix_log.jsonl. Read both.
    log_files = (sorted((WORKSPACE / "_audit" / "fix_log-archive").glob("*.jsonl")) + [log_p]) if has_ws else []
    if spec_p.exists() or saved["changed"]:
        spec = json.loads(spec_p.read_text(encoding="utf-8"))["entries"] if has_ws else saved["changed"]
        log = [json.loads(l) for f in log_files for l in f.read_text(encoding="utf-8").splitlines() if l.strip()]
        for s in spec:
            hit = None if has_ws else (s["logged_old"], s["logged_new"])
            r = {"table": s.get("table")}
            for r in log:
                if r.get("op") != "patch" or r.get("ts") != s["ts"] or not r.get("before"): continue
                b = r["before"][0]
                if b.get("code") != s["code"] or s["field"] not in r.get("fields", {}): continue
                A, B = _sentences(b.get(s["field"])), _sentences(r["fields"][s["field"]])
                for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, A, B).get_opcodes():
                    old = " ".join(A[i1:i2])
                    if op in ("replace", "delete") and old.startswith(s["old_starts"]):
                        hit = (old, " ".join(B[j1:j2])); break
                if hit: break
            if not hit:
                print(f"  ! changed sentence not found in fix log: {s['code']} {s['field']} {s['ts']}", file=sys.stderr)
                continue
            if has_ws:
                saved["changed"].append({**{k: s[k] for k in ("code", "field", "ts", "studies", "now_text", "now_extra") if k in s},
                                         "table": r["table"], "logged_old": hit[0], "logged_new": hit[1]})
            # "Now" is the field as it stands today (outside read 2, 22 Nov 2026): later corrections must reach
            # the page. Each logged new sentence is matched to its closest current sentence.
            now_txt = hit[1]
            cur_rows, _ = fetch(r["table"][3:] if r["table"].startswith("v2_") else r["table"],
                                f"select={s['field']}&code=eq.{s['code']}")
            if cur_rows:
                C = _sentences(cur_rows[0].get(s["field"]))
                picked = set()
                words = lambda t: set(re.findall(r"[a-z0-9]+", t.lower()))
                for b in _sentences(hit[1]):
                    best = max(C, key=lambda c: difflib.SequenceMatcher(None, b, c).ratio(), default=None)
                    if best and difflib.SequenceMatcher(None, b, best).ratio() >= 0.5: picked.add(best)
                    for c in C:  # a logged sentence later split in two shows both halves
                        wc = words(c)
                        if len(wc) >= 6 and len(wc & words(b)) / len(wc) >= 0.7: picked.add(c)
                if picked: now_txt = " ".join(c for c in C if c in picked)
                else: print(f"  ! changed sentence: no current match for {s['code']} {s['field']}", file=sys.stderr)
            # 16 Dec 2026 (after step 5C): where Cor was rewritten since, the spec names today's sentences. They have to
            # stand in the field word for word, so the page never prints a sentence Cor no longer holds.
            if s.get("now_text"):
                cur_txt = (cur_rows[0].get(s["field"]) or "") if cur_rows else ""
                gone = [x for x in s["now_text"] if x not in cur_txt]
                if gone: raise SystemExit(f"  ! changed sentence {s['code']} {s['field']}: now_text is not in Cor: {gone[0][:90]}")
                now_txt = " ".join(s["now_text"])
            if s.get("now_extra"): now_txt += " " + " ".join(s["now_extra"])
            old, _ = link_ext(hit[0]); new, _ = link_ext(now_txt)
            d = datetime.fromisoformat(s["ts"].replace("Z", "+00:00"))
            changed.append({"code": s["code"], "date": f"{d.day} {d.strftime('%b')} {d.year}", "ts": s["ts"],
                            "old": old, "new": new, "studies": list({x["cite"]: x for x in (study(i) for i in s["studies"]) if x}.values())})
        changed.sort(key=lambda c: c["ts"])

    # 2. Findings a stronger test knocked down, and findings a larger test found weaker.
    knocked, weaker = [], []
    for e in exts:
        if (e.get("tier") or "core") != "core": continue
        kn_status = (e.get("knockdown_status") or "").strip().lower()
        kn_note = (e.get("knockdown_note") or "").strip()
        m = re.search(r"(Did not hold|Weaker in a larger test)(?: \((\d+ \w+ \d{4}[^)]*)\))?:\s*(.*?)(?= Grade, rubric| Refiled on|$)",
                      e.get("caveats") or "", re.S)
        if not m and kn_status not in ("knocked_down", "weaker"):
            continue
        if m:
            kind = "knocked_down" if m.group(1) == "Did not hold" else "weaker"
            date_str = m.group(2)
            raw_note = kn_note or m.group(3).strip()
        else:
            kind = kn_status
            date_str = None
            raw_note = kn_note
        note, tests = link_ext(raw_note)
        w = W.get(e["work_id"]) or {}
        row = {"finding": e["id"], "url": f"corpus.html#e={e['id']}", "cite": _full_cite(w), "short": _short_cite(w),
               "content": link_ext(e.get("content"))[0], "date": date_str, "note": note,
               "tests": [x for x in (study(i) for i in dict.fromkeys(tests)) if x and x["grade"] != public_grade("theoretical")]}
        (knocked if kind == "knocked_down" else weaker).append(row)

    # 3. Set-aside records grouped by reason. Since the outside read of 22 Nov 2026 each record that carried the one
    # stock line ("Set aside on 21 Nov 2026. ...") shows the triage's own reason with the sentence of Cor it was
    # filed against quoted (Claims rule 9; cor-needs/objections/triage/triage_all.json), and an argument with no data
    # (graded theoretical) counts neither for nor against Cor (Claims rule 10).
    aside = [dict(r) for r in (snapshot["tables"].get("challenges_set_aside") or [])]
    wraw = {w["id"]: w for w in works}
    by_title = {}
    for e in exts:
        t = ((wraw.get(e["work_id"]) or {}).get("title") or "").strip().lower()
        by_title.setdefault(t, []).append(e)
    tri_p = WORKSPACE / "cor-needs" / "objections" / "triage" / "triage_all.json"
    tri = {}
    for x in (json.loads(tri_p.read_text(encoding="utf-8")) if has_ws else saved["triage"]):
        e = E.get(x["id"])
        if e: tri.setdefault(((wraw.get(e["work_id"]) or {}).get("title") or "").strip().lower(), []).append(x)
    groups = {g[0]: {"key": g[0], "label": g[1], "summary": g[2], "rows": []} for g in CRIT_GROUPS if g[1]}
    other = []
    NODES, qlog = _node_texts(snapshot), []
    fx_p = WORKSPACE / "cor-needs" / "criticism" / "set-aside-fixes.json"
    FIXES = json.loads(fx_p.read_text(encoding="utf-8")) if has_ws else saved["fixes"]
    if has_ws:
        saved["fixes"] = {k: [{q: f[q] for q in ("citation", "group", "old", "new", "records", "from", "to") if q in f} for f in FIXES.get(k, [])]
                          for k in ("edits", "titles", "moves")}
        saved["fixes"]["citations"] = dict(FIXES.get("citations", {}))
    tri_used = {}
    for r in aside:
        old_reason = r.get("reason") or ""
        tkey = re.sub(r"\s*\((?:\d+|two|three|four) records[^)]*\)$", "", (r.get("title") or "")).strip().lower()
        tkey = re.sub(r",\s*[^,]*finding$", "", tkey)
        recs, wexts = tri.get(tkey) or [], by_title.get(tkey) or []
        tri_used.update({x["id"]: {k: x.get(k) for k in ("id", "against", "cor_sentence", "reason")} for x in recs})
        if wexts:
            r["citation"] = _short_cite(wraw[wexts[0]["work_id"]])
        key = None
        for k, _l, _s, pat in CRIT_GROUPS:
            if re.search(pat, old_reason):
                key = "measured" if k == "measured2" else k; break
        reason = old_reason
        def filed(x):
            if not x.get("cor_sentence"): return ""
            q = x["cor_sentence"].strip()
            if re.match(r"(?:ext|finding)s? \d+", x["against"] or ""):
                return f'Filed against another finding in the atlas ({x["against"]}), which reads: "{q}" '
            return f'Filed against {x["against"]}. The sentence of Cor: "{q}" '
        if old_reason.startswith("Set aside on 21 Nov 2026.") and recs:
            parts = []
            for x in recs:
                p = filed(x) + (x.get("reason") or "").strip().replace("Cor's finding ", "the atlas's record of ")
                if p not in parts: parts.append(p)
            reason = " ".join(parts) + " It stays in the atlas."
        if wexts and all(e.get("evidence_quality") == "theoretical" for e in wexts):
            key = "weak"
            lead = filed(recs[0]) if recs else ""
            reason = lead + "An argument with no data of its own, so it counts neither for nor against Cor." + (
                " It stays in the atlas." if lead or old_reason.startswith("Set aside on 21 Nov 2026.") else " " + old_reason)
        mv = CRIT_MOVES.get(r["citation"])
        if mv:
            key = mv[0]; reason = mv[1] or reason
        for a, b in CRIT_REWORD: reason = reason.replace(a, b)
        for a, b in CRIT_CLEAN: reason = re.sub(a, b, reason)
        for f in FIXES.get("edits", []):
            if f["citation"] == r["citation"] and f.get("group") in (None, key) and f["old"] in reason:
                reason = reason.replace(f["old"], f["new"]); f["used"] = 1
        for f in FIXES.get("titles", []):
            if f["citation"] == r["citation"] and f["old"] in (r.get("title") or ""):
                r["title"] = r["title"].replace(f["old"], "").strip(); r["records_fixed"] = f.get("records"); f["used"] = 1
        mv2 = next((f for f in FIXES.get("moves", []) if f["citation"] == r["citation"] and f.get("from") in (None, key)), None)
        if mv2:
            mv2["used"] = 1
            if mv2["to"] == "drop": continue
            key = mv2["to"]
        reason = _refresh_quotes(reason, NODES, qlog)
        # Bare record numbers become study names through link_ext.
        reason = re.sub(r"\bext(\d)", r"ext \1", reason)
        reason = re.sub(r"(the atlas's record of |\brecord )(\d{2,4})\b", lambda m: ("the atlas's record of " if m.group(1).startswith("the") else "") + "finding " + m.group(2), reason)
        reason = re.sub(r"\s+([.,;])", r"\1", reason)
        if (key == "nochange" and re.search(r"medication line|replac", reason) or MED_TOPIC.search(reason) or "comes down while" in reason) and "suddenly" not in reason and not DEFECT_TOPIC.search(reason):
            reason = reason.replace(" It stays in the atlas.", "") + " " + MED_WHOLE + " It stays in the atlas."
        reason = link_ext(reason)[0]
        for f in FIXES.get("edits", []):
            if f["citation"] == r["citation"] and f.get("group") in (None, key) and f["old"] in reason:
                reason = reason.replace(f["old"], f["new"]); f["used"] = 1
        # A block repeated inside one reason is printed once.
        _seen, _keep = set(), []
        for _s in _sentences(reason):
            if _s in _seen and _s != "It stays in the atlas.": continue
            _seen.add(_s); _keep.append(_s)
        reason = " ".join(x for i, x in enumerate(_keep) if x != "It stays in the atlas." or i == len(_keep) - 1)
        r["reason"] = reason
        r["citation"] = FIXES.get("citations", {}).get(r["citation"], r["citation"])
        r["citation"] = re.sub(r" and & ", " and ", r["citation"] or "")
        if key: groups[key]["rows"].append(r)
        else: other.append(r)
    if other:
        print(f"  ! {len(other)} set-aside record(s) match no group: {[o['citation'] for o in other][:5]}", file=sys.stderr)
        groups["other"] = {"key": "other", "label": "Other reasons", "summary": "Each record carries its own reason.",
                           "rows": other}
    if qlog:
        print(f"  - set-aside: {len(qlog)} quoted piece(s) no longer in Cor's text, dropped: {qlog[:4]}", file=sys.stderr)
    unused = [f for k in ("edits", "moves") for f in FIXES.get(k, []) if not f.get("used")]
    if unused:
        print(f"  ! set-aside fixes that matched nothing: {[(u['citation'], (u.get('old') or u.get('to'))[:50]) for u in unused]}", file=sys.stderr)
    # Records inside an entry, and entries that repeat the same reason for the same work, merged.
    def nrec(r):
        m = re.search(r"\((\d+|two|three|four|five|six) records", r.get("title") or "")
        return {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6}.get(m.group(1), int(m.group(1)) if m and m.group(1).isdigit() else 1) if m else 1
    n_records = 0
    for g in groups.values():
        seen, rows = {}, []
        for r in g["rows"]:
            r["records"] = r.get("records_fixed") or nrec(r); n_records += r["records"]
            k = (r["citation"], r["reason"])
            if k in seen: seen[k]["records"] += r["records"]; continue
            seen[k] = r; rows.append(r)
        g["rows"] = rows
    for g in groups.values():
        for r in g["rows"]:
            t = re.sub(r"\s*\((?:\d+|two|three|four|five|six) records[^)]*\)$", "", (r.get("title") or "")).strip()
            r["title"] = t + (f" ({r['records']} records)" if r["records"] > 1 else "")
    glist = sorted((g for g in groups.values() if g["rows"]), key=lambda g: -sum(r["records"] for r in g["rows"]))
    for g in glist: g["count"] = sum(r["records"] for r in g["rows"])

    if has_ws:
        saved["triage"] = [tri_used[i] for i in sorted(tri_used)]
        for x in saved["triage"]:   # the site repo is public: process notes stay in the workspace
            for a, b in CRIT_REWORD: x["reason"] = (x["reason"] or "").replace(a, b)
            x["reason"] = re.sub(r"\s*Maarten saw [^.]*\.", "", x["reason"])
        CRIT_INPUTS.write_text(json.dumps(saved, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    out = {"changed": changed, "knocked_down": knocked, "weaker": weaker, "set_aside_groups": glist,
           "counts": {"changed": len(changed), "knocked_down": len(knocked), "weaker": len(weaker),
                      "set_aside": n_records, "set_aside_entries": sum(len(g["rows"]) for g in glist), "challenges": len(snapshot["tables"].get("challenges") or [])}}
    print(f"  - criticism: {len(changed)} changed sentence(s), {len(knocked)} knocked down, {len(weaker)} weaker, "
          f"{n_records} set aside ({len(aside)} entries before merging) in {len(glist)} group(s)")
    return out


def _page_bundle(snapshot):
    """snapshot-data.js = snapshot.json minus the reference-only fields (background block and the
    citation keys on works/extractions). No portal page reads them; external readers use
    snapshot.json. Keeps the bundle every page loads at its old size."""
    out = {k: v for k, v in snapshot.items() if k not in ("background", "tables")}
    out["tables"] = dict(snapshot["tables"])
    for t, keys in REF_ONLY_KEYS.items():
        out["tables"][t] = [{k: v for k, v in r.items() if k not in keys} for r in snapshot["tables"][t]]
    return out


def write_corpus(snapshot, cites):
    """js/corpus-data.js + data/corpus-findings.json + data/finding-index.json + data/findings/0..19.json."""
    works, _ = fetch("works", "select=id,title,authors,year,work_type,importance,doi,pmid,isbn,url,"
                              "journal,volume,issue,pages,"
                              "in_physical_collection,summary,why_included,tier&order=id")
    exts, _ = fetch("extractions", "select=id,work_id,content,evidence_quality,tier,caveats,"
                                   "knockdown_status,knockdown_note&order=id")
    if not works or not exts:
        raise SystemExit("  ! corpus fetch failed - refusing to write an empty corpus")
    findings = {}
    finding_index = {}
    shards = [{} for _ in range(20)]
    for e in exts:
        e = scrub_row(e, "extractions")
        f = {"id": e["id"], "grade": public_grade(e.get("evidence_quality")),
             "tier": e.get("tier") or "core", "content": e.get("content")}
        # One standard: a finding that a stronger test knocked down, or that a larger test found
        # weaker, says so on the page. Prefer structured knockdown_note if present, else match any date in caveats.
        kn_note = (e.get("knockdown_note") or "").strip()
        if kn_note:
            f["note"] = kn_note
        else:
            m = re.search(
                r"((?:Did not hold|Weaker in a larger test)(?: \(\d+\s+\w+\s+\d{4}[^)]*\))?:\s*.*?)(?= Grade, rubric| Refiled on|$)",
                e.get("caveats") or "",
                re.S,
            )
            if m:
                f["note"] = m.group(1).strip()
        if e.get("knockdown_status"):
            f["knockdown_status"] = e.get("knockdown_status")
        wid = e["work_id"]
        wid_str = str(wid)
        findings.setdefault(wid_str, []).append(f)
        bucket = int(wid) % 20
        finding_index[str(e["id"])] = {"w": int(wid), "b": bucket}
        shards[bucket].setdefault(wid_str, []).append(f)
    out = []
    for w in works:
        w = scrub_row(w, "works")
        bg = w.get("tier") == "background"
        r = _ref_work(w, cites)
        out.append({
            "id": w["id"], "tier": r["tier"], "title": w.get("title"), "authors": w.get("authors"),
            "year": w.get("year"), "work_type": w.get("work_type"),
            "importance": "background" if bg else w.get("importance"),
            "doi": w.get("doi"), "pmid": w.get("pmid"), "isbn": w.get("isbn"), "web": w.get("url"),
            "phys": bool(w.get("in_physical_collection")),
            "journal": r["journal"], "container": r["container"], "volume": r["volume"],
            "issue": r["issue"], "pages": r["pages"],
            # Background summary carries the citation + a one-line description; why_included is
            # ingest scaffolding for background rows, so it is not shown.
            "summary": w.get("summary"),
            # why_included is ingest scaffolding on background rows, and on works that came in as
            # background and were later promoted ("Background tier (2026-11-03): ... decode pages").
            "why": None if (bg or (w.get("why_included") or "").startswith("Background tier"))
                   else w.get("why_included"),
            "n": len(findings.get(str(w["id"]), [])),
        })
    out = normalize_dashes_deep(out)
    findings = normalize_dashes_deep(findings)
    shards = [normalize_dashes_deep(sh) for sh in shards]
    js_dir = ROOT / "js"
    (js_dir / "corpus-data.js").write_text(
        "/* AUTO-GENERATED by scripts/build-snapshot.py - do not edit by hand. */\n"
        "window.COR_CORPUS = " + json.dumps({"built_at": snapshot["meta"]["built_at"], "works": out},
                                             ensure_ascii=False) + ";\n", encoding="utf-8")
    (DATA / "corpus-findings.json").write_text(json.dumps(findings, ensure_ascii=False), encoding="utf-8")
    (DATA / "finding-index.json").write_text(json.dumps(finding_index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    shards_dir = DATA / "findings"
    shards_dir.mkdir(exist_ok=True)
    for idx, sh in enumerate(shards):
        (shards_dir / f"{idx}.json").write_text(json.dumps(sh, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    nb = sum(1 for w in out if w["tier"] == "background")
    print(f"  - corpus: {len(out) - nb} core + {nb} background works, "
          f"{sum(len(v) for v in findings.values())} findings "
          f"(+ finding-index.json, 20 shards in data/findings/)")


def main():
    print("Cor Portal v2 - building snapshot from live Cor v2 (READ-ONLY)...")
    snapshot = {
        "meta": {
            "built_at": datetime.now(timezone.utc).isoformat(),
            "source": "Cor v2 Supabase (anon REST, build-time read)",
            "note": "Static decoupling layer. Page renders from this file, never a live query.",
        },
        "counts": {},
        "tables": {},
    }

    tables = [
        "foundations", "mechanisms", "convergences", "domains", "gaps",
        "works", "extractions", "researchers", "mechanism_evidence",
        "empirical_demonstrations", "applications", "bridge_theses",
        # EEA-baseline layer (additive, 2026-06-09): per-parameter ancestral
        # baseline + modern default + gap, hung off mechanisms. RLS anon-SELECT.
        "eea_parameters", "parameter_mechanism", "parameter_evidence",
        # Foundation -> convergence derivation edges (additive, 2026-07-04): the
        # v2_foundation_convergences junction grounding each convergence in its
        # foundational parent(s) (foundation_code, convergence_code, relation,
        # confidence, source_note). RLS anon-SELECT. C11/C14 carry no edge and
        # render as open/ungrounded (never faked).
        "foundation_convergences",
        # Sourced, graded age per mechanism part (additive, 2026-11-16):
        # v2_mechanism_ages (part, age_label, min/max Myr, dates_what, grade,
        # grade_line, contested, extraction_ids). RLS anon-SELECT.
        "mechanism_ages",
    ]
    # Heavy tables we only need counts + light projections for at the gate.
    # Core tier only (2026-11-02): background-tier rows (graded paraphrases, never part of a
    # public count) are filtered server-side, so Content-Range counts stay core-only. The two
    # link tables are tiered through their extraction (inner embed, stripped below).
    light = {
        "works": "select=id,title,authors,year,work_type,importance,primary_researcher_id,doi,pmid,isbn,url,journal,volume,issue,pages,in_physical_collection,tier&tier=eq.core&order=id",
        "extractions": "select=id,work_id,mechanism_codes,foundation_codes,evidence_quality,source_type,tier&tier=eq.core&order=id",
        "researchers": "select=id,name,tier,spec_role,institution&order=id",
        "mechanism_evidence": "select=id,mechanism_code,extraction_id,evidence_role,v2_extractions!inner(tier)&v2_extractions.tier=eq.core&order=id",
        "parameter_evidence": "select=*,v2_extractions!inner(tier)&v2_extractions.tier=eq.core&order=id",
    }

    for t in tables:
        params = light.get(t, "select=*")
        rows, count = fetch(t, params)
        for r in rows:
            r.pop("v2_extractions", None)
        # 15 Dec 2026 (step 5): a paged read without a stable order can return a row twice and skip another
        # (the 09:39 UTC build held 16,065 finding rows but only 12,800 distinct ids). Every paged read above
        # carries order=id; this stops the build if a table still comes back with a repeated id.
        _ids = [r.get("id") for r in rows if isinstance(r, dict) and r.get("id") is not None]
        if len(_ids) != len(set(_ids)):
            raise SystemExit(f"  ! v2_{t}: {len(_ids)} rows but {len(set(_ids))} distinct ids: paging returned repeats; not writing a snapshot")
        snapshot["counts"][t] = count if count is not None else len(rows)
        cleaned = [scrub_row(r, t) for r in rows]
        snapshot["tables"][t] = cleaned
        print(f"  - v2_{t}: {snapshot['counts'][t]} rows ({len(cleaned)} fetched)")

    # De-duplicate empirical demonstrations. The source DB has one study (Roseto)
    # entered twice; this collapses such pairs in the RENDER and logs them to
    # cleanup-candidates.json for a human-gated DB delete. DB is never written.
    _dem = snapshot["tables"]["empirical_demonstrations"]
    _before = len(_dem)
    snapshot["tables"]["empirical_demonstrations"] = dedupe_demonstrations(_dem)
    _after = len(snapshot["tables"]["empirical_demonstrations"])
    if _after != _before:
        # Keep the count consistent with the de-duplicated render (the Content-Range
        # DB count double-counts the duplicate). The drop is logged + auditable.
        snapshot["counts"]["empirical_demonstrations"] = _after
        print(f"  - empirical_demonstrations de-duped: {_before} -> {_after} "
              f"({_before - _after} duplicate row(s) flagged in cleanup-candidates.json)")

    # Parse M14 (and any future-filled) proxy gradients into structured levels.
    for m in snapshot["tables"]["mechanisms"]:
        m["proxy_gradient_parsed"] = parse_gradient(m.get("proxy_gradient"))
        # 25 Nov 2026 (decode method version 19): no system is filed under survival or reproduction. The stake
        # field p1_basis was emptied in Cor and is not served: no page, export or reader gets it from the snapshot.
        m.pop("p1_basis", None)

    # ------------------------------------------------------------------------
    # CHALLENGE ENRICHMENT (build-time JOIN, still 100% READ-ONLY).
    #
    # There is no `v2_challenges` table. The framework's counter-evidence /
    # live-dispute layer lives as extraction rows tagged source_type='challenge'
    # (7 in the 2026-06-06 snapshot). Each such extraction points at the work it
    # came from; we LEFT-JOIN the already-fetched works table (and, through
    # work.primary_researcher_id, the researchers table) so every challenge card
    # gets a human-readable title + citation instead of a bare extraction id.
    #
    # No new network call: we reuse rows already pulled above. We INVENT nothing -
    # a challenge whose work_id has no matching work, or a work with no matching
    # researcher, keeps those fields null and the UI renders the honest
    # "not yet operationalized" / minimal state (data.js challenges() flips
    # hasRichFields off when title/content are missing). The synthetic table is
    # written under snapshot.tables["challenges"] so CorData.table("challenges")
    # (and challenges()) light up automatically after a re-bake, with NO data.js
    # change. Scrubbing is applied via scrub_row, identical to every other table.
    # The mechanism/foundation codes carried by the extraction are preserved so
    # the Reference card can render CorXref chips that deep-link to the cards the
    # challenge bears on.
    # ------------------------------------------------------------------------
    works_by_id = {w.get("id"): w for w in snapshot["tables"]["works"]}
    researchers_by_id = {r.get("id"): r for r in snapshot["tables"]["researchers"]}
    challenges = []
    for ex in snapshot["tables"]["extractions"]:
        if (ex.get("source_type") or "").lower() != "challenge":
            continue
        w = works_by_id.get(ex.get("work_id"))
        researcher = None
        if w is not None:
            researcher = researchers_by_id.get(w.get("primary_researcher_id"))
        # Build an honest citation string only from fields that are present.
        cite_bits = []
        if w:
            if w.get("authors"):
                cite_bits.append(str(w["authors"]))
            elif researcher and researcher.get("name"):
                cite_bits.append(str(researcher["name"]))
            if w.get("year"):
                cite_bits.append(str(w["year"]))
        challenge = {
            # Stable id so the UI can key/anchor; falls back to the extraction id.
            "id": ex.get("id"),
            "extraction_id": ex.get("id"),
            "work_id": ex.get("work_id"),
            # Title = the source work's title (the challenge has no title field of
            # its own). null -> data.js treats the row as not-rich -> empty-state.
            "title": (w.get("title") if w else None),
            # Content: no free-text body exists on the extraction projection, so
            # the citation is the substantive content for now. Kept null when the
            # work is missing rather than fabricating prose.
            "content": (w.get("title") if w else None),
            "citation": (", ".join(cite_bits) if cite_bits else None),
            "authors": (w.get("authors") if w else None),
            "year": (w.get("year") if w else None),
            "researcher": (researcher.get("name") if researcher else None),
            "evidence_quality": ex.get("evidence_quality"),
            # Preserve the codes the challenge bears on for CorXref chips.
            "mechanism_codes": ex.get("mechanism_codes") or [],
            "foundation_codes": ex.get("foundation_codes") or [],
        }
        challenges.append(challenge)
    # Rows taken OFF the counted challenges list stay visible as a "set aside"
    # line, each named with its method reason (project decision, 4 Nov 2026:
    # nothing leaves the list silently). Hand-maintained; never counted.
    set_aside = [
        {"citation": "Stieglitz et al. 2015",
         "title": "Depression as sickness behavior? A test of the host defense hypothesis in a high pathogen population (Tsimane)",
         "reason": "Refiled as support. The scores show low mood firing on its own triggers, here immune activation, in a forager-horticulturalist population, which is what OF2 predicts. One population with no matched comparison cannot score falsifier 1."},
        {"citation": "Stieglitz et al. 2015",
         "title": "Functional disability and social conflict increase risk of depression in older adulthood among Bolivian forager-farmers (Tsimane), prevalence finding",
         "reason": "Set aside as a weak test and moved out of the core set. It is one cross-sectional sample, and its comparison with industrial prevalence runs across questionnaires that are not equivalent. The study's correlates (disability, a lost provider role, conflict) stay in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objections 4 and 1): fixlog/2026-11-21-objections-1-and-4.md
        {"citation": "Sullivan and Hagen 2002",
         "title": "Psychotropic substance-seeking: evolutionary pathology or adaptation? (three records: old plant use, strength and route of traditional use, the small share of refined drugs)",
         "reason": "Refiled on 21 Nov 2026. Cor's hijack claim covers a drug that is purified, fast or supplied without limit (DA4). This record is about plant drugs at plant strength, which Cor holds to be old and no hijack. It stays in the atlas. The authors apply the mismatch account to purified and synthetic drugs themselves."},
        {"citation": "Sullivan, Hagen and Hammerstein 2008",
         "title": "Revealing the paradox of drug reward in human evolution (three records: plant toxins and the liver enzymes, the survey shares, each drug as its own case)",
         "reason": "Refiled on 21 Nov 2026. Cor's hijack claim covers a drug that is purified, fast or supplied without limit (DA4). This record is about plant drugs at plant strength, which Cor holds to be old and no hijack. It stays in the atlas. The authors grant that heroin may be a real mismatch."},
        {"citation": "Hagen and Tushingham 2019",
         "title": "The prehistory of psychoactive drug use (the record on drugs as bitter plant toxins and regulated intake)",
         "reason": "Refiled on 21 Nov 2026. Cor's hijack claim covers a drug that is purified, fast or supplied without limit (DA4). This record is about plant drugs at plant strength, which Cor holds to be old and no hijack. It stays in the atlas."},
        {"citation": "Hagen, Roulette and Sullivan 2013",
         "title": "Explaining human recreational use of 'pesticides': the neurotoxin regulation model of substance use vs. the hijack model (the record on children)",
         "reason": "Refiled on 21 Nov 2026. Cor's hijack claim covers a drug that is purified, fast or supplied without limit (DA4). This record is about plant drugs at plant strength, which Cor holds to be old and no hijack. It stays in the atlas. The children were tested on nicotine and coffee."},
        {"citation": "Moncrieff et al. 2023",
         "title": "Antipsychotic dose reduction and discontinuation versus maintenance treatment (the RADAR trial), relapse finding",
         "reason": "Refiled on 21 Nov 2026. The trial took the drug away and put nothing in its place, so it does not test Cor's medication line (A2). Its numbers stay in the atlas. The authors name added social support as the thing to test next."},
        {"citation": "Ceraso et al. 2020",
         "title": "Maintenance treatment with antipsychotic drugs for schizophrenia (two records: relapse on drug against placebo, abrupt stop against taper)",
         "reason": "Refiled on 21 Nov 2026. The trial took the drug away and put nothing in its place, so it does not test Cor's medication line (A2). Its numbers stay in the atlas."},
        {"citation": "Leucht et al. 2012",
         "title": "Antipsychotic drugs versus placebo for relapse prevention in schizophrenia: a systematic review and meta-analysis",
         "reason": "Refiled on 21 Nov 2026. The trial took the drug away and put nothing in its place, so it does not test Cor's medication line (A2). Its numbers stay in the atlas."},
        {"citation": "Hui et al. 2018",
         "title": "Long-term effects of discontinuation from antipsychotic maintenance following first-episode schizophrenia and related disorders: a 10 year follow-up of a randomised, double-blind trial",
         "reason": "Refiled on 21 Nov 2026. The trial took the drug away and put nothing in its place, so it does not test Cor's medication line (A2). Its numbers stay in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objection 2): fixlog/2026-11-21-objection-2.md
        {"citation": "Volkow, Koob and McLellan 2016",
         "title": "Neurobiologic Advances from the Brain Disease Model of Addiction (two records: dopamine and cue-triggered craving, the adapted stress system)",
         "reason": "Refiled on 21 Nov 2026. It describes the change a drug makes in the body, which Cor states itself: a substance effect is a physical cause (OF2), and it does not decide whether a habit lasts (DC3). It stays in the atlas."},
        {"citation": "Volkow, Koob and McLellan 2016",
         "title": "Neurobiologic Advances from the Brain Disease Model of Addiction (the record that only a minority of users become addicted, more often with poor social support and few alternatives)",
         "reason": "Refiled on 21 Nov 2026. It supports Cor's sentence that what a person comes back to decides whether a habit lasts (DC3). It stays in the atlas."},
        {"citation": "Robinson and Berridge 1993",
         "title": "The neural basis of drug craving: an incentive-sensitization theory of addiction (the record on how long sensitisation lasts in rats)",
         "reason": "Refiled on 21 Nov 2026. It describes the change a drug makes in the body, which Cor states itself: a substance effect is a physical cause (OF2), and it does not decide whether a habit lasts (DC3). It stays in the atlas."},
        {"citation": "Heilig et al. 2021",
         "title": "Addiction as a brain disease revised: why it still matters, and the need for consilience (the record on chimpanzees in withdrawal choosing morphine)",
         "reason": "Refiled on 21 Nov 2026. It describes the change a drug makes in the body, which Cor states itself: a substance effect is a physical cause (OF2), and it does not decide whether a habit lasts (DC3). It stays in the atlas."},
        {"citation": "Heilig et al. 2021",
         "title": "Addiction as a brain disease revised: why it still matters, and the need for consilience (the record on rats giving up the drug for a sweet alternative)",
         "reason": "Refiled on 21 Nov 2026. It supports Cor's sentence that what a person comes back to decides whether a habit lasts (DC3). It stays in the atlas."},
        {"citation": "Kosten and Baxter 2019",
         "title": "Review article: Effective management of opioid withdrawal symptoms: A gateway to opioid dependence treatment (the record on the course of opioid withdrawal)",
         "reason": "Refiled on 21 Nov 2026. It describes the change a drug makes in the body, which Cor states itself: a substance effect is a physical cause (OF2), and it does not decide whether a habit lasts (DC3). It stays in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objections 5 and 6): fixlog/2026-11-21-objections-5-and-6.md
        {"citation": "Skoglund et al. 2021",
         "title": "Familial risk and heritability of diagnosed borderline personality disorder: a register study of the Swedish population",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Bornovalova et al. 2013",
         "title": "Tests of a direct effect of childhood abuse on adult borderline personality disorder traits: a longitudinal discordant twin design (2 records)",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Skaug et al. 2022",
         "title": "Childhood trauma and borderline personality disorder traits: a discordant twin study",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Baldwin et al. 2023",
         "title": "Childhood maltreatment and mental health problems: a systematic review and meta-analysis of quasi-experimental studies",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Danese and Widom 2020",
         "title": "Objective and subjective experiences of child maltreatment and their relationships with psychopathology (2 records)",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Gilbertson et al. 2002",
         "title": "Smaller hippocampal volume predicts pathologic vulnerability to psychological trauma (2 records)",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Stein et al. 2002",
         "title": "Genetic and environmental influences on trauma exposure and posttraumatic stress disorder symptoms: a twin study",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Lyons et al. 1993",
         "title": "Do genes influence exposure to trauma? A twin study of combat",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Danielsdottir et al. 2024",
         "title": "Adverse childhood experiences and adult mental health outcomes",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Warrier et al. 2021",
         "title": "Gene-environment correlations and causal effects of childhood maltreatment on physical and mental health: a genetically informed approach (2 records)",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Mostoufi et al. 2013",
         "title": "Adverse childhood experiences, health perception, and the role of shared familial factors in adult twins",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Dinwiddie et al. 2000",
         "title": "Early sexual abuse and lifetime psychopathology: a co-twin-control study",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Baldwin et al. 2023",
         "title": "A genetically informed Registered Report on adverse childhood experiences and mental health",
         "reason": "Refiled on 21 Nov 2026. Cor holds this itself: what happened to a person as a child explains little of how they feel now, and genes and family carry much of the link (DA7, DA10). It stays in the atlas."},
        {"citation": "Orben and Przybylski 2019",
         "title": "Screens, Teens, and Psychological Well-Being: Evidence From Three Time-Use-Diary Studies",
         "reason": "Refiled on 21 Nov 2026. It is what Cor predicts: a feed is a stand-in, what is missing does the harm, and the hours on a feed are not the measure (DA4). It stays in the atlas."},
        {"citation": "Ivie et al. 2020",
         "title": "A meta-analysis of the association between adolescent social media use and depressive symptoms",
         "reason": "Refiled on 21 Nov 2026. It is what Cor predicts: a feed is a stand-in, what is missing does the harm, and the hours on a feed are not the measure (DA4). It stays in the atlas."},
        {"citation": "Fassi et al. 2024",
         "title": "Social Media Use and Internalizing Symptoms in Clinical and Community Adolescent Samples: A Systematic Review and Meta-Analysis",
         "reason": "Refiled on 21 Nov 2026. It is what Cor predicts: a feed is a stand-in, what is missing does the harm, and the hours on a feed are not the measure (DA4). It stays in the atlas."},
        {"citation": "Lemahieu et al. 2025",
         "title": "The effects of social media abstinence on affective well-being and life satisfaction: a systematic review and meta-analysis",
         "reason": "Refiled on 21 Nov 2026. It is what Cor predicts: a feed is a stand-in, what is missing does the harm, and the hours on a feed are not the measure (DA4). It stays in the atlas."},
        {"citation": "Valkenburg et al. 2022",
         "title": "The associations of active and passive social media use with well-being: A critical scoping review",
         "reason": "Refiled on 21 Nov 2026. It is what Cor predicts: a feed is a stand-in, what is missing does the harm, and the hours on a feed are not the measure (DA4). It stays in the atlas."},
        {"citation": "Rosenfeld 2017",
         "title": "Marriage, Choice, and Couplehood in the Age of the Internet",
         "reason": "Refiled on 21 Nov 2026. It fits Cor's principle that the medium is neutral and the conditions decide (DA4). It stays in the atlas."},
        {"citation": "Cacioppo et al. 2013",
         "title": "Marital satisfaction and break-ups differ across on-line and off-line meeting venues",
         "reason": "Refiled on 21 Nov 2026. It fits Cor's principle that the medium is neutral and the conditions decide (DA4). It stays in the atlas."},
        {"citation": "Potarca 2020",
         "title": "The demography of swiping right. An overview of couples who met through dating apps in Switzerland",
         "reason": "Refiled on 21 Nov 2026. It fits Cor's principle that the medium is neutral and the conditions decide (DA4). It stays in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objection 7): fixlog/2026-11-21-postmortem-logic-turned-against-the-project.md
        {"citation": "Wollburg et al. 2023",
         "title": "Do cash transfers alleviate common mental disorders in low- and middle-income countries? (the record on effects after the payments ended)",
         "reason": "Refiled on 21 Nov 2026. This record measures what was left after the payments had ended. A gain that goes when the money goes is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Kessler et al. 2014",
         "title": "Associations of housing mobility interventions for children in high-poverty neighborhoods with subsequent mental disorders during adolescence",
         "reason": "Refiled on 21 Nov 2026. What the move supplied or took away was not measured, so a worse outcome for the boys is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Costello et al. 2003",
         "title": "Relationships between poverty and psychopathology: a natural experiment",
         "reason": "Refiled on 21 Nov 2026. Cor reads a change by what it supplies. The income ended poverty for these families and their children's conduct symptoms fell; that anxiety and depression symptoms did not move is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Costello et al. 2010",
         "title": "Association of family income supplements in adolescence with development of psychiatric and substance use disorders in adulthood among an American Indian population",
         "reason": "Refiled on 21 Nov 2026. What the income supplied to these adults was not measured, so little change in their anxiety and depression diagnoses is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Lindqvist et al. 2020",
         "title": "Long-run effects of lottery wealth on psychological well-being",
         "reason": "Refiled on 21 Nov 2026. A lottery prize supplied none of what Cor's baseline names, so little change in mood years later is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Dreison et al. 2018",
         "title": "Job burnout in mental health providers: a meta-analysis of 35 years of intervention research (the record on person-directed against organisation-directed programmes)",
         "reason": "Refiled on 21 Nov 2026. What the changes to the organisation supplied was not measured, so a larger effect of stress classes on exhaustion is nothing against undoing a mismatch (DC3). It stays in the atlas."},
        {"citation": "Hawkley and Cacioppo 2010",
         "title": "Loneliness matters: a theoretical and empirical review of consequences and mechanisms (the record on loneliness programmes)",
         "reason": "Refiled on 21 Nov 2026. The programmes gave contact or support through helpers. A small effect from them is nothing against undoing a mismatch (DC3), which names people who know and need you. It stays in the atlas. The programmes gave contact or support through helpers; the review describes none that built a circle of people who need the person."},
        # Objections talk with Maarten, 21 Nov 2026 (objection 9, grandmothers): fixlog/2026-11-21-objection-9.md
        {"citation": "Hill and Hurtado 2009",
         "title": "Cooperative breeding in South American hunter-gatherers",
         "reason": "Refiled on 21 Nov 2026. Cor's row on older people (EEA-CARE-04) states this finding itself and no longer says grandmothers were typically providers of food. It stays in the atlas."},
        {"citation": "Kachel et al. 2011",
         "title": "Grandmothering and natural selection",
         "reason": "Refiled on 21 Nov 2026. The model tests whether grandmothering alone can select a long life after the last birth; Cor reports that as a hypothesis and does not rest on it. It stays in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objection 9, reputation and the settled records): fixlog/2026-11-21-objection-9.md
        {"citation": "Smith and Apicella 2020",
         "title": "Hadza hunter-gatherers disagree on perceptions of moral character",
         "reason": "Refiled on 21 Nov 2026. Cor's row on reputation (EEA-SOC-09) states this finding itself. Campmates agreed where people differed (hunting, hard work); where everyone shares under a strong norm there is little to rank. It stays in the atlas."},
        {"citation": "Berbesque et al. 2016",
         "title": "Eat first, share later: Hadza hunter-gatherer men consume more while foraging than in central places",
         "reason": "Refiled on 21 Nov 2026. Cor's row on sharing (EEA-SOC-20) states this finding itself and no longer says food moved between households before it was eaten. It stays in the atlas."},
        {"citation": "Sugiyama 2004",
         "title": "Patterns of Shiwiar health insults indicate that provisioning during health crises reduces juvenile mortality",
         "reason": "Refiled on 21 Nov 2026. It describes one settled village and gives no count; Cor's row on who lived in a camp is about mobile forager camps and rests on a census of 32 societies. It stays in the atlas."},
        {"citation": "Kramer and Veile 2018",
         "title": "Infant allocare in traditional societies",
         "reason": "Refiled on 21 Nov 2026. It measured how much hands-on care others gave within two groups; Cor's sentence is about shared food for the young as a condition of the species. It found the saving of mothers' time that Cor's row describes. It stays in the atlas."},
        {"citation": "Garfield et al. 2023",
         "title": "Norm violations and punishments across human societies",
         "reason": "Refiled on 21 Nov 2026. It measured execution for any broken norm across mostly settled societies; Cor's sentence is about what mobile groups did to would-be dominants, and calls killing the extreme case. It stays in the atlas."},
        {"citation": "Bliege Bird et al. 2002",
         "title": "Risk and reciprocity in Meriam food sharing",
         "reason": "Refiled on 21 Nov 2026. It measured whether food shares between households were paid back in a settled island community; Cor's sentences are about gossip, ridicule and exclusion in mobile camps. It stays in the atlas."},
        # Objections talk with Maarten, 21 Nov 2026 (objection 8 and the list of ten in objection 9): fixlog/2026-11-21-objection-9.md
        {"citation": "Fry and Söderberg 2013",
         "title": "Lethal aggression in mobile forager bands and implications for the origins of war",
         "reason": "Refiled on 21 Nov 2026. Cor's rows on killing between groups (EEA-THREAT-04, EEA-SOC-17) give these numbers themselves and say how often groups fought is not settled. It stays in the atlas."},
        {"citation": "Venkataraman et al. 2024",
         "title": "Female foragers sometimes hunt, yet gendered divisions of labor are real: a comment on Anderson et al. (2023) The Myth of Man the Hunter",
         "reason": "Refiled on 21 Nov 2026. No sentence of Cor is about who hunted. It stays in the atlas."},
        {"citation": "Wood and Marlowe 2013",
         "title": "Household and kin provisioning by Hadza men",
         "reason": "Refiled on 21 Nov 2026. Cor's row on sharing (EEA-SOC-20) states this finding itself: a hunter's household got more, and the meat was still shared. It stays in the atlas."},
        {"citation": "von Rueden et al. 2008",
         "title": "The multiple dimensions of male social status in an Amazonian society",
         "reason": "Refiled on 21 Nov 2026. Cor's row on standing (EEA-SOC-12) states this finding itself. It stays in the atlas."},
        {"citation": "Ragsdale and Thornton 2023",
         "title": "Multiple sources of uncertainty confound inference of historical human generation times",
         "reason": "Refiled on 21 Nov 2026. It disputes the method behind the time trends of finding 2102. Cor keeps only that finding's average and no sentence of Cor rests on the trends. It stays in the atlas."},
        # Objections talk, 21 Nov 2026: seven records checked one by one, each measured something else (fixlog/2026-11-21-objections-rapid.md)
        {"citation": "Heyes 2019",
         "title": "Précis of Cognitive Gadgets: The Cultural Evolution of Thinking",
         "reason": "Refiled on 21 Nov 2026. Heyes tests whether cognitive gadgets such as mindreading are inborn; Cor claims no inborn program for those. Cor's heritable gains and thresholds (DA10) are about motivational systems. It stays in the atlas."},
        {"citation": "Kalfas et al. 2025",
         "title": "Incidence and Nature of Antidepressant Discontinuation Symptoms: A Systematic Review and Meta-Analysis",
         "reason": "Refiled on 21 Nov 2026. The trials took the drug away with nothing in its place, and tested one-week tapers only; abrupt stopping was still numerically worse. It does not show that a sudden stop is safe, and it does not test replacing the drug with the real thing. It stays in the atlas."},
        {"citation": "Rajkumar and Sarkar 2015",
         "title": "Seasonality of admissions for mania: results from a general hospital psychiatric unit in Pondicherry, India",
         "reason": "Refiled on 21 Nov 2026. No sentence of Cor ties highs to a season. One hospital near the equator counted admissions by month. It stays in the atlas."},
        {"citation": "Ohlund et al. 2019",
         "title": "Clinical course and need for hospital admission after lithium discontinuation in patients with bipolar disorder type I or II: mirror-image study based on the LiSIE retrospective cohort",
         "reason": "Refiled on 21 Nov 2026. An underpowered null on the speed of stopping lithium, with the trend in the direction of Cor's warning; its one clear result, more admissions when people stopped without a doctor, backs 'do it with a doctor'. It stays in the atlas."},
        {"citation": "Leichsenring et al. 2024",
         "title": "Borderline personality disorder: a comprehensive review of diagnosis and clinical presentation, etiology, treatment, and current controversies",
         "reason": "Refiled on 21 Nov 2026. A reviewer's statement, with no design that separates genes, family and recall; the review itself notes that the link with maltreatment is not specific and that no gene variant has been found. It stays in the atlas."},
        {"citation": "Infurna and Luthar 2016",
         "title": "Resilience to Major Life Stressors Is Not as Common as Thought",
         "reason": "Refiled on 21 Nov 2026. It measured life satisfaction after losing a spouse, a marriage or a job; the sentence of Cor it was filed against is about PTSD after a frightening event. A lasting drop where the loss is not replaced fits what Cor says of grief (M3). It stays in the atlas."},
        {"citation": "Van der Hallen et al. 2015",
         "title": "Global processing takes time: a meta-analysis on local-global visual processing in ASD",
         "reason": "Refiled on 21 Nov 2026. It counts against the attention-to-detail theory (ext 2190), which no sentence of Cor and no page uses. Cor's sentence is about advantages in a world that fits the trait; a lab test of visual processing does not measure that. It stays in the atlas."},
        # Objections rapid fire, 21 Nov 2026 (fixlog/2026-11-21-objections-rapid.md)
        {"citation": "Paik and Sanchagrin 2013",
         "title": "Social Isolation in America: An Artifact",
         "reason": "Refiled on 21 Nov 2026. It compares US survey answers of 1985 and 2004, two points inside modern life; Cor measures modern life against how humans lived. It stays in the atlas."},
        {"citation": "Fischer 2009",
         "title": "The 2004 GSS finding of shrunken social networks: an artifact?",
         "reason": "Refiled on 21 Nov 2026. It compares US survey answers of 1985 and 2004, two points inside modern life; Cor measures modern life against how humans lived. It stays in the atlas."},
        {"citation": "Harris 2003",
         "title": "A review of sex differences in sexual jealousy, including self-report data, psychophysiological responses, interpersonal violence, and morbid jealousy",
         "reason": "Refiled on 21 Nov 2026. No sentence of Cor claims a sex difference in kinds of jealousy. It stays in the atlas."},
        {"citation": "Card et al. 2008",
         "title": "Direct and indirect aggression during childhood and adolescence: A meta-analytic review of gender differences, intercorrelations, and relations to maladjustment",
         "reason": "Refiled on 21 Nov 2026. No sentence of Cor claims a sex difference in aggression. It stays in the atlas."},
        {"citation": "Woo et al. 2014",
         "title": "Separate neural representations for physical pain and social rejection",
         "reason": "Refiled on 21 Nov 2026. No sentence of Cor claims that rejection and physical pain share circuits; M3's 'pain-grade distress' is about how strong it is. It stays in the atlas."},
        {"citation": "Bandeli et al. 2023",
         "title": "The welfare problems of wide-ranging Carnivora reflect naturally itinerant lifestyles",
         "reason": "Refiled on 21 Nov 2026. It was filed against a page caption, not a sentence of Cor; Cor's own findings 1825 and 1834 already record that the range effect turns on moving on, and M6 names control as the resolution. It stays in the atlas."},
        {"citation": "LoBue and Adolph 2019",
         "title": "Fear in infancy: Lessons from snakes, spiders, heights, and strangers",
         "reason": "Refiled on 21 Nov 2026. Cor's text does not use the claim that strangers are an inborn fear cue for infants (EEA-SOC-08 says so), and a fear found in infants of one temperament fits DA10. It stays in the atlas."},
        # Objections rapid fire round 2, 21 Nov 2026 (fixlog/2026-11-21-objections-rapid.md)
        {"citation": "Robins 1994",
         "title": "The Nathan B. Eddy Lecture: challenging conventional wisdom about drug abuse",
         "reason": "Refiled on 21 Nov 2026. The setting Robins rejects is the cues of the place where the drug was used; what the men came back to, people who know and need them, was not studied, and a question left unstudied is no objection. It stays in the atlas."},
        {"citation": "Cohen et al. 2008",
         "title": "Questioning an axiom: better prognosis for schizophrenia in the developing world?",
         "reason": "Refiled on 21 Nov 2026. 'Developing country' is a form; it tells nothing about what people had around them, so neither the WHO comparison nor this review measures the mismatch. It stays in the atlas."},
        {"citation": "Grubbs et al. 2019",
         "title": "Self-reported addiction to pornography in a nationally representative sample: The roles of use habits, religiousness, and moral incongruence",
         "reason": "Refiled on 21 Nov 2026. Feeling addicted that tracks moral conflict does not go against the reading of porn as a stand-in, which works whether or not a person feels addicted. It stays in the atlas."},
        {"citation": "Grubbs et al. 2019",
         "title": "Pornography Problems Due to Moral Incongruence: An Integrative Model with a Systematic Review and Meta-Analysis",
         "reason": "Refiled on 21 Nov 2026. Feeling addicted that tracks moral conflict does not go against the reading of porn as a stand-in, which works whether or not a person feels addicted. It stays in the atlas."},
        {"citation": "Beale et al. 2017",
         "title": "Comparison between an African town and a neighbouring village shows delayed, but not decreased, sleep during the early stages of urbanisation",
         "reason": "Refiled on 21 Nov 2026. A farming village with hard labour, bad beds and crowded rooms is not how humans lived either, so the comparison sets one mismatch against another and does not test light at night. It stays in the atlas."},
        # One standard, 21 Nov 2026 night (Claims rule 10): records that would not be good enough to count for Cor do not count against it.
        # Generated from cor-app/tier2/_work/obj5/one_standard_done.json; readers' files in cor-needs/objections/quality-pass/.
        {"citation": "Keller et al. 2006",
         "title": "Resolving the paradox of common, harmful, heritable mental disorders: Which evolutionary genetic models work best?",
         "reason": "Refiled on 21 Nov 2026 (one standard). This is a model argument with no data of its own. It stays in the atlas."},
        {"citation": "Singh and Glowacki 2022",
         "title": "Human social organization during the Late Pleistocene: Beyond the nomadic-egalitarian model",
         "reason": "Refiled on 21 Nov 2026 (one standard). The data it reports are mostly sedentary Holocene societies with stored or aquatic foods, which is not the mobile-forager baseline Cor's row describes, and its Pleistocene claim rests on indirect archaeological signs. It stays in the atlas."},
        {"citation": "Lillard et al. 2013",
         "title": "The impact of pretend play on children's development: A review of the evidence",
         "reason": "Refiled on 21 Nov 2026 (one standard). The causal tests it reviews are mostly adult-led play training in preschools, which is the adult-structured form Cor's row excludes, so it did not measure self-organised mixed-age play. It stays in the atlas."},
        {"citation": "Wood and Eagly 2002",
         "title": "A cross-cultural analysis of the behavior of women and men: Implications for the origins of sex differences",
         "reason": "Refiled on 21 Nov 2026 (one standard). The claim that sex differences come mainly from the division of labour is the authors' reading, and larger cross-cultural tests (Walter et al. 2020, Gangestad et al. 2006) found the differences in mate preferences across countries with little of the shrinkage it predicts. It stays in the atlas."},
        {"citation": "Jauhar et al. 2023",
         "title": "A leaky umbrella has little value: evidence clearly indicates the serotonin system is implicated in depression",
         "reason": "Refiled on 21 Nov 2026 (one standard). A reply letter is no evidence, and the data it points to (a perturbed serotonin system in some people who are low) is a marker that Cor already says can sit downstream of mismatch. It stays in the atlas."},
        {"citation": "Beckerman et al. 2009",
         "title": "Life histories, blood revenge, and reproductive success among the Waorani of Ecuador",
         "reason": "Refiled on 21 Nov 2026 (one standard). A single population of 95 men does not outweigh a meta-analysis of 33 societies, and raiding is not the status measure of that row. It stays in the atlas."},
        {"citation": "Bozarth et al. 1989",
         "title": "Influence of housing conditions on the acquisition of intravenous heroin and cocaine self-administration in rats",
         "reason": "Refiled on 21 Nov 2026 (one standard). It measured something else: intravenous drug taking with no choice and ordinary cage groups in place of a colony, and its early heroin result goes the same way as Rat Park. It stays in the atlas."},
        {"citation": "Nader et al. 2012",
         "title": "Social dominance in female monkeys: dopamine receptor function and cocaine reinforcement",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor holds no sentence on rank and drug taking for it to go against, and rank inside a captive cage group is not a value in Cor's baseline rows. It stays in the atlas."},
        {"citation": "Jupp et al. 2016",
         "title": "Social dominance in rats: effects on cocaine self-administration, novelty reactivity and dopamine receptor binding and content in the striatum",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor holds no sentence that low-ranked animals take more drug, so the study has nothing in Cor to go against. It stays in the atlas."},
        {"citation": "Heilig et al. 2016",
         "title": "Time to connect: bringing social context into addiction neuroscience",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is an opinion review whose data are Petrie 1996 and Bozarth 1989, which are judged as their own records, and its point about oral morphine being bitter is an argument rather than a test. It stays in the atlas."},
        {"citation": "Zentner and Mitura 2012",
         "title": "Stepping out of the caveman's shadow: nations' gender gap predicts degree of sex differentiation in mate preferences",
         "reason": "Refiled on 21 Nov 2026 (one standard). A larger later study across 45 countries mostly failed to find it, and for the two traits where it held, the larger study itself is the record that carries that result. It stays in the atlas."},
        {"citation": "Buller 2009",
         "title": "Four Fallacies of Pop Evolutionary Psychology",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is an essay with no data and names no Cor baseline row. It stays in the atlas."},
        {"citation": "Buller 2005",
         "title": "Evolutionary psychology: the emperor's new paradigm",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is an argument with no new test, and Cor already rejects modularity, holds no stepchild claim and marks the cheater-detection reading disputed. It stays in the atlas."},
        {"citation": "Clark et al. 2018",
         "title": "What is mood? A computational perspective",
         "reason": "Refiled on 21 Nov 2026 (one standard). A computational theory with no data of its own, and its claim that chronic stress sets a self-maintaining state is what DA3 and OF2 already say. It stays in the atlas."},
        {"citation": "Yamamoto and Vernier 2011",
         "title": "The evolution of dopamine systems in chordates",
         "reason": "Refiled on 21 Nov 2026 (one standard). Its doubt about homology is an interpretation written before the later lamprey tracing work that leans the other way, and Cor's age row already cites it and grades the age contested. It stays in the atlas."},
        {"citation": "Ulrichsen et al. 2025",
         "title": "Can Sleep Parameters Predict Upcoming Mood Episodes in Bipolar Disorder?",
         "reason": "Refiled on 21 Nov 2026 (one standard). Its finding that average sleep length did not precede highs while sleep timing did agrees with M7's sentence, and Cor holds no sentence that sleep loss comes before most highs. It stays in the atlas."},
        {"citation": "Johnson 2005",
         "title": "Life events in bipolar disorder: towards more specific models",
         "reason": "Refiled on 21 Nov 2026 (one standard). No sentence of Cor ties schedule-disrupting life events to highs, and the data it reports are two small retrospective studies the review itself calls unreliable. It stays in the atlas."},
        {"citation": "Perlman et al. 2006",
         "title": "The prospective impact of sleep duration on depression and mania",
         "reason": "Refiled on 21 Nov 2026 (one standard). A null for sleep length before mania goes against no sentence of Cor, and the daily-record studies that can catch a quick switch found short sleep followed by manic mood. It stays in the atlas."},
        {"citation": "Akhter et al. 2013",
         "title": "Seasonal variation of manic and depressive symptoms in bipolar disorder",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor holds no sentence about which season highs come in, so an autumn peak in symptom weeks has nothing in Cor to go against. It stays in the atlas."},
        {"citation": "Fiedorowicz et al. 2026",
         "title": "The Ottawa sunglasses at night study: a randomized controlled trial of blue-blocking glasses for mania (2 records)",
         "reason": "Cor already says what the trial found. M7: \"in people hospitalised with a mania label the glasses did no more for their mania scores than lightly tinted ones.\" It stays in the atlas."},
        {"citation": "Inder et al. 2015",
         "title": "Randomized, controlled trial of interpersonal and social rhythm therapy for young people with bipolar disorder",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is smaller than the trial it is set against and measured symptom scores rather than time to a new episode, so it does not test the same outcome. It stays in the atlas."},
        {"citation": "Cipriani et al. 2013",
         "title": "Lithium in the prevention of suicide in mood disorders: updated systematic review and meta-analysis",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor holds no sentence that lithium fails to lower suicide, so this result has nothing in Cor to go against. It stays in the atlas."},
        {"citation": "Bschor et al. 2022",
         "title": "Letter of response to Nabi Z, Stansfeld J, Plöderl M, Wood L, Moncrieff J. Effects of lithium on suicide and suicidal behaviour: a systematic review and meta-analysis of randomised trials. Epidemiol Psychiatr Sci. 2022 Sep 16;31:e65. doi: 10.1017/S204579602200049X",
         "reason": "Refiled on 21 Nov 2026 (one standard). A letter is an argument with no new data, and Cor's own text on finding 1448 already records the dispute it raises. It stays in the atlas."},
        {"citation": "Memon et al. 2020",
         "title": "Association between naturally occurring lithium in drinking water and suicide rates: systematic review and meta-analysis of ecological studies",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor states this negative result itself and makes no claim that water lithium prevents suicide. It stays in the atlas."},
        {"citation": "Schou 1993",
         "title": "Is there a lithium withdrawal syndrome? An examination of the evidence",
         "reason": "Refiled on 21 Nov 2026 (one standard). A narrative review counts only for data it reports and the abstract reports none, while the pooled and rapid-against-gradual studies Cor holds found an early excess after stopping. It stays in the atlas."},
        {"citation": "Sashidharan and McGuire 1983",
         "title": "Recurrence of affective illness after withdrawal of long-term lithium treatment",
         "reason": "Refiled on 21 Nov 2026 (one standard). A small series that tested an immediate and inevitable rebound, a stronger claim than Cor's, and larger pooled data found the early excess after stopping. It stays in the atlas."},
        {"citation": "Robeck et al. 2015",
         "title": "Comparisons of life-history parameters between free-ranging and captive killer whale (Orcinus orca) populations for application toward species management",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is smaller than the worldwide analysis it is set against, agrees with it that captive survival improved, and Cor's note on finding 1540 already records the narrowing gap in recent US cohorts. It stays in the atlas."},
        {"citation": "Jaakkola et al. 2020",
         "title": "Bias and Misrepresentation of Science Undermines Productive Discourse on Animal Welfare Policy: A Case Study",
         "reason": "Refiled on 21 Nov 2026 (one standard). A commentary with no data, and its main point, that no orca stress measure exists, is what Cor's finding 1543 already says. It stays in the atlas."},
        {"citation": "Kraft et al. 2019",
         "title": "Foraging Performance, Prosociality, and Kin Presence Do Not Predict Lifetime Reproductive Success in Batek Hunter-Gatherers",
         "reason": "Refiled on 21 Nov 2026 (one standard). A null from 44 people is far weaker than the 33-society meta-analysis behind the rows, and both rows already list it as counter-evidence with its sample limit. It stays in the atlas."},
        {"citation": "Widom et al. 2009",
         "title": "A Prospective Investigation of Borderline Personality Disorder in Abused and Neglected Children Followed Up into Adulthood",
         "reason": "Refiled on 21 Nov 2026 (one standard). It shows an unadjusted link with no genes held equal and no size, which does not measure how much childhood explains, and a later analysis of this same cohort plus a large meta-analysis support DA7. It stays in the atlas."},
        {"citation": "Sorokowski et al. 2017",
         "title": "Love Influences Reproductive Success in Humans",
         "reason": "Refiled on 21 Nov 2026 (one standard). One society where people choose for themselves does not go against a sentence about most forager societies, which rests on a coding of 190, and Cor's row already says courtship existed. It stays in the atlas."},
        {"citation": "Pellis et al. 2019",
         "title": "Domestication and the role of social play on the development of sociocognitive skills in rats",
         "reason": "Refiled on 21 Nov 2026 (one standard). The study changed who the rat was reared with rather than how much it played, the authors say wild adults play with juveniles so both groups had play partners, and the result is unpublished and reported second-hand. It stays in the atlas."},
        {"citation": "Jauhar and Hayes 2019",
         "title": "The war on antidepressants: what we can, and can't conclude, from the systematic review of antidepressant withdrawal effects by Davies and Read",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is a commentary, its point that withdrawal is real but rarer than 56 percent is carried by the larger Henssler 2024 meta-analysis Cor already holds (ext 1364), and it does not go against Cor's medication line. It stays in the atlas."},
        {"citation": "Cohen et al. 2008",
         "title": "Questioning an axiom: better prognosis for schizophrenia in the developing world?",
         "reason": "Refiled on 21 Nov 2026 (one standard). Cor's sentence already counts survivors only, and the review gives no death rates for developed against developing centres, so it does not measure the comparison Cor draws. It stays in the atlas."},
        {"citation": "Correll et al. 2018",
         "title": "What is the risk-benefit ratio of long-term antipsychotic treatment in people with schizophrenia?",
         "reason": "Refiled on 21 Nov 2026 (one standard). It argues that a non-randomised cohort cannot separate the drug from prognosis, which Cor already says in finding 2485, and an argument about design is no data against the finding. It stays in the atlas."},
        {"citation": "Ratsch et al. 2010",
         "title": "The pituri story: a review of the historical literature surrounding traditional Australian Aboriginal use of nicotine in Central Australia",
         "reason": "Refiled on 21 Nov 2026 (one standard). High trade value and continuous chewing were recorded but nothing measured what people gave up for the plant, and pituri was chewed with alkaline ash, which puts it under Cor's purity and speed line. It stays in the atlas."},
        {"citation": "Hser 2007",
         "title": "Predicting long-term stable recovery from heroin addiction: findings from a 33-year follow-up study",
         "reason": "Filed against DC3. The sentence of Cor: \"What the person comes back to decides, namely people who know them and rely on each other, and a role among them.\" Psychological distress and belief that one can stay off both rest on the people around the man; the abstract does not say where either came from, and its two social measures (a spouse who uses, support from people who do not) are thin measures of who a man has around him, so it does not test the sentence. Which ethnic group did better is not given. It stays in the atlas."},
        {"citation": "Volkow et al. 2001",
         "title": "Loss of dopamine transporters in methamphetamine abusers recovers with protracted abstinence",
         "reason": "Refiled on 21 Nov 2026 (one standard). Twelve people, relapse assumed from dropping out, heavier earlier use could explain both the scan and the dropout, and nothing about what they came back to was measured. It stays in the atlas."},
        {"citation": "Sacerdote 2007",
         "title": "How large are the effects from changes in family environment? A study of Korean American adoptees",
         "reason": "Refiled on 21 Nov 2026 (one standard). It measured schooling and drinking rather than how a person feels, and a 14 percent share for schooling fits Cor's line. It stays in the atlas."},
        {"citation": "Kendler et al. 2015",
         "title": "Family environment and the malleability of cognitive ability: a Swedish national home-reared and adopted-away cosibling control study",
         "reason": "Refiled on 21 Nov 2026 (one standard). It measured an IQ score at 18 to 20, not how a person feels, so it does not test the sentence. It stays in the atlas."},
        {"citation": "Kendler et al. 2020",
         "title": "The rearing environment and risk for major depression: a Swedish national high-risk home-reared and adopted-away co-sibling control study (one record of this study; another record of it stays counted)",
         "reason": "Refiled on 21 Nov 2026 (one standard). The benefit vanished when the adoptive home later held a depressed parent, a death or a divorce, which fits Cor's sentence that the world a person lives in now does the work. It stays in the atlas."},
        {"citation": "Fraley 2002",
         "title": "Attachment stability from infancy to adulthood: meta-analysis and dynamic modeling of developmental mechanisms",
         "reason": "Refiled on 21 Nov 2026 (one standard). The earlier and smaller meta-analysis is superseded on long intervals by Pinquart 2013, which Cor holds (ext 2893). It stays in the atlas."},
        {"citation": "Turkheimer et al. 2003",
         "title": "Socioeconomic status modifies heritability of IQ in young children",
         "reason": "Refiled on 21 Nov 2026 (one standard). It measured IQ in 7-year-olds still living in that home, not how adults feel, and a larger meta-analysis found the pattern only in the US. It stays in the atlas."},
        {"citation": "Pole 2007",
         "title": "The psychophysiology of posttraumatic stress disorder: a meta-analysis",
         "reason": "Refiled on 21 Nov 2026 (one standard). It is about adults after mostly adult events rather than childhood, and a raised alarm after a threat fits DA7's own statement that the organism responds to the conditions it is in, at every age. It stays in the atlas."},
        # One standard, 22 Nov 2026: Rat Park settled by an independent repeat now in Cor (fixlog/2026-11-21-one-standard.md, step 10)
        {"citation": "Petrie 1996",
         "title": "Environment is not the most important variable in determining oral morphine consumption in Wistar rats",
         "reason": "Refiled on 22 Nov 2026 (one standard). An independent laboratory repeated the test with both sexes and a reversal of housing and found isolated rats drank more morphine, and an hour a day of contact removed the difference (Raz and Berger 2010, ext 5123); Petrie's two small studies are outweighed. It stays in the atlas."},
        # Bulk refile after the triage of 21 Nov 2026 (cor-needs/objections/triage/refile_plan.json): generated, one line per work and sort
        {"citation": "Anthony 2020",
         "title": "Partisan Intoxication or Policy Voting?",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (EEA-SOC-19), the study measured something else. It stays in the atlas."},
        {"citation": "Bauducco et al. 2024",
         "title": "A bidirectional model of sleep and technology use: A theoretical review of How much, for whom, and which mechanisms",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M7), the study measured something else. It stays in the atlas."},
        {"citation": "Baxter et al. 2019",
         "title": "Effects of Housing First approaches on health and well-being of adults who are homeless or at risk of homelessness: systematic review and meta-analysis of randomised controlled trials",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology (2 records)",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3), the study measured something else. It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3, EEA baseline rows), the study measured something else. It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P2, C2, M2), the study measured something else. It stays in the atlas."},
        {"citation": "Boyd and Richerson 2022",
         "title": "Large-scale cooperation in small-scale foraging societies",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M11), the study measured something else. It stays in the atlas."},
        {"citation": "Buller 2009",
         "title": "Four Fallacies of Pop Evolutionary Psychology (2 records)",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3), the study measured something else. It stays in the atlas."},
        {"citation": "Burke et al. 2017",
         "title": "Specific 50-kHz vocalizations are tightly linked to particular types of behavior in juvenile rats anticipating play",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (finding 520), the study measured something else. It stays in the atlas."},
        {"citation": "Burke et al. 2022",
         "title": "Who's laughing? Play, tickling and ultrasonic vocalizations in rats",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (finding 520), the study measured something else. It stays in the atlas."},
        {"citation": "Cuthbert 2014",
         "title": "The RDoC framework: facilitating transition from ICD/DSM to dimensional approaches that integrate neuroscience and psychopathology (3 records)",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1), the study measured something else. It stays in the atlas."},
        {"citation": "DeFulio and Silverman 2011",
         "title": "Employment-based abstinence reinforcement as a maintenance intervention for the treatment of cocaine dependence: post-intervention outcomes",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Ghibellini and Meier 2025",
         "title": "Interruption, recall and resumption: a meta-analysis of the Zeigarnik and Ovsiankina effects",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA4), the study measured something else. It stays in the atlas."},
        {"citation": "Goff et al. 2017",
         "title": "The long-term effects of antipsychotic medication on clinical course in schizophrenia",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (A2), the study measured something else. It stays in the atlas."},
        {"citation": "Gould and Lewontin 1979",
         "title": "The spandrels of San Marco and the Panglossian paradigm: a critique of the adaptationist programme",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P1, P2), the study measured something else. It stays in the atlas."},
        {"citation": "Groh et al. 2017",
         "title": "Attachment in the early life course: meta-analytic evidence for its role in socioemotional development",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA7), the study measured something else. It stays in the atlas."},
        {"citation": "Heath et al. 2014",
         "title": "Does one hour of bright or short-wavelength filtered tablet screenlight have a meaningful effect on adolescents' pre-bedtime alertness, sleep, and daytime functioning?",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M7), the study measured something else. It stays in the atlas."},
        {"citation": "Heilig et al. 2021",
         "title": "Addiction as a brain disease revised: why it still matters, and the need for consilience",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Heyes 2019",
         "title": "Pr\u00e9cis of Cognitive Gadgets: The Cultural Evolution of Thinking",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M11, M4), the study measured something else. It stays in the atlas."},
        {"citation": "Heyes 2019",
         "title": "Pr\u00e9cis of Cognitive Gadgets: The Cultural Evolution of Thinking",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3), the study measured something else. It stays in the atlas."},
        {"citation": "Jami et al. 2021",
         "title": "Parental characteristics and offspring mental health and related outcomes: a systematic review of genetically informative literature",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA7), the study measured something else. It stays in the atlas."},
        {"citation": "Knealing et al. 2006",
         "title": "A randomized controlled trial of the therapeutic workplace for community methadone patients: a partial failure to engage",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Koenen et al. 2017",
         "title": "Posttraumatic stress disorder in the World Mental Health Surveys",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA7), the study measured something else. It stays in the atlas."},
        {"citation": "Kohut et al. 2017",
         "title": "Perceived effects of pornography on the couple relationship: initial findings of open-ended, participant-informed, \"bottom-up\" research",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (EEA-MATE-08), the study measured something else. It stays in the atlas."},
        {"citation": "Lembke 2012",
         "title": "Time to abandon the self-medication hypothesis in patients with psychiatric disorders",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Lysaker et al. 2018",
         "title": "Insight in schizophrenia spectrum disorders: relationship with behavior, mood and perceived quality of life, underlying causes and emerging treatments",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1, OF2), the study measured something else. It stays in the atlas."},
        {"citation": "Madsen et al. 2017",
         "title": "Job strain as a risk factor for clinical depression: systematic review and meta-analysis with additional individual participant data",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M6), the study measured something else. It stays in the atlas."},
        {"citation": "Maples et al. 2024",
         "title": "Loneliness and suicide mitigation for students using GPT3-enabled chatbots",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M3), the study measured something else. It stays in the atlas."},
        {"citation": "Marshall et al. 2005",
         "title": "Association between duration of untreated psychosis and outcome in cohorts of first-episode patients: a systematic review",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1), the study measured something else. It stays in the atlas."},
        {"citation": "Maung 2024",
         "title": "The matching problem for evolutionary psychiatry",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (OF2, DA1), the study measured something else. It stays in the atlas."},
        {"citation": "Mitricheva et al. 2019",
         "title": "Neural substrates of sexual arousal are not sex dependent",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M14), the study measured something else. It stays in the atlas."},
        {"citation": "Narvaez et al. 2022",
         "title": "Evolving evolutionary psychology",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3, P1), the study measured something else. It stays in the atlas."},
        {"citation": "Negrete 1978",
         "title": "Coca Leaf Chewing: a Public Health Assessment",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA4), the study measured something else. It stays in the atlas."},
        {"citation": "Nguyen et al. 2017",
         "title": "Solitude as an approach to affective self-regulation",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M3), the study measured something else. It stays in the atlas."},
        {"citation": "Nowak et al. 2010",
         "title": "The evolution of eusociality",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P1), the study measured something else. It stays in the atlas."},
        {"citation": "Odermatt and Stutzer 2015",
         "title": "Smoking bans, cigarette prices and life satisfaction",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Penttil\u00e4 et al. 2014",
         "title": "Duration of untreated psychosis as predictor of long-term outcome in schizophrenia: systematic review and meta-analysis",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1, DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Peters et al. 2022",
         "title": "Emotional blunting with bupropion and serotonin reuptake inhibitors in three randomized controlled trials for acute major depressive disorder",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (A2), the study measured something else. It stays in the atlas."},
        {"citation": "Pietraszewski and Wertz 2022",
         "title": "Why Evolutionary Psychology Should Abandon Modularity",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3, DA8), the study measured something else. It stays in the atlas."},
        {"citation": "Pilling et al. 2026",
         "title": "Open Dialogue versus treatment as usual for adults presenting in crisis to mental health services in England (the ODDESSI Trial): a multisite cluster-randomised trial",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Prause et al. 2015",
         "title": "Modulation of late positive potentials by sexual images in problem users and controls inconsistent with \"porn addiction\"",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M14), the study measured something else. It stays in the atlas."},
        {"citation": "Reichenberg et al. 2010",
         "title": "Static and dynamic cognitive deficits in childhood preceding adult schizophrenia: a 30-year study",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1, OF2), the study measured something else. It stays in the atlas."},
        {"citation": "Reuben et al. 2016",
         "title": "Lest we forget: comparing retrospective and prospective assessments of adverse childhood experiences in the prediction of adult health",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA7), the study measured something else. It stays in the atlas."},
        {"citation": "Robertson et al. 2023",
         "title": "Negativity drives online news consumption",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M1), the study measured something else. It stays in the atlas."},
        {"citation": "Rueda et al. 2012",
         "title": "Association of Returning to Work With Better Health in Working-Aged Adults: A Systematic Review",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Ruhm 2019",
         "title": "Drivers of the fatal drug epidemic",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Sacerdote 2007",
         "title": "How large are the effects from changes in family environment? A study of Korean American adoptees",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA7), the study measured something else. It stays in the atlas."},
        {"citation": "Silverman et al. 2007",
         "title": "A randomized trial of employment-based reinforcement of cocaine abstinence in injection drug users",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Smith 2020",
         "title": "Is Evolutionary Psychology Possible?",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P2), the study measured something else. It stays in the atlas."},
        {"citation": "Smith et al. 2006",
         "title": "Therapeutic communities for substance related disorder",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Soffia et al. 2022",
         "title": "Alienation Is Not 'Bullshit': An Empirical Critique of Graeber's Theory of BS Jobs",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (EEA-SUBS-02), the study measured something else. It stays in the atlas."},
        {"citation": "Stormezand et al. 2021",
         "title": "No evidence for decreased D2/3 receptor availability and frontal hypoperfusion in subjects with compulsive pornography use",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M14), the study measured something else. It stays in the atlas."},
        {"citation": "Stroud et al. 2011",
         "title": "Severe and nonsevere events in first onsets versus recurrences of depression: evidence for stress sensitization",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DA1), the study measured something else. It stays in the atlas."},
        {"citation": "Waiblinger and Konig 2007",
         "title": "Housing and husbandry conditions affect stereotypic behaviour in laboratory gerbils",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (P3), the study measured something else. It stays in the atlas."},
        {"citation": "Yemiscigil et al. 2021",
         "title": "The Effects of Retirement on Sense of Purpose in Life: Crisis or Opportunity?",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (DC3), the study measured something else. It stays in the atlas."},
        {"citation": "Zefferman and Mathew 2021",
         "title": "Combat stress in a small-scale society suggests divergent evolutionary roots for posttraumatic stress disorder symptoms",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M1), the study measured something else. It stays in the atlas."},
        {"citation": "Zwirner and Raihani 2020",
         "title": "Neighbourhood wealth, not urbanicity, predicts prosociality towards strangers",
         "reason": "Set aside on 21 Nov 2026. Held against Cor's own text (M11), the study measured something else. It stays in the atlas."},
        {"citation": "Altman 2011",
         "title": "A Genealogy of 'Demand Sharing': From pure anthropology to public policy",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-SOC-20). It stays in the atlas."},
        {"citation": "Bisson et al. 2013",
         "title": "Psychological therapies for chronic post-traumatic stress disorder (PTSD) in adults",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2, DA7). It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Bolhuis et al. 2011",
         "title": "Darwin in Mind: New Opportunities for Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P3). It stays in the atlas."},
        {"citation": "Brown et al. 2009",
         "title": "Bateman's principles and human sex roles",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-MATE-06). It stays in the atlas."},
        {"citation": "Br\u00fcne 2016",
         "title": "Borderline Personality Disorder: Why 'fast and furious'?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA7). It stays in the atlas."},
        {"citation": "Buller 2009",
         "title": "Four Fallacies of Pop Evolutionary Psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA7, P3). It stays in the atlas."},
        {"citation": "Chauvet et al. 2009",
         "title": "Environmental enrichment reduces cocaine seeking and reinstatement induced by cues and stress but not by cocaine",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Clubb and Mason 2007",
         "title": "Natural behavioural biology as a risk factor in carnivore welfare: How analysing species differences could help zoos improve enclosures",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (page line, not Cor). It stays in the atlas."},
        {"citation": "Costello et al. 2006",
         "title": "Is there an epidemic of child or adolescent depression?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (none in Cor text (filed P3)). It stays in the atlas."},
        {"citation": "Cui et al. 2025",
         "title": "Sex differences in prevalence and clinical correlates of subclinical hypothyroidism in Chinese patients with first-episode untreated major depressive disorder",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF2, DA1). It stays in the atlas."},
        {"citation": "D'Onofrio et al. 2007",
         "title": "A children of twins study of parental divorce and offspring psychopathology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA7). It stays in the atlas."},
        {"citation": "Dalmau et al. 2007",
         "title": "Paraneoplastic anti-N-methyl-D-aspartate receptor encephalitis associated with ovarian teratoma",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Dalmau et al. 2008",
         "title": "Anti-NMDA-receptor encephalitis: case series and analysis of the effects of antibodies",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Ducci and Goldman 2012",
         "title": "The genetic basis of addictive disorders",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Eastwick et al. 2014",
         "title": "The predictive validity of ideal partner preferences: A review and meta-analysis",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-MATE-06). It stays in the atlas."},
        {"citation": "Foley 1995",
         "title": "The adaptive legacy of human evolution: A search for the environment of evolutionary adaptedness",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P3). It stays in the atlas."},
        {"citation": "Foley 1996",
         "title": "An evolutionary and chronological framework for human social behaviour",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P3). It stays in the atlas."},
        {"citation": "Foley 1996",
         "title": "An evolutionary and chronological framework for human social behaviour",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P3, G7). It stays in the atlas."},
        {"citation": "Gipson et al. 2011",
         "title": "Effect of environmental enrichment on escalation of cocaine self-administration in rats",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA4). It stays in the atlas."},
        {"citation": "Goadsby et al. 2017",
         "title": "Pathophysiology of migraine: a disorder of sensory processing",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10, DA1). It stays in the atlas."},
        {"citation": "Goadsby et al. 2017",
         "title": "Pathophysiology of migraine: a disorder of sensory processing",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF2, DA1). It stays in the atlas."},
        {"citation": "Gottlieb et al. 2013",
         "title": "Risk factors for stereotypic behavior and self-biting in rhesus macaques (Macaca mulatta): animal's history, current environment, and personality",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-CARE-02). It stays in the atlas."},
        {"citation": "Gould and Lewontin 1979",
         "title": "The spandrels of San Marco and the Panglossian paradigm: a critique of the adaptationist programme",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2, DA1, OF2). It stays in the atlas."},
        {"citation": "Gould and Lewontin 1979",
         "title": "The spandrels of San Marco and the Panglossian paradigm: a critique of the adaptationist programme",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P3, DA4). It stays in the atlas."},
        {"citation": "Gould and Lewontin 1979",
         "title": "The spandrels of San Marco and the Panglossian paradigm: a critique of the adaptationist programme",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2, DA1). It stays in the atlas."},
        {"citation": "Grimm et al. 2001",
         "title": "Incubation of cocaine craving after withdrawal",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Gurven et al. 2013",
         "title": "Physical activity and modernization among Bolivian Amerindians",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-SUBS-01). It stays in the atlas."},
        {"citation": "Hadjikhani et al. 2001",
         "title": "Mechanisms of migraine aura revealed by functional MRI in human visual cortex",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF2, DA1). It stays in the atlas."},
        {"citation": "Hall et al. 1978",
         "title": "Physical illness presenting as psychiatric disease",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Hall et al. 1980",
         "title": "Physical illness manifesting as psychiatric disease. II. Analysis of a state hospital inpatient population",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Harlow 1958",
         "title": "The Nature of Love",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (M3). It stays in the atlas."},
        {"citation": "Hautakangas et al. 2022",
         "title": "Genome-wide analysis of 102,084 migraine cases identifies 123 risk loci and subtype-specific risk alleles",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10, OF2). It stays in the atlas."},
        {"citation": "Hawkes and O'Connell 1981",
         "title": "Affluent hunters? Some comments in light of the Alyawara case",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-SUBS-04). It stays in the atlas."},
        {"citation": "Headache 2018",
         "title": "The International Classification of Headache Disorders, 3rd edition",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1). It stays in the atlas."},
        {"citation": "Henneman et al. 1994",
         "title": "Prospective evaluation of emergency department medical clearance",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Henriksen et al. 2016",
         "title": "Blue-blocking glasses as additive treatment for mania: a randomized placebo-controlled trial",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1408). It stays in the atlas."},
        {"citation": "Hughes and Stevens 2010",
         "title": "What can we learn from the Portuguese decriminalization of illicit drugs?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Johnson et al. 2000",
         "title": "Increases in manic symptoms after life events involving goal attainment",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1390). It stays in the atlas."},
        {"citation": "Johnson et al. 2008",
         "title": "Life events as predictors of mania and depression in bipolar I disorder",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1392). It stays in the atlas."},
        {"citation": "Johnson et al. 2012",
         "title": "The dominance behavioral system and psychopathology: evidence from self-report, observational, and biological studies",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1395). It stays in the atlas."},
        {"citation": "Kapur et al. 2012",
         "title": "Why has it taken so long for biological psychiatry to develop clinical tests and what to do about it?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1). It stays in the atlas."},
        {"citation": "Kearney et al. 2022",
         "title": "The puzzle of falling US birth rates since the Great Recession",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-MATE-05). It stays in the atlas."},
        {"citation": "Kendler 2012",
         "title": "The dappled nature of causes of psychiatric illness: replacing the organic-functional/hardware-software dichotomy with empirically based pluralism",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1). It stays in the atlas."},
        {"citation": "Kendler 2012",
         "title": "The dappled nature of causes of psychiatric illness: replacing the organic-functional/hardware-software dichotomy with empirically based pluralism",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, DA10). It stays in the atlas."},
        {"citation": "Kendler 2012",
         "title": "The dappled nature of causes of psychiatric illness: replacing the organic-functional/hardware-software dichotomy with empirically based pluralism",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, DA3). It stays in the atlas."},
        {"citation": "Kendler and Gardner 2010",
         "title": "Dependent stressful life events and prior depressive episodes in the prediction of major depression: the problem of causal inference in psychiatric epidemiology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10, OF2). It stays in the atlas."},
        {"citation": "Kendler and Gardner 2016",
         "title": "Depressive vulnerability, stressful life events and episode onset of major depression: a longitudinal model",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10, DA3). It stays in the atlas."},
        {"citation": "Kendler and Gardner 2016",
         "title": "Depressive vulnerability, stressful life events and episode onset of major depression: a longitudinal model",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA3). It stays in the atlas."},
        {"citation": "Kendler et al. 1999",
         "title": "Causal relationship between stressful life events and the onset of major depression",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Kendler et al. 2000",
         "title": "Stressful life events and previous episodes in the etiology of major depression in women: an evaluation of the \"kindling\" hypothesis",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA3). It stays in the atlas."},
        {"citation": "Kendler et al. 2001",
         "title": "Genetic risk, number of previous depressive episodes, and stressful life events in predicting onset of major depression",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Kendler et al. 2003",
         "title": "Specificity of genetic and environmental risk factors for use and abuse/dependence of cannabis, cocaine, hallucinogens, sedatives, stimulants, and opiates in male twins",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Koob and Le 2001",
         "title": "Drug addiction, dysregulation of reward, and allostasis",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Kosten and Baxter 2019",
         "title": "Review article: Effective management of opioid withdrawal symptoms: A gateway to opioid dependence treatment",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Kreek et al. 2005",
         "title": "Genetic influences on impulsivity, risk taking, stress responsivity and vulnerability to drug abuse and addiction",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Leshner 1997",
         "title": "Addiction is a brain disease, and it matters",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Lewis et al. 2020",
         "title": "Psychological therapies for post-traumatic stress disorder in adults: systematic review and meta-analysis (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Li et al. 2003",
         "title": "A meta-analysis of estimated genetic and environmental effects on smoking behavior in male and female adult twins",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Lichtenstein et al. 2009",
         "title": "Common genetic determinants of schizophrenia and bipolar disorder in Swedish families: a population-based study",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Loh et al. 2019",
         "title": "Association between subclinical hypothyroidism and depression: an updated systematic review and meta-analysis",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF2, DA1). It stays in the atlas."},
        {"citation": "Mason and Latham 2004",
         "title": "Can't stop, won't stop: is stereotypy a reliable animal welfare indicator?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF2). It stays in the atlas."},
        {"citation": "Maung 2024",
         "title": "The matching problem for evolutionary psychiatry",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1). It stays in the atlas."},
        {"citation": "Maung 2024",
         "title": "The matching problem for evolutionary psychiatry",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, P3). It stays in the atlas."},
        {"citation": "Maung 2024",
         "title": "The matching problem for evolutionary psychiatry",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, C13). It stays in the atlas."},
        {"citation": "Maurizio 2025",
         "title": "Darwin's \"Horrid\" Doubt Revisited: A Critical Reassessment of Evolutionary Arguments against Truth",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (OF1). It stays in the atlas."},
        {"citation": "Mavranezouli et al. 2020",
         "title": "Psychological treatments for post-traumatic stress disorder in adults: a network meta-analysis (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Milton 2000",
         "title": "Hunter-gatherer diets: a different perspective",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-DIET-01). It stays in the atlas."},
        {"citation": "Monroe and Harkness 2005",
         "title": "Life stress, the \"kindling\" hypothesis, and the recurrence of depression: considerations from a life stress perspective",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA3). It stays in the atlas."},
        {"citation": "Morriss et al. 2007",
         "title": "Interventions for helping people recognise early signs of recurrence in bipolar disorder",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1494). It stays in the atlas."},
        {"citation": "Mullins et al. 2021",
         "title": "Genome-wide association study of more than 40,000 bipolar disorder cases provides new insights into the underlying biology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Narvaez et al. 2022",
         "title": "Evolving evolutionary psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2, DA7). It stays in the atlas."},
        {"citation": "Narvaez et al. 2022",
         "title": "Evolving evolutionary psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10, DA7). It stays in the atlas."},
        {"citation": "Narvaez et al. 2022",
         "title": "Evolving evolutionary psychology",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2). It stays in the atlas."},
        {"citation": "Northover et al. 2017",
         "title": "Artificial surveillance cues do not increase generosity: two meta-analyses",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-SOC-09). It stays in the atlas."},
        {"citation": "Perry 2017",
         "title": "Does viewing pornography reduce marital quality over time? Evidence from longitudinal data",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-MATE-08). It stays in the atlas."},
        {"citation": "Pietraszewski and Wertz 2022",
         "title": "Why Evolutionary Psychology Should Abandon Modularity (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (P2). It stays in the atlas."},
        {"citation": "Qato et al. 2018",
         "title": "Prevalence of Prescription Medications With Depression as a Potential Adverse Effect Among Adults in the United States",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1, OF2). It stays in the atlas."},
        {"citation": "Robinson and Berridge 1993",
         "title": "The neural basis of drug craving: an incentive-sensitization theory of addiction",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DC3). It stays in the atlas."},
        {"citation": "Rosbash 2009",
         "title": "The implications of multiple circadian clock origins",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (M7). It stays in the atlas."},
        {"citation": "Ross et al. 2023",
         "title": "Reproductive inequality in humans and other mammals",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (EEA-MATE-03). It stays in the atlas."},
        {"citation": "Smith et al. 2022",
         "title": "Contrafreeloading in kea (Nestor notabilis) in comparison to Grey parrots (Psittacus erithacus)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (M2). It stays in the atlas."},
        {"citation": "Steffen et al. 2020",
         "title": "Mental and somatic comorbidity of depression: a comprehensive cross-sectional analysis of 202 diagnosis groups using German nationwide ambulatory claims data",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA1). It stays in the atlas."},
        {"citation": "Stroud et al. 2008",
         "title": "The relationship between stress and depression in first onsets versus recurrences: a meta-analytic review",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA3). It stays in the atlas."},
        {"citation": "Ulrichsen et al. 2026",
         "title": "Sleep fluctuations precede self-reported mood changes in bipolar disorder: results from the BipoSense study",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (finding 1376). It stays in the atlas."},
        {"citation": "Verhulst et al. 2015",
         "title": "The heritability of alcohol use disorders: a meta-analysis of twin and adoption studies",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Verweij et al. 2010",
         "title": "Genetic and environmental influences on cannabis use initiation and problematic use: a meta-analysis of twin studies",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (DA10). It stays in the atlas."},
        {"citation": "Wechsler 1991",
         "title": "Stereotypies in polar bears",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (page line, not Cor). It stays in the atlas."},
        {"citation": "de et al. 2008",
         "title": "On the rewarding nature of appetitive feeding behaviour in pigs (Sus scrofa): Do domesticated pigs contrafreeload?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text holds what this study found (page line, not Cor). It stays in the atlas."},
        {"citation": "Adolph et al. 2014",
         "title": "Fear of Heights in Infants?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Bhargava et al. 2014",
         "title": "A Reassessment of the Defense of Parenthood",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Bigg et al. 1990",
         "title": "Social organization and genealogy of resident killer whales (Orcinus orca) in the coastal waters of British Columbia and Washington State",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Bolnick et al. 2016",
         "title": "Intruder colour and light environment jointly determine how nesting male stickleback respond to simulated territorial intrusions",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Burbank 1987",
         "title": "Female aggression in cross-cultural perspective",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "DeScioli and Kurzban 2009",
         "title": "The Alliance Hypothesis for Human Friendship",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "EFSA et al. 2022",
         "title": "Welfare of pigs on farm",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "EFSA et al. 2025",
         "title": "Welfare of American mink, red and Arctic foxes, raccoon dog and chinchilla kept for fur production",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Eigenbrodt et al. 2021",
         "title": "Diagnosis and management of migraine in ten steps",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Esaki et al. 2020",
         "title": "A double-blind, randomized, placebo-controlled trial of adjunctive blue-blocking glasses for the treatment of sleep and circadian rhythm in patients with bipolar disorder",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Evans et al. 2005",
         "title": "Familiality of temperament in bipolar disorder: support for a genetic spectrum",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Freeman et al. 2019",
         "title": "Open Dialogue: a review of the evidence",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Gaskins and Hungerford 2014",
         "title": "Nonmedical factors associated with feather picking in pet psittacine birds",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Glowacki and Lew-Levy 2022",
         "title": "How small-scale societies achieve large-scale cooperation",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Goodwin 1994",
         "title": "Recurrence of mania after lithium withdrawal. Implications for the use of lithium in the treatment of bipolar affective disorder",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Gordon et al. 2008",
         "title": "Strong postcranial size dimorphism in Australopithecus afarensis: results from two new resampling methods for multivariate data sets with missing data",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Grubbs and Gola 2019",
         "title": "Is pornography use related to erectile functioning? Results from cross-sectional and latent growth curve analyses",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Habenicht et al. 2022",
         "title": "Characterization of a Jumping Stereotypy in Gerbils (Meriones unguiculatus) and Assessment of Opaque Tubing Enrichment on Stereotypies and Breeding",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Hawks et al. 2007",
         "title": "Recent acceleration of human adaptive evolution (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Hawks et al. 2007",
         "title": "Recent acceleration of human adaptive evolution",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Headache 2018",
         "title": "The International Classification of Headache Disorders, 3rd edition",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Hewlett et al. 2000",
         "title": "Parental investment strategies among Aka foragers, Ngandu farmers, and Euro-American urban-industrialists",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Hser et al. 2001",
         "title": "A 33-year follow-up of narcotics addicts",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Iob et al. 2023",
         "title": "Testing the causal relationships of physical activity and sedentary behaviour with mental health and substance use disorders: a Mendelian randomisation study",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Kempenaers et al. 2010",
         "title": "Artificial Night Lighting Affects Dawn Song, Extra-Pair Siring Success, and Lay Date in Songbirds",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Landripet and \u0160tulhofer 2015",
         "title": "Is pornography use associated with sexual difficulties and dysfunctions among younger heterosexual men?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Lewczuk et al. 2023",
         "title": "The Relation of Sexual Attitudes to Hypersexuality and Problematic Pornography Use",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Mehr et al. 2021",
         "title": "Origins of music in credible signaling",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Mellor et al. 2021",
         "title": "Nature calls: intelligence and natural foraging style predict poor welfare in captive parrots",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Olsson and Keeling 2005",
         "title": "Why in earth? Dustbathing behaviour in jungle and domestic fowl reviewed from a Tinbergian and animal welfare perspective",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Perry et al. 1999",
         "title": "Randomised controlled trial of efficacy of teaching patients with bipolar disorder to identify early symptoms of relapse and obtain treatment",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Pinker 1997",
         "title": "How the Mind Works",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Raap et al. 2018",
         "title": "Cavities shield birds from effects of artificial light at night on sleep",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Rietveld-Piepers 1987",
         "title": "The development of egg-laying behaviour and nest-site selection in a strain of white laying hens",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Rissel et al. 2017",
         "title": "A Profile of Pornography Users in Australia: Findings From the Second Australian Study of Health and Relationships",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Rowland 1982",
         "title": "The effects of male nuptial coloration on stickleback aggression: a reexamination",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Rowland and Sevenster 1985",
         "title": "Sign stimuli in the threespine stickleback (Gasterosteus aculeatus): a re-examination and extension of some classic experiments",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Russell et al. 2023",
         "title": "Use of insomnia treatments and discussions about sleep with health professionals among Australian adults with mental health conditions",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Silk 2003",
         "title": "Cooperation without Counting: The Puzzle of Friendship",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Smits et al. 2017",
         "title": "Subtypes of borderline personality disorder patients: a cluster-analytic approach",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Sogawa et al. 2025",
         "title": "Three-spined sticklebacks recognize familiar individuals by facial recognition",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Statham et al. 2011",
         "title": "A longitudinal study of the effects of providing straw at different stages of life on tail-biting and other behaviour in commercially housed pigs",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Taylor et al. 2010",
         "title": "Tail-biting: a new perspective",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Tooby and Cosmides 1996",
         "title": "Friendship and the Banker's Paradox: Other Pathways to the Evolution of Adaptations for Altruism",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Ulgezen et al. 2019",
         "title": "The preference and costs of sleeping under light at night in forest and urban great tits",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Vinke et al. 2006",
         "title": "Anticipatory behaviour and stereotypical behaviour in farmed mink (Mustela vison) in the presence, absence and after the removal of swimming water",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Vinke et al. 2008",
         "title": "To swim or not to swim: an interpretation of farmed mink's motivation for a water bath (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Widowski and Duncan 2000",
         "title": "Working for a dustbath: are hens increasing pleasure rather than reducing suffering?",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Wikstr\u00f6m et al. 2023",
         "title": "Prevalence and characteristics of unipolar mania in a low-income country setting: population-based data from the Butajira cohort, rural Ethiopia",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Wood et al. 2021",
         "title": "Gendered movement ecology and landscape use in Hadza hunter-gatherers",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Zanarini et al. 2012",
         "title": "Attainment and Stability of Sustained Symptomatic Remission and Recovery Among Patients With Borderline Personality Disorder and Axis II Comparison Subjects: A 16-Year Prospective Follow-Up Study",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Zimmerman 1999",
         "title": "\"Say what?\" Vocalisation as an indicator of welfare in the domestic laying hen",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "de et al. 2015",
         "title": "Effects of nocturnal illumination on life-history decisions and fitness in two wild songbird species",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "de et al. 2016",
         "title": "Do Wild Great Tits Avoid Exposure to Light at Night? (2 records)",
         "reason": "Set aside on 21 Nov 2026. Cor's own text makes no claim this study bears on. It stays in the atlas."},
        {"citation": "Antze and Koper 2018",
         "title": "Noisy anthropogenic infrastructure interferes with alarm responses in Savannah sparrows (Passerculus sandwichensis)",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (P3). It stays in the atlas."},
        {"citation": "Bienvenu et al. 2011",
         "title": "Psychiatric 'diseases' versus behavioral disorders and degree of genetic influence",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (DA10). It stays in the atlas."},
        {"citation": "Chan et al. 2010",
         "title": "Anthropogenic noise affects risk assessment and attention: the distracted prey hypothesis",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (P3). It stays in the atlas."},
        {"citation": "Clark et al. 2018",
         "title": "What is mood? A computational perspective",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (OF2). It stays in the atlas."},
        {"citation": "D'Eath et al. 2014",
         "title": "Injurious tail biting in pigs: how can it be controlled in existing systems without tail docking?",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (P3). It stays in the atlas."},
        {"citation": "EFSA et al. 2022",
         "title": "Welfare of pigs on farm (2 records)",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (P3). It stays in the atlas."},
        {"citation": "Egeland et al. 2026",
         "title": "Explaining Human Psychology Evolutionarily: Recent Criticisms and New Lines of Defense",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (P1). It stays in the atlas."},
        {"citation": "Elkind 1967",
         "title": "Egocentrism in adolescence",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (M5). It stays in the atlas."},
        {"citation": "Finkel et al. 2014",
         "title": "The Suffocation of Marriage: Climbing Mount Maslow Without Enough Oxygen",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (M3). It stays in the atlas."},
        {"citation": "Goodwin 1994",
         "title": "Recurrence of mania after lithium withdrawal. Implications for the use of lithium in the treatment of bipolar affective disorder",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Goodwin 1995",
         "title": "Lithium revisited: a reply",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Harris et al. 2005",
         "title": "The impact of mood stabilizers on bipolar disorder: the 1890s and 1990s compared",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Harrow et al. 1990",
         "title": "Outcome in manic disorders: a naturalistic follow-up study",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Heyes 2019",
         "title": "Pr\u00e9cis of Cognitive Gadgets: The Cultural Evolution of Thinking",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (M3, M2). It stays in the atlas."},
        {"citation": "Kitanishi 1998",
         "title": "Food Sharing among the Aka Hunter-Gatherers in Northeastern Congo",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (EEA-SOC-20). It stays in the atlas."},
        {"citation": "Moncrieff 1995",
         "title": "Lithium revisited. A re-examination of the placebo-controlled trials of lithium prophylaxis in manic-depressive disorder",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Stroud et al. 2011",
         "title": "Severe and nonsevere events in first onsets versus recurrences of depression: evidence for stress sensitization",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (DA3). It stays in the atlas."},
        {"citation": "Tondo and Baldessarini 2020",
         "title": "Discontinuing psychotropic drug treatment",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (A2). It stays in the atlas."},
        {"citation": "Williams et al. 2000",
         "title": "Cyberostracism: effects of being ignored over the Internet",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (M3). It stays in the atlas."},
        {"citation": "van et al. 2013",
         "title": "Efficacy of foraging enrichments to increase foraging time in Grey parrots (Psittacus erithacus erithacus)",
         "reason": "Set aside on 21 Nov 2026. The study supports the reading it was filed against (M3). It stays in the atlas."},
        # FIXES-1212, 12 Dec 2026: refiled from counted challenge (cor-needs/completeness/AUDIT-name-sorting/07-cor-weeded.md).
        {"citation": "Del-Ben et al. 2019",
         "title": "Urbanicity and risk of first-episode psychosis: incidence study in Brazil.",
         "reason": "Filed against a DA1 sentence on psychosis that Cor no longer holds in that form. The sentence of Cor now: \"Cor makes no claim about psychosis beyond the rule: whoever calls it a disease has to show the fault.\" Cor makes no claim this study bears on, and the study did not measure whether any signal got its answer. It stays in the atlas."},
        {"citation": "Endo et al. 2022",
         "title": "Psychotic experiences predict subsequent loneliness among adolescents: A population-based birth cohort study.",
         "reason": "Filed against a DA1 sentence on psychosis that Cor no longer holds in that form. The sentence of Cor now: \"Cor makes no claim about psychosis beyond the rule: whoever calls it a disease has to show the fault.\" Cor makes no claim this study bears on, and the study did not measure whether any signal got its answer. It stays in the atlas."},
        {"citation": "Schwambergová et al. 2023",
         "title": "Pandemic elevates sensitivity to moral disgust but not pathogen disgust",
         "reason": "Filed against DA11. The sentence of Cor: \"Within a topic, size follows the stake\". The stake here was the country's threat level, not each person's own, and disgust was measured as a trait on a questionnaire, so the study does not test the sentence. It stays in the atlas."},
        {"citation": "Carr et al. 2022",
         "title": "The effect of the COVID-19 pandemic on disgust sensitivity in a sample of UK adults",
         "reason": "Filed against DA11. The sentence of Cor: \"Within a topic, size follows the stake\". The stake here was the country's threat level, not each person's own, and disgust was measured as a trait on a questionnaire, so the study does not test the sentence. It stays in the atlas."},
        {"citation": "Stefańczyk et al. 2024",
         "title": "Changes in perceived vulnerability to disease, resilience, and disgust sensitivity during the pandemic: a longitudinal study",
         "reason": "Filed against DA11. The sentence of Cor: \"Within a topic, size follows the stake\". The stake here was the country's threat level, not each person's own, and disgust was measured as a trait on a questionnaire, so the study does not test the sentence. It stays in the atlas."},
        # Step 5C, 16 Dec 2026: the 13 records that stopped being counted challenges (step5c/assembled/HELD.md, item 36).
        {"citation": "Landy and Goodwin 2015",
         "title": "Does Incidental Disgust Amplify Moral Judgment? A Meta-Analytic Review of Experimental Evidence",
         "reason": "No sentence of Cor says that a passing feeling of disgust makes moral judgments harsher. The small effect in 50 studies disappeared after correction for publication bias. It stays in the atlas."},
        {"citation": "Wolffgramm and Heyne 1991",
         "title": "Social behavior, dominance, and social deprivation of rats determine drug choice",
         "reason": "The study measured something else. The rats lived in cages throughout, so it does not show how an animal does back in the surroundings its kind lived in. It stays in the atlas."},
        {"citation": "Balzarini et al. 2017",
         "title": "Does exposure to erotica reduce attraction and love for romantic partners in men? Independent replications of Kenrick, Gutierres, and Goldberg (1989) study 2",
         "reason": "Cor already says what the study found. M14: \"Brief exposure to erotica did not lower men's love or attraction for their partner in three planned replications\". It stays in the atlas."},
        {"citation": "Burton et al. 2021",
         "title": "Reconsidering evidence of moral contagion in online social networks",
         "reason": "Cor already says what the study found. M11 names this re-analysis of six Twitter corpora and its inconsistent prediction, beside the later and larger test that found the effect. It stays in the atlas."},
        {"citation": "St James-Roberts et al. 1995",
         "title": "Supplementary carrying compared with advice to increase responsive parenting as interventions to prevent persistent infant crying",
         "reason": "Cor already says what the study found. M9: \"Extra carrying of an already settled baby shows a split record on crying, lowering it at six weeks in an early trial and making no difference in a larger later study.\" It stays in the atlas."},
        {"citation": "Kroshko et al. 2016",
         "title": "Stereotypic route tracing in captive Carnivora is predicted by species-typical home range sizes and hunting styles",
         "reason": "No sentence of Cor rests on the finding this study went against. That finding, on home range and infant deaths in caged carnivores, is on this page among the findings that did not hold. It stays in the atlas."},
        {"citation": "Sorjonen et al. 2023",
         "title": "Unmasking artifactual links: a reanalysis reveals no direct causal relationship between self-esteem and quality of social relations",
         "reason": "The study measured something else. It re-analyses questionnaire scores from surveys that followed people over time, and shows that such scores cannot settle which of the two comes first. It stays in the atlas."},
        {"citation": "Tavassoli et al. 2011",
         "title": "Psychophysical measures of visual acuity in autism spectrum conditions",
         "reason": "No sentence of Cor rests on the finding this study went against. That finding, on sharper eyesight in autistic people, is on this page among the findings that did not hold. It stays in the atlas."},
        {"citation": "Nummenmaa et al. 2016",
         "title": "Social touch modulates endogenous mu-opioid system activity in humans",
         "reason": "Cor already says what the study found. The row on touch (EEA-TOUCH-03) says the authors took their scans to show less opioid release during a partner's touch, and that they call this unexpected. It stays in the atlas."},
        {"citation": "Peng et al. 2020",
         "title": "Gratitude, indebtedness, and reciprocity: an extended replication of Bartlett & DeSteno (2006)",
         "reason": "Cor already says what the study found. M11: \"receiving help raised gratitude and owing without raising later helping time in a preregistered repeat study of university students, though 90 percent of unhelped controls helped anyway.\" It stays in the atlas."},
        {"citation": "Mayiwar et al. 2026",
         "title": "Revisiting Singularity and Compassion Fade: Replication and extensions of Experiments 1a and 3 in Västfjäll et al. (2014) (2 records)",
         "reason": "No sentence of Cor rests on the findings this study went against. Those findings, on giving more to one child than to several, are on this page among the findings that did not hold. It stays in the atlas."},
    ]
    snapshot["tables"]["challenges_set_aside"] = [scrub_row(c, "challenges_set_aside") for c in set_aside]

    # Scrub like every other table; count is the honest length of what we joined.
    snapshot["tables"]["challenges"] = [scrub_row(c, "challenges") for c in challenges]
    snapshot["counts"]["challenges"] = len(challenges)
    print(f"  - challenges (joined from extractions.source_type='challenge'): "
          f"{len(challenges)} row(s)")

    # Evidence-link counts per mechanism (cheap aggregate for the hero card).
    ev_counts = {}
    for j in snapshot["tables"]["mechanism_evidence"]:
        mc = j.get("mechanism_code")
        if mc:
            ev_counts[mc] = ev_counts.get(mc, 0) + 1
    snapshot["derived"] = {"evidence_counts_by_mechanism": ev_counts}

    # ------------------------------------------------------------------------
    # EEA-BASELINE LAYER ENRICHMENT (build-time JOIN, READ-ONLY) - 2026-06-09.
    #
    # v2_eea_parameters hold, per parameter, the ancestral baseline + modern
    # default + the GAP (delta), hung off mechanisms at L5. We attach each
    # parameter's mechanism_codes (from v2_parameter_mechanism) and its evidence
    # (from v2_parameter_evidence -> v2_extractions; verbatim author_quote fetched
    # here because the light `extractions` projection omits content/quote). We
    # INVENT nothing: a parameter with no evidence link keeps evidence=[] and the
    # UI renders it honestly (it survives on mechanism link + prose alone). The
    # HONESTY fields (evidence_grade, contested, confidence_note) ride along
    # verbatim and the section UI MUST foreground them - single-population figures
    # are illustrative, not constants (see EEA-SECTION-SPEC.md). Mirrors the
    # challenges enrichment above; same scrub_row already applied in the loop.
    # ------------------------------------------------------------------------
    def _count_by(rows, key):
        out = {}
        for r in rows:
            out[r.get(key)] = out.get(r.get(key), 0) + 1
        return out

    eea_params = snapshot["tables"].get("eea_parameters", [])
    pm_rows = snapshot["tables"].get("parameter_mechanism", [])
    pe_rows = snapshot["tables"].get("parameter_evidence", [])
    mech_by_param, ev_by_param = {}, {}
    for r in pm_rows:
        mech_by_param.setdefault(r.get("parameter_code"), []).append(r.get("mechanism_code"))
    for r in pe_rows:
        ev_by_param.setdefault(r.get("parameter_code"), []).append(r)
    # One scoped read for verbatim quotes on the linked extractions.
    ev_ext_ids = sorted({r.get("extraction_id") for r in pe_rows if r.get("extraction_id") is not None})
    quote_by_ext = {}
    if ev_ext_ids:
        ids_csv = ",".join(str(i) for i in ev_ext_ids)
        qrows, _ = fetch("extractions", "select=id,author_quote,evidence_quality,content&order=id&id=in.(" + ids_csv + ")")
        for e in qrows:
            quote_by_ext[e.get("id")] = {
                "author_quote": e.get("author_quote"),
                "evidence_quality": e.get("evidence_quality"),
                "content": (e.get("content") or "")[:280],
            }
    eea_by_mechanism = {}
    for p in eea_params:
        codes = sorted({c for c in mech_by_param.get(p.get("code"), []) if c})
        p["mechanism_codes"] = codes
        p["evidence"] = [
            {"extraction_id": r.get("extraction_id"), "evidence_role": r.get("evidence_role"),
             **quote_by_ext.get(r.get("extraction_id"), {})}
            for r in ev_by_param.get(p.get("code"), [])
        ]
        for mc in codes:
            eea_by_mechanism.setdefault(mc, []).append(p.get("code"))
    snapshot["derived"]["eea_by_mechanism"] = eea_by_mechanism
    snapshot["derived"]["eea_by_domain"] = _count_by(eea_params, "domain")
    snapshot["derived"]["eea_by_grade"] = _count_by([p for p in eea_params if p.get("evidence_grade")], "evidence_grade")  # an empty grade is counted nowhere (1 Dec 2026)
    print(f"  - eea_parameters enriched: {len(eea_params)} params across "
          f"{len(snapshot['derived']['eea_by_domain'])} domain(s), "
          f"{sum(len(p.get('evidence', [])) for p in eea_params)} evidence links")

    # Hyphens-only house rule: normalize em/en dashes across ALL DB-sourced
    # strings before writing, so snapshot.json (and everything baked from it,
    # including the markmap Map and the prerendered pages) is hyphen-only.
    # Closes the hole for every future ingestion, not just today's rows.
    cites = build_references(snapshot)
    snapshot["criticism"] = build_criticism(snapshot, cites)
    snapshot = normalize_dashes_deep(snapshot)

    # Write outputs. snapshot.json is canonical; snapshot-data.js bakes the
    # same data into a window global so the portal needs no runtime fetch
    # (unbreakable: renders on file:// and even if Supabase is unreachable).
    (DATA / "snapshot.json").write_text(
        json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    js_dir = ROOT / "js"
    js_dir.mkdir(exist_ok=True)
    (js_dir / "snapshot-data.js").write_text(
        "/* AUTO-GENERATED by scripts/build-snapshot.py - do not edit by hand. */\n"
        "window.COR_SNAPSHOT = "
        # The background block is for external readers of snapshot.json (decode
        # pages); no portal page needs it, so the per-page bundle leaves it out.
        + json.dumps(_page_bundle(snapshot), ensure_ascii=False)
        + ";\n",
        encoding="utf-8",
    )
    gradient_count = sum(1 for m in snapshot["tables"]["mechanisms"] if m.get("proxy_gradient_parsed"))
    counts_payload = {
        "meta": snapshot["meta"],
        "counts": snapshot["counts"],
        "criticism_counts": (snapshot.get("criticism") or {}).get("counts") or {},
        "gradient_count": gradient_count,
    }
    (js_dir / "counts-data.js").write_text(
        "/* AUTO-GENERATED by scripts/build-snapshot.py - do not edit by hand. */\n"
        "window.COR_COUNTS = " + json.dumps(counts_payload, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    write_corpus(snapshot, cites)
    (DATA / "cleanup-candidates.json").write_text(
        json.dumps({
            "scanned_at": snapshot["meta"]["built_at"],
            "count": len(cleanup_log),
            "items": cleanup_log,
        }, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(f"\n  snapshot.json written ({(DATA / 'snapshot.json').stat().st_size} bytes)")
    print(f"  cleanup-candidates.json: {len(cleanup_log)} artifact(s) flagged")
    for it in cleanup_log:
        print(f"     DATA-CLEANUP: v2_{it['table']}.{it['field']} [{it['code']}] "
              f"{it['artifact_type']}: {it['offending_string'][:80]!r}")

    # Gate-screen sanity: how many gradients are real vs null (must NOT fabricate).
    mechs = snapshot["tables"]["mechanisms"]
    real = sum(1 for m in mechs if m.get("proxy_gradient_parsed"))
    print(f"\n  proxy gradients: {real} present / {len(mechs) - real} null "
          f"(null renders as honest 'not yet derived')")

    # Keep the generated mind map (the Map surface, js/mindmap-data.js) in sync
    # with this fresh snapshot. Loose-coupled via subprocess so a failure here
    # never corrupts the snapshot that was already written above.
    try:
        import subprocess, sys as _sys, os as _os
        _mm = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "build-mindmap.py")
        print("\n  regenerating the mind map from the snapshot ...")
        subprocess.run([_sys.executable, _mm], check=True)
    except Exception as e:
        print(f"  (mind map regen skipped - run scripts/build-mindmap.py manually: {e})")


if __name__ == "__main__":
    main()
