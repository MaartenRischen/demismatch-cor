"""Every count of Cor itself on the Demismatch sites, from one source (OB 6383, 2 Dec 2026).

A page never types a count of Cor. It marks the number:
    <span data-cor="findings">6,797</span>
and this script fills it from Cor's snapshot (data/snapshot.json, the file the Cor site is built from). Keys:
    findings      core extractions (counts.extractions, as get_dashboard "extractions" and the strip under the bar)
    works         studies and books (counts.works)
    foundations, mechanisms, convergences, researchers, gaps   (counts.<key>)
    people        the people the full list on reference.html#ref-thinkers prints: the researcher records spelled out by
                  js/people-data.js, frameworks left out, a person in two records counted once (19 Dec 2026)
    authors       the different people who wrote the studies and books in Cor: surname plus first initial over every
                  work's author line, so two people who share both count once (23 Dec 2026). Print it as "thousands".
    baseline      records of how humans lived (counts.eea_parameters)
    challenges    records Cor counts against itself (counts.challenges)
    changed, knocked_down, weaker, set_aside   criticism.counts.<key>: Cor's sentences changed, findings that did not
                  hold, findings a larger test found weaker, records set aside with their reason (OB 6408, 6424)
    objections    entries on the objections page (article.obj-item in objections.html)
    forced        systems a convergence forces (distinct convergences.forces_mechanism)
    associated    the other systems (mechanisms - forced)
Formats (data-cor-fmt): "comma" (default, 6,797), "plain" (6797), "thousands" (rounded down: 6,000, for "over 6,000"),
"words" (fifteen; up to 99, else digits), "Words" (the same, capitalised: Fifteen).
An attribute cannot hold a span: a tag with data-cor-in="findings works" gets the numbers in its content="..." or
placeholder="..." filled in that order (a meta description, the search box on Cor's home page).

Runs: scripts/build-public.sh on dist/ (cor.demismatch.com), .github/workflows/mirror-10truths.yml on 10truths/
(demismatch.com). whatreally.is fills the same markers in whatreally/builders/corstats.py at its deploy. A count inside
a dated record (a changelog line, a search log, an "as of" line) is not marked and stays as written.

    python3 scripts/corcounts.py <folder or file>...        fill in place from this repo's data/snapshot.json
    python3 scripts/corcounts.py --show                      print the counts
"""
import collections
import glob
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IN = re.compile(r'<[^>]*\bdata-cor-in="([\w ]+)"[^>]*>')
NUMTOK = re.compile(r'\b\d{1,3}(?:,\d{3})+\b|\b\d{2,}\b')
ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split()
MARK = re.compile(r'(<(\w+)\b[^>]*?\bdata-cor="(\w+)"[^>]*>)([^<]*)(</\2>)')
FMT = re.compile(r'\bdata-cor-fmt="(\w+)"')
SNAP_KEYS = ('works', 'foundations', 'mechanisms', 'convergences', 'researchers', 'gaps')


