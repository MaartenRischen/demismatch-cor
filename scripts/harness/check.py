#!/usr/bin/env python3
"""The Demismatch harness checker. Reads concepts.json (the one list) and flags, in any text, a core idea in its short
mainstream form, a generic change used as evidence, and the other entries of the list. It is a RATCHET: every hit that
exists today is recorded in baseline.json and has to be worked off; any NEW hit stops the work (exit 1).

Usage:  python3 harness/check.py all | pages | cor | briefs | traits | sources | db | site   (named sets; 'site' runs inside a site repo)
        python3 harness/check.py path <file> [<file> ...] --scope page|cor|brief
        python3 harness/check.py --text "..." --scope page
        add --update-baseline to record the current hits; add --list to print every hit, old and new
An exception in a text is marked in the text itself: write  harness-ok: <reason>  on the same line. It is then listed
in every run, so it stays visible. Import: from check import new_hits_in_text  (used by corfix before a write to Cor)."""
import json, os, re, sys, hashlib, html, glob

HERE = os.path.dirname(os.path.abspath(__file__))
CONCEPTS = json.load(open(os.path.join(HERE, 'concepts.json')))['concepts']
ATTRIB = re.compile(r"\bdiagnos|\blabel|\bcriteria\b|\bthe authors\b|\bso-called\b|\bcalled\b|\bcalls?\b|\bmainstream\b|\bDSM\b|\bICD\b|\bthe (study|review|trial|paper|survey)\b", re.I)
CITE = re.compile(r"\(\d{4}[a-z]?\)|\bdoi\b|\b(19|20)\d{2}\b[^.]{0,120}\b(Journal|Review|Psychiatry|Psychology|Science|Lancet|Proceedings|Bulletin|Medicine|Nature)\b|\bet al\b", re.I)
BAN_CTX = re.compile(r"\b(never|banned?|not|no|wrong|short form|mainstream|instead of|rather than|is not|isn't|prohibit|forbid|do not|don't|flag|shortened)\b", re.I)

def sentences(text):
    out, pos = [], 0
    for m in re.finditer(r"[^.!?\n]+[.!?\n]*", text):
        s = m.group(0)
        if s.strip(): out.append((m.start(), s))
    return out

def hits_in_text(text, scope, path=''):
    """List of dicts: concept, sentence, why, ask."""
    res = []
    # The trap questions that quiz.py pick appends to a brief quote the short forms on purpose: skip that block.
    text = re.sub(r"## Before your work is accepted: eight cases.*?(?=\n## |\Z)", " ", text, flags=re.S)
    text = re.sub(r"[ \t]+", " ", text)
    for c in CONCEPTS:
        if scope not in c['scopes']: continue
        if any(sp in path for sp in c.get('skip_paths', [])): continue
        if 'file_level' in c:
            fl = c['file_level']
            if re.search(fl['if'], text, re.I):
                missing = [r for r in fl['require_all'] if not re.search(r, text, re.I)]
                # Only a scoped marker (e.g. "harness-ok: medication-whole") may waive a file-level rule;
                # an unrelated harness-ok on another line never bypasses medication-whole.
                scoped_ok = re.search(r"harness-ok:\s*" + re.escape(c['id']) + r"\b", text, re.I)
                if missing and not scoped_ok:
                    m = re.search(fl['if'], text, re.I)
                    res.append({'concept': c['id'], 'sentence': '[whole text] ' + text[max(0, m.start() - 60):m.end() + 90].strip(), 'why': c['why'], 'ask': c['ask'] + ' Missing: ' + ' ; '.join(missing)})
            continue
        for pat in c.get('patterns', []):
            for m in re.finditer(pat, text, re.I):
                a = text.rfind('\n', 0, m.start()) + 1; b = text.find('\n', m.end()); b = len(text) if b < 0 else b
                line = text[a:b]
                s0 = max(a, max(text.rfind('. ', 0, m.start()), text.rfind('? ', 0, m.start())) + 1); s1 = text.find('. ', m.end()); s1 = b if s1 < 0 or s1 > b else s1 + 1
                sent = text[s0:s1].strip()
                if 'harness-ok' in line: continue
                near = text[max(0, m.start() - 320):m.end() + 320]
                if c.get('needs_nearby') and re.search(c['needs_nearby'], near, re.I): continue
                # 28 Nov 2026 (OB 5842): a word whose other senses are fine ('band': music, age band, a title) names them in
                # ok_near, matched only within 40 characters; quoted_ok skips the word inside a quotation only.
                if c.get('ok_near') and re.search(c['ok_near'], text[max(0, m.start() - 40):m.end() + 40], re.I): continue
                if c.get('quoted_ok'):
                    bq = text[s0:m.start()]
                    if (bq.count('"') % 2 == 1) or (bq.count('\u201c') > bq.count('\u201d')): continue
                if c.get('attributed_ok'):
                    before = text[s0:m.start()]
                    inquote = (before.count('"') % 2 == 1) or (before.count('\u201c') > before.count('\u201d'))
                    if ATTRIB.search(sent) or inquote or CITE.search(sent): continue   # the source's word, a quotation, or a reference
                q0 = text.rfind('"', a, m.start()); q1 = text.find('"', m.end(), b)
                if q0 >= 0 and q1 >= 0 and BAN_CTX.search(line): continue      # quoted as the thing not to say
                res.append({'concept': c['id'], 'sentence': sent[:300], 'why': c['why'], 'ask': c['ask']})
    seen, out = set(), []
    for h in res:
        k = (h['concept'], h['sentence'])
        if k not in seen: seen.add(k); out.append(h)
    return out