def counts(snapshot=None, objections_html=None):
    snap = snapshot if isinstance(snapshot, dict) else json.load(open(snapshot or os.path.join(ROOT, 'data', 'snapshot.json'), encoding='utf-8'))
    c = snap['counts']
    out = {'findings': int(c['extractions'])}
    for k in SNAP_KEYS:
        out[k] = int(c[k])
    out['baseline'] = int(c['eea_parameters'])
    out['challenges'] = int(c['challenges'])
    cr = (snap.get('criticism') or {}).get('counts') or {}
    for k in ('changed', 'knocked_down', 'weaker', 'set_aside'):
        if k in cr:
            out[k] = int(cr[k])
    oh = objections_html if objections_html is not None else os.path.join(ROOT, 'objections.html')
    if oh and os.path.exists(oh):
        n = len(re.findall(r'<article class="obj-item\b', open(oh, encoding='utf-8').read()))
        if n:
            out['objections'] = n
    tables = snap.get('tables') or {}
    if tables.get('researchers') is not None:
        out['people'] = len(people(tables['researchers']))
    if tables.get('works'):
        out['authors'] = len(authors(tables['works']))
    # Systems a convergence forces, and the rest (associated), counted from the rows (step 5, 15 Dec 2026).
    if tables.get('convergences') is not None:
        forced = {(r.get('forces_mechanism') or '').strip() for r in tables['convergences']} - {''}
        out['forced'] = len(forced)
        out['associated'] = out['mechanisms'] - len(forced)
    if 'extractions' in tables and 'mechanism_evidence' in tables:
        ext = {e['id'] for e in tables['extractions']}
        per = collections.defaultdict(set)
        for r in tables['mechanism_evidence']:
            if r['extraction_id'] in ext:
                per[r['mechanism_code']].add(r['extraction_id'])
        out['_systems'] = {k: len(v) for k, v in per.items()}
    return out


def people(records):
    """The names js/reference.js prints in the list of thinkers, from the same table (js/people-data.js)."""
    s = open(os.path.join(ROOT, 'js', 'people-data.js'), encoding='utf-8').read()
    table = json.loads(s[s.index('window.COR_PEOPLE = ') + len('window.COR_PEOPLE = '):].rstrip().rstrip(';'))
    names = set()
    for r in records:
        raw = r.get('name') or ''
        if raw in table['frameworks']:
            continue
        for p in table['people'].get(raw, [['', raw]]):
            names.add((p[0] + ' ' + p[1]).strip())
    return names


INITIALS = re.compile(r'^(?:[A-Z]\.?[- ]?){1,5}$')
NAMED = re.compile(r"^(.*?[a-z'].*?)\s+((?:[A-Z]\.?[- ]?){1,4})$")


def authors(works):
    """Every different author in the author lines of the works, as (surname, first initial). Two ways of writing are in
    use: "Tooby J, Cosmides L" and "van Vugt, M., Colarelli, S. M.". A name without an initial (a consortium, a bare
    surname) is left out."""
    found = set()

    def add(surname, initials):
        k = re.sub('[^a-z]', '', surname.lower())
        i = re.sub('[^A-Z]', '', initials)
        if len(k) > 1 and i:
            found.add((k, i[0]))
    for w in works:
        a = unicodedata.normalize('NFKD', w.get('authors') or '').replace('\u2019', "'")
        a = ''.join(ch for ch in a if not unicodedata.combining(ch))
        a = re.sub(r'\(.*?\)|\bet al\b\.?|\beds?\.|\b[JS]r\b\.?|\bIII?\b|\.\.\.|\u2026', '', a)
        a = re.sub(r'\s+(?:&|and)\s+', ', ', a).replace('&', ',')
        for chunk in a.split(';'):
            parts = [x.strip() for x in chunk.split(',')]
            parts = [x if INITIALS.match(x) else x.strip(' .') for x in parts]
            parts = [x for x in parts if x]
            i = 0
            while i < len(parts):
                x, nxt = parts[i], parts[i + 1] if i + 1 < len(parts) else ''
                m = NAMED.match(x)
                if INITIALS.match(nxt):                                  # van Vugt, M.
                    add(x, nxt)
                    i += 1
                elif m:                                                  # Tooby J
                    add(m.group(1), m.group(2))
                elif ';' in a and i == 0 and nxt:                        # Hrdy, Sarah; ...
                    add(x, nxt)
                    i += 1
                elif 2 <= len(x.split()) <= 5:                           # Sarah Hrdy
                    add(x.split()[-1], x)
                i += 1
    return found