def new_hits_in_text(old, new, scope, path=''):
    """Hits in `new` that are not already in `old` (same concept and sentence). For a write that replaces a text."""
    had = {(h['concept'], re.sub(r'\s+', ' ', h['sentence'])) for h in hits_in_text(old or '', scope, path)}
    return [h for h in hits_in_text(new or '', scope, path) if (h['concept'], re.sub(r'\s+', ' ', h['sentence'])) not in had]

def strip_html(t):
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", t)
    # 25 Nov 2026 (Maarten, 09:16 Bangkok, "yes of course" to: skip study names and web addresses). An entry in a list of
    # sources on a whatreally.is page (<span class="rf">authors (year). title. journal</span>) is somebody else's title,
    # and the page's own address (whatreally.is/self-esteem) is no sentence. Both were read as the project's voice: the
    # sentence split cut a title off from its year, so the reference rule (CITE) never saw it. 18 such hits stopped a
    # commit on 25 Nov 2026 (Open Brain 5589). Everything the project writes itself is checked as before.
    t = re.sub(r'(?is)<span class="rf(?: more)?">.*?</span>', " ", t)
    t = re.sub(r"(?i)</(p|div|li|h[1-6]|tr|td|section|article|br)\s*>|<br\s*/?>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"(?i)\b(?:whatreally\.is|demismatch\.com/decodes)/[a-z0-9-]+", " ", t)

def json_strings(o):
    if isinstance(o, str): yield o
    elif isinstance(o, dict):
        for v in o.values(): yield from json_strings(v)
    elif isinstance(o, list):
        for v in o: yield from json_strings(v)

def read(path):
    raw = open(path, errors='ignore').read()
    if path.endswith(('.html', '.htm')): return strip_html(raw)
    if path.endswith('.json'):
        try: return '\n'.join(s for s in json_strings(json.loads(raw)) if len(s) > 25)
        except Exception: return raw
    return raw

def cor_texts(root):
    p = os.path.join(root, 'Cor Portal v2', 'data', 'snapshot.json')
    if not os.path.exists(p): p = os.path.join(root, 'data', 'snapshot.json')
    if not os.path.exists(p): return []
    T = json.load(open(p))['tables']; out = []
    F = {'foundations': ('statement', 'scope_notes', 'derivation'), 'mechanisms': ('description', 'resolution_conditions', 'mismatch_prediction', 'proxy_gradient', 'eli5'),
         'eea_parameters': ('eea_baseline', 'modern_default', 'gap_statement', 'resolution_unit', 'confidence_note'), 'convergences': ('statement',), 'applications': ('description',)}
    for tab, fields in F.items():
        for r in T.get(tab, []):
            for f in fields:
                if isinstance(r.get(f), str) and r[f].strip(): out.append((f"cor:{tab}:{r.get('code')}:{f}", r[f]))
    return out

def targets(name, root):
    G = lambda *pats: sorted({f for p in pats for f in glob.glob(os.path.join(root, p), recursive=True) if '/dist/' not in f and 'node_modules' not in f and '/_backup' not in f})
    if name == 'site':
        return [('page', f) for f in G('*.html', '10truths/*.html', '*/index.html')]
    if name == 'pages':
        return [('page', f) for f in G('DEMISMATCH COR WEBSITE/*.html', 'DEMISMATCH COR WEBSITE/10truths/*.html',
                                       'DEMISMATCH COR WEBSITE/10truths/decodes/*/index.html', 'DEMISMATCH COR WEBSITE/10truths/decodes/index.html',
                                       'DEMISMATCH COR WEBSITE/10truths/for-ai/index.html',
                                       'whatreally/pages/*.json', 'whatreally/working-copy/index.html')]
    if name == 'briefs':
        return [('brief', f) for f in G('CLAUDE.md', '*/CLAUDE.md', 'BANNED-FRAMINGS.md', 'GRADING-RUBRIC-v2.md', 'cor-needs/*.md', 'cor-needs/growth/*.md', 'cor-needs/objections/*.md',
                                        'cor-needs/objections/triage/RULES.md', 'cor-needs/objections/triage/BRIEF.md', 'cor-app/tier2/_work/*/BRIEF.md', 'cor-app/tier2/GATE.md',
                                        'cor-app/decode-engine/rules.md', 'cor-app/decode-engine/prompts/*.md', 'wyfsb/library/corcheck/brief.md', 'whatreally/README.md',
                                        'harness/CORE.txt', 'captain/terminal-memory/*.md')]
    raise SystemExit('unknown set ' + name)

# Trait pages (decode method version 7, 24 Nov 2026). A page about a trait or a diagnosis says what having more of the
# trait got the person, and only from a Cor record. Page data marks such a page with  traitPage:true  (working copy) or
# "traitPage": true  (whatreally/pages/<slug>.json); its payoff line is the field  payoff . Its ledger
# (whatreally/ledgers/<slug>.md, else claude-web/project-docs/claude/cor-ledger-<slug>.md) has one line
#   Payoff: E1234, EEA-SOC-3        the Cor record(s) the payoff line rests on, or
#   Payoff: Cor holds no record     when the page carries no payoff line (searched, nothing found).
TRAIT_WHY = ("Decode method version 7: a page about a trait or a diagnosis says what having more of the trait got the person, "
             "from a Cor record. A camp scene written from intuition has no standing (2 and 4 Nov 2026).")
TRAIT_ASK = ("Name the Cor record (E... or EEA-...) of the payoff line on the ledger's 'Payoff:' line. A page with no payoff "
             "line needs 'Payoff: Cor holds no record' there, written after Cor was searched.")
TRAIT_REC = re.compile(r"\b(E\d{1,5}|EEA-[A-Z]+-\d+)\b")
TRAIT_NONE = re.compile(r"Cor holds no record", re.I)
TRAIT_LINE = re.compile(r"(?im)^[ \t>*-]*\**payoff\**[ \t]*:(.*)$")

def trait_pages(root):
    """[(slug, rel of the page data, payoff text or '')] for every page whose data has traitPage true."""
    out = []
    wc = os.path.join(root, 'whatreally', 'working-copy', 'index.html')
    if os.path.exists(wc):
        t = open(wc, errors='ignore').read(); i = t.find('const PAGES=')
        for b in (re.split(r'\n\{slug:"', t[i:])[1:] if i >= 0 else []):
            if re.search(r'\btraitPage\s*:\s*true\b', b):
                m = re.search(r'\bpayoff\s*:\s*"((?:[^"\\]|\\.)*)"', b)
                out.append((b.split('"', 1)[0], 'whatreally/working-copy/index.html', m.group(1).strip() if m else ''))
    for f in sorted(glob.glob(os.path.join(root, 'whatreally', 'pages', '*.json'))):
        try: d = json.load(open(f))
        except Exception: continue
        if isinstance(d, dict) and d.get('traitPage') is True:
            out.append((d.get('slug') or os.path.basename(f)[:-5], os.path.relpath(f, root), str(d.get('payoff') or '').strip()))
    return out

def trait_hits(root):
    """[(rel, hit)]: a trait page whose payoff line has no Cor record id in its ledger, or that has no payoff line and
    whose ledger does not say Cor holds no record. No-op where whatreally/ is absent (the copy in the Cor site)."""
    res = []
    for slug, rel, payoff in trait_pages(root):
        led = next((p for p in (os.path.join(root, 'whatreally', 'ledgers', slug + '.md'),
                                os.path.join(root, 'claude-web', 'project-docs', 'claude', 'cor-ledger-' + slug + '.md')) if os.path.exists(p)), None)
        lines = [m.group(1) for m in TRAIT_LINE.finditer(open(led, errors='ignore').read())] if led else []
        if any('harness-ok' in l for l in lines): continue
        if payoff:
            if any(TRAIT_REC.search(l) for l in lines): continue
            why = f"{slug}: payoff line \"{payoff[:120]}\" has no Cor record id on a 'Payoff:' line of " + (os.path.relpath(led, root) if led else 'its ledger (no ledger found)')
        else:
            if any(TRAIT_NONE.search(l) for l in lines): continue
            why = f"{slug}: trait page with no payoff line, and " + (os.path.relpath(led, root) if led else 'no ledger') + " does not say 'Payoff: Cor holds no record'"
        res.append((rel, {'concept': 'trait-payoff', 'sentence': why, 'why': TRAIT_WHY, 'ask': TRAIT_ASK}))
    return res

# Sources before the angle (decode method version 27, 30 Nov 2026). An angle built from memory comes from the model's
# training data, which carries the mainstream reading. A page made with version 27 or later (field  method  in its page
# data) has  whatreally/ledgers/<slug>/sources.md  with at least four instance links and two lines:
#   Saved: 2026-11-29T15:14+07:00          when the instances were saved
#   Angle given: 2026-11-29T15:40+07:00    when the angle was given to Maarten
# The angle must come after the save. A true exception is marked in that file with  harness-ok: <reason> .
SOURCES_FROM = 27
SOURCES_WHY = ("Decode method version 27: the instances are real, saved in a sources file before any angle is given, "
               "and the angle comes after the save (Maarten, 30 Nov 2026: \"the fact that you did that even once diluted the entire project\").")
SOURCES_ASK = ("Save the instances in whatreally/ledgers/<slug>/sources.md with their links, a 'Saved:' line and an 'Angle given:' "
               "line (date, time and offset), the angle after the save. Never write the times after the fact to pass the check.")
SRC_LINK = re.compile(r"https?://\S+")
SRC_SAVED = re.compile(r"(?im)^[ \t>*-]*saved[ \t]*:[ \t]*(\S+)")
SRC_ANGLE = re.compile(r"(?im)^[ \t>*-]*angle given[ \t]*:[ \t]*(\S+)")

def _when(x):
    import datetime
    try: d = datetime.datetime.fromisoformat(x.strip().rstrip('.').replace('Z', '+00:00'))
    except ValueError: return None
    return d if d.tzinfo is not None else None

def method_pages(root):
    """[(slug, rel of the page data, method version as int)] for the decode pages that print a method version."""
    out = []
    for f in sorted(glob.glob(os.path.join(root, 'whatreally', 'pages', '*.json'))):
        try: d = json.load(open(f))
        except Exception: continue
        if not isinstance(d, dict): continue
        m = re.match(r'\s*(\d+)', str(d.get('method') or ''))
        if m: out.append((d.get('slug') or os.path.basename(f)[:-5], os.path.relpath(f, root), int(m.group(1))))
    return out

def sources_hits(root):
    """[(rel, hit)]: a page made with version 27 or later whose sources file is missing, has fewer than four links, or does
    not show the angle given after the save. No-op where whatreally/ is absent (the copy in the Cor site)."""
    res = []
    for slug, rel, v in method_pages(root):
        if v < SOURCES_FROM: continue
        f = os.path.join(root, 'whatreally', 'ledgers', slug, 'sources.md')
        probs = []
        if not os.path.exists(f): probs.append('no sources file whatreally/ledgers/%s/sources.md' % slug)
        else:
            t = open(f, errors='ignore').read()
            if 'harness-ok' in t: continue
            n = len(set(SRC_LINK.findall(t)))
            if n < 4: probs.append('%d instance link(s) in the sources file; a decode needs at least 4' % n)
            ms, ma = SRC_SAVED.search(t), SRC_ANGLE.search(t)
            sa, aa = (_when(ms.group(1)) if ms else None), (_when(ma.group(1)) if ma else None)
            if sa is None: probs.append("no 'Saved:' line with a date, time and offset")
            if aa is None: probs.append("no 'Angle given:' line with a date, time and offset")
            if sa is not None and aa is not None and not sa < aa: probs.append('the angle (%s) is not later than the save (%s)' % (ma.group(1), ms.group(1)))
        for pr in probs:
            res.append((rel, {'concept': 'sources-before-angle', 'sentence': '%s (method %d): %s' % (slug, v, pr), 'why': SOURCES_WHY, 'ask': SOURCES_ASK}))
    return res

def key(rel, h): return hashlib.sha1((rel + '|' + h['concept'] + '|' + re.sub(r'\s+', ' ', h['sentence'])[:200]).encode()).hexdigest()[:16]

def db_check(root):
    """Verify Cor DB structural invariants and additional prose tables against snapshot.json.
    Checks: v2_extractions, v2_gaps, v2_domains, v2_mechanism_ages, array-vs-junction drift,
    orphan counts, duplicate DOIs/PMIDs/ISBNs, and em/en dashes. Returns exit code (0 = clean, 1 = failures)."""
    p = os.path.join(root, 'Cor Portal v2', 'data', 'snapshot.json')
    if not os.path.exists(p): p = os.path.join(root, 'data', 'snapshot.json')
    if not os.path.exists(p):
        print('harness db: snapshot.json not found', file=sys.stderr)
        return 1
    snap = json.load(open(p))
    T = snap.get('tables') or {}
    BG = snap.get('background') or {}
    works = T.get('works') or []
    bg_works = BG.get('works') or []
    exts = T.get('extractions') or []
    bg_exts = BG.get('extractions') or []
    me = T.get('mechanism_evidence') or []
    pe = T.get('parameter_evidence') or []
    mechs = T.get('mechanisms') or []
    gaps = T.get('gaps') or []
    domains = T.get('domains') or []
    ages = T.get('mechanism_ages') or []

    all_work_ids = {w.get('id') for w in works} | {w.get('id') for w in bg_works}
    core_ext_ids = {e.get('id') for e in exts}
    all_ext_ids = core_ext_ids | {e.get('id') for e in bg_exts}
    mech_codes = {m.get('code') for m in mechs}

    # 1. Array-vs-junction drift
    arr_pairs = {(mc, e.get('id')) for e in exts for mc in (e.get('mechanism_codes') or [])}
    me_pairs = {(r.get('mechanism_code'), r.get('extraction_id')) for r in me}
    arr_not_me = sorted(arr_pairs - me_pairs)
    me_not_arr = sorted(me_pairs - arr_pairs)

    # 2. Orphans
    orphan_exts = [e.get('id') for e in exts + bg_exts if e.get('work_id') not in all_work_ids]
    orphan_me_ext = [r.get('id') for r in me if r.get('extraction_id') not in core_ext_ids]
    orphan_me_mech = [r.get('id') for r in me if r.get('mechanism_code') not in mech_codes]
    orphan_pe = [r.get('id') for r in pe if r.get('extraction_id') not in all_ext_ids]
    orphan_ages = [r.get('id') for r in ages if r.get('mechanism_code') not in mech_codes]
    orphan_domains = [r.get('name') for r in domains if r.get('primary_mechanism') and r.get('primary_mechanism') not in mech_codes]
    total_orphans = len(orphan_exts) + len(orphan_me_ext) + len(orphan_me_mech) + len(orphan_pe) + len(orphan_ages) + len(orphan_domains)

    # 3. Duplicate DOIs / PMIDs / ISBNs across core + background works
    def _dups(field, lower=False):
        seen = {}
        for w in works + bg_works:
            v = (w.get(field) or '').strip()
            if lower: v = v.lower()
            if v: seen.setdefault(v, []).append(w.get('id'))
        return {k: v for k, v in seen.items() if len(v) > 1}
    dup_dois = _dups('doi', lower=True)
    dup_pmids = _dups('pmid')
    dup_isbns = _dups('isbn')

    # 4. Em/en dash check on v2_gaps, v2_domains, v2_mechanism_ages, and v2_extractions (corpus-findings.json if present)
    dash_re = re.compile(r'[\u2013\u2014]')
    dash_hits = []
    for tab, rows, fields in (
        ('v2_gaps', gaps, ('name', 'what_is_missing', 'why_it_matters', 'current_approach')),
        ('v2_domains', domains, ('name', 'description')),
        ('v2_mechanism_ages', ages, ('age_label', 'dates_what', 'grade_line', 'note')),
    ):
        for r in rows:
            for f in fields:
                if isinstance(r.get(f), str) and dash_re.search(r[f]):
                    dash_hits.append(f"{tab}[{r.get('code') or r.get('id')}].{f}")
    cf_path = os.path.join(os.path.dirname(p), 'corpus-findings.json')
    cf_count = 0
    if os.path.exists(cf_path):
        cf = json.load(open(cf_path))
        for wid, items in cf.items():
            for it in items:
                cf_count += 1
                for f in ('content', 'note'):
                    if isinstance(it.get(f), str) and dash_re.search(it[f]):
                        dash_hits.append(f"v2_extractions[{it.get('id')}].{f}")

    # 5. Concept audit on v2_gaps, v2_domains, v2_mechanism_ages (informational unless --strict-prose)
    prose_hits = []
    for tab, rows, fields in (
        ('gaps', gaps, ('name', 'what_is_missing', 'why_it_matters', 'current_approach')),
        ('domains', domains, ('name', 'description')),
        ('mechanism_ages', ages, ('age_label', 'dates_what', 'grade_line', 'note')),
    ):
        for r in rows:
            code = r.get('code') or r.get('name') or r.get('id')
            for f in fields:
                v = r.get(f)
                if isinstance(v, str) and v.strip():
                    for h in hits_in_text(v, 'cor', f"cor:{tab}:{code}:{f}"):
                        prose_hits.append((f"cor:{tab}:{code}:{f}", h))

    print(
        f"harness db ({os.path.relpath(p, root)}): "
        f"works={len(works)}+{len(bg_works)}bg, extractions={len(exts)}+{len(bg_exts)}bg"
        f"{f' ({cf_count} corpus)' if cf_count else ''}, "
        f"gaps={len(gaps)}, domains={len(domains)}, mechanism_ages={len(ages)} | "
        f"drift={len(arr_not_me)}+{len(me_not_arr)}, orphans={total_orphans}, "
        f"dup_doi={len(dup_dois)}, dup_pmid={len(dup_pmids)}, dup_isbn={len(dup_isbns)}, "
        f"dashes={len(dash_hits)}, prose_notes={len(prose_hits)}"
    )
    problems = 0
    if arr_not_me:
        problems += len(arr_not_me)
        print(f"  FAIL array->junction drift ({len(arr_not_me)}): {arr_not_me[:10]}")
    if me_not_arr:
        problems += len(me_not_arr)
        print(f"  FAIL junction->array drift ({len(me_not_arr)}): {me_not_arr[:10]}")
    if total_orphans:
        problems += total_orphans
        print(f"  FAIL orphans: exts={orphan_exts[:10]} me_ext={orphan_me_ext[:10]} me_mech={orphan_me_mech[:10]} pe={orphan_pe[:10]} ages={orphan_ages[:10]} domains={orphan_domains[:10]}")
    if dup_dois:
        problems += len(dup_dois)
        print(f"  FAIL duplicate DOIs ({len(dup_dois)}): {list(dup_dois.items())[:10]}")
    if dup_pmids:
        problems += len(dup_pmids)
        print(f"  FAIL duplicate PMIDs ({len(dup_pmids)}): {list(dup_pmids.items())[:10]}")
    if dup_isbns:
        problems += len(dup_isbns)
        print(f"  FAIL duplicate ISBNs ({len(dup_isbns)}): {list(dup_isbns.items())[:10]}")
    if dash_hits:
        problems += len(dash_hits)
        print(f"  FAIL em/en dashes ({len(dash_hits)}): {dash_hits[:10]}")
    for lab, h in prose_hits:
        print(f"  NOTE {lab} [{h['concept']}]: {h['sentence'][:140]}")
    if '--strict-prose' in sys.argv and prose_hits:
        problems += len(prose_hits)
    return 1 if problems else 0


def main():
    a = sys.argv[1:]
    root = os.path.abspath(a[a.index('--root') + 1]) if '--root' in a else os.path.dirname(HERE)
    if a and a[0] == 'db':
        return db_check(root)
    basef = a[a.index('--baseline') + 1] if '--baseline' in a else os.path.join(HERE, 'baseline.json')
    scope = a[a.index('--scope') + 1] if '--scope' in a else 'page'
    items, extra = [], []                                        # (scope, label, text); extra: (label, hit) from structural checks
    if '--text' in a: items.append((scope, '(text)', a[a.index('--text') + 1]))
    elif a and a[0] == 'path':
        for f in [x for x in a[1:] if not x.startswith('--') and x not in (scope, basef, root)]: items.append((scope, os.path.relpath(os.path.abspath(f), root), read(f)))
    else:
        names = ['pages', 'cor', 'briefs', 'traits', 'sources'] if (not a or a[0] == 'all') else [a[0]]
        for n in names:
            if n == 'cor': items += [('cor', lab, t) for lab, t in cor_texts(root)]
            elif n == 'traits': extra += trait_hits(root)
            elif n == 'sources': extra += sources_hits(root)
            else: items += [(sc, os.path.relpath(f, root), read(f)) for sc, f in targets(n, root)]
    base = json.load(open(basef)) if os.path.exists(basef) else {}
    found, new, newk = {}, [], set()
    for rel, h in [(rel, h) for sc, rel, text in items for h in hits_in_text(text, sc, rel)] + extra:
        k = key(rel, h); found[k] = {'file': rel, 'concept': h['concept'], 'sentence': h['sentence'][:200]}
        if k not in base and k not in newk: newk.add(k); new.append((rel, h))
    if '--update-baseline' in a:
        if '--text' not in a and not (a and a[0] == 'path'):
            keep = {k: v for k, v in base.items() if not any(v['file'] == rel for _, rel, _ in items)} if a and a[0] not in ('all',) else {}
            keep.update(found); json.dump(keep, open(basef, 'w'), indent=0, ensure_ascii=False, sort_keys=True)
            print(f"baseline written: {len(keep)} known hits ({len(found)} in this set)")
        return 0
    if '--list' in a:
        for k, v in sorted(found.items(), key=lambda x: (x[1]['file'], x[1]['concept'])): print(('NEW ' if k not in base else 'old '), v['file'], '|', v['concept'], '|', v['sentence'][:150])
    by = {}
    for v in found.values(): by[v['concept']] = by.get(v['concept'], 0) + 1
    print(f"harness check: {len(items)} texts, {len(found)} hits ({len(found) - len(new)} known, {len(new)} NEW)  " + ', '.join(f"{k} {n}" for k, n in sorted(by.items())))
    for rel, h in new:
        print(f"\nNEW  {rel}\n  idea: {h['concept']}\n  text: {h['sentence'][:260]}\n  why:  {h['why']}\n  ask:  {h['ask']}")
    if new:
        print("\nSTOP. Fix the text, or mark a true exception in the text with  harness-ok: <reason>  on the same line.")
        return 1
    return 0

if __name__ == '__main__':
    sys.exit(main())