def fmt(n, f):
    if f == 'plain':
        return str(n)
    if f == 'thousands':
        return '{:,}'.format(n // 1000 * 1000)
    if f == 'Words':  # the same, capitalised, for the start of a sentence
        w = fmt(n, 'words')
        return w[:1].upper() + w[1:]
    if f == 'words':
        if n < 20:
            return ONES[n]
        if n < 100:
            return TENS[n // 10 - 2] + ('-' + ONES[n % 10] if n % 10 else '')
        return '{:,}'.format(n)
    return '{:,}'.format(n)


def fill(s, c):
    """Fill every marked count in a text. Raises on a key this script does not know."""
    def one(m):
        open_tag, key = m.group(1), m.group(3)
        if key not in c:
            raise SystemExit('corcounts: unknown count "%s"' % key)
        f = FMT.search(open_tag)
        return open_tag + fmt(c[key], f.group(1) if f else 'comma') + m.group(5)
    s = MARK.sub(one, s)

    def attr(m):
        tag, keys = m.group(0), m.group(1).split()
        a = re.search(r'\b(?:content|placeholder)="([^"]*)"', tag)
        if not a:
            return tag
        vals = iter(keys)

        def num(t):
            k = next(vals, None)
            if k is None:
                return t.group(0)
            if k not in c:
                raise SystemExit('corcounts: unknown count "%s"' % k)
            return fmt(c[k], 'comma')
        return tag[:a.start(1)] + NUMTOK.sub(num, a.group(1)) + tag[a.end(1):]
    s = IN.sub(attr, s)
    # Decode-page counts (moved from whatthisreallyis deploy / corstats.py on 5 Dec 2026)
    F, W = c['findings'], c['works']
    for pat, new in (
        (r'<dt>[\d,]+</dt><dd>graded findings in Cor</dd>', f'<dt>{F:,}</dt><dd>graded findings in Cor</dd>'),
        (r'<dt>[\d,]+</dt><dd>studies and books</dd>', f'<dt>{W:,}</dt><dd>studies and books</dd>'),
        (r'All [\d,]+ works</a>', f'All {W:,} works</a>'),
        (r'[\d,]+ findings, [\d,]+ studies and books', f'{F:,} findings, {W:,} studies and books'),
        (r'<b>[\d,]+</b><span>findings, each tied to its source', f'<b>{F:,}</b><span>findings, each tied to its source'),
        (r'<b>[\d,]+</b><span>studies and books', f'<b>{W:,}</b><span>studies and books'),
        (r'Human science\. [\d,]+ findings from published studies', f'Human science. {F:,} findings from published studies'),
    ):
        s = re.sub(pat, new, s)
    systems = c.get('_systems') or {}
    if systems and 'graded findings)' in s or (systems and 'graded findings' in s):
        def sysn(m):
            k = m.group(2)
            return f'{m.group(1)}{systems[k]:,}{m.group(3)}' if k in systems else m.group(0)
        s = re.sub(r'(Cor (M\d+), [^<:]{1,80}: )[\d,]+( graded findings)', sysn, s)
    return s


def fill_paths(paths, c):
    files = []
    for p in paths:
        if os.path.isdir(p):
            files += [f for f in glob.glob(os.path.join(p, '**', '*.html'), recursive=True) if '/node_modules/' not in f]
        else:
            files.append(p)
    changed = 0
    for f in files:
        s = open(f, encoding='utf-8').read()
        if not any(k in s for k in ('data-cor', 'graded findings', 'studies and books', 'works</a>', 'Human science.')):
            continue
        t = fill(s, c)
        if t != s:
            open(f, 'w', encoding='utf-8').write(t)
            changed += 1
    return changed


if __name__ == '__main__':
    c = counts()
    if sys.argv[1:] == ['--show']:
        print(json.dumps({k: v for k, v in c.items() if not k.startswith('_')}))
        sys.exit(0)
    n = fill_paths(sys.argv[1:], c)
    print('  Cor counts filled: %s; %d page(s) changed' % (', '.join('%s %s' % (k, '{:,}'.format(v)) for k, v in c.items() if not k.startswith('_')), n))
