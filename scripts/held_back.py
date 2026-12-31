#!/usr/bin/env python3
"""Pages held back for now. Maarten, 30 Dec 2026, 16:18: "we can just start with a slimmed down project ... We can always put those in
later again." 16:26: "Let's be very careful in implementing this."

    python3 scripts/held_back.py <folder>            takes the held pages out of the site in <folder> (a copy, never the repo itself)
    python3 scripts/held_back.py <folder> --check    prints every link to a held page that is left; exit 1 when there is one

scripts/held-back.json names the pages. The repo keeps every page, menu, list and link whole. This script runs on the copy that goes
online: .github/workflows/mirror-10truths.yml (demismatch.com) and scripts/build-public.sh (cor.demismatch.com). So a page comes back
when its line is taken out of the json. A held page keeps its address and its text, and gets a line that asks search engines to skip it.
Reasons and full texts: held-back/2026-12-30/ in demismatch-workspace."""
import html, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import corcounts
C = json.load(open(os.path.join(HERE, 'held-back.json'), encoding='utf-8'))
HELD = C['pages']
SITE = 'https://demismatch.com/'
MADE = [k for k in json.load(open(os.path.join(HERE, 'decodes-made.json'), encoding='utf-8'))]
HELD_DEC = {p.split('/')[1] for p in HELD if p.startswith('decodes/')}
alt = '|'.join(re.escape(p.rstrip('/')) for p in HELD) or 'NOTHING'
dec = '|'.join(sorted(HELD_DEC)) or 'NOTHING'
ABS = r'(?:https://demismatch\.com)?/(?:%s)/?(?:[#?][^"]*)?' % alt
A = r'<a\b(?=[^>]*\bhref="(?:%s)")[^>]*>' % ABS                      # a link to a held page
words = lambda n, cap=True: corcounts.fmt(n, 'Words' if cap else 'words')
ALL_F = 14


def held_url(u, rel):
    """Is this address a held page, seen from the page rel?"""
    u = re.split(r'[#?]', u)[0]
    if u.startswith(SITE): p = u[len(SITE):]
    elif re.match(r'(?:https?:)?//|mailto:|data:', u): return None
    elif u.startswith('/'): p = u[1:]
    else: p = os.path.normpath(os.path.join(os.path.dirname(rel), u)) if u else ''
    p = re.sub(r'index\.html$', '', p).rstrip('/') + '/'
    return p if p in HELD else None


def cards(s):
    """Lists of decodes: the tiles, their order and the counts beside the headings."""
    tiles = r'(?:<a class="hq" [^>]*>.*?</a>\s*)+'

    def grid(m):
        t = re.findall(r'<a class="hq" [^>]*>.*?</a>', m.group(0), re.S)
        slug = lambda x: re.search(r'href="(?:/decodes/)?([a-z0-9-]+)/"', x).group(1)
        t = [x for x in t if slug(x) not in HELD_DEC]
        first = C.get('start_here', [])
        old = lambda x: int(re.search(r'data-start="(\d+)"', x).group(1))
        rank = lambda x: first.index(slug(x)) if slug(x) in first else 100 + old(x)
        t.sort(key=rank)
        return '\n'.join(re.sub(r'data-start="\d+"', 'data-start="%d"' % rank(x), x) for x in t) + '\n'
    s = re.sub(tiles, grid, s, flags=re.S)
    return re.sub(r'(<h2 class="hq-sh-h">[^<]*<span>)\d+(</span></h2><div class="hq-grid">\s*)((?:<a class="hq".*?</a>\s*)*)',
                  lambda m: m.group(1) + str(len(re.findall('<a class="hq"', m.group(3)))) + m.group(2) + m.group(3), s, flags=re.S)


def next_card(rel, pages):
    v = C['read_next'].get(rel)
    if v is None: raise SystemExit('held_back: %s sends the reader on to a held page, and held-back.json has no other one ("read_next")' % rel)
    if not v.startswith('copy '): return v
    want = v[5:]
    for r in sorted(pages):
        m = re.search(r'<a class="nx" href="https://demismatch\.com/%s">.*?</a>' % re.escape(want), pages[r], re.S)
        if m and r.startswith('decodes/'): return m.group(0)
    raise SystemExit('held_back: no page has a card to copy for ' + want)


PAIR = re.compile(r'\bpoints (\d+) and (\d+)(?= of the <a href="[^"]*manifesto)')
POINT = re.compile(r'\b((?:key findings?|findings|the key findings), point |point )(\d+)\b(?=</a>| of the key findings|\]\()', re.I)


def shown(m):
    """A page that names a point by its number names the number the reader sees now."""
    n = int(m.group(2))
    return m.group(1) + str(n - sum(k < n for k in C['findings']))


def findings(s, rel):
    for k in C.get('findings', []):
        if rel == 'manifesto/index.html':
            s, a = re.subn(r'\s*<section class="point" id="p%d">.*?</section>' % k, '', s, count=1, flags=re.S)
            s, b = re.subn(r'\s*<li><span class="n">%02d</span><a href="#p%d">.*?</a></li>' % (k, k), '', s, count=1, flags=re.S)
            if (a, b) != (1, 1): raise SystemExit('held_back: finding %d not found on the page' % k)
    if C.get('findings'):
        if rel == 'manifesto/index.html':                                                          # the numbers a reader sees; the addresses (#p9) stay
            for pat in (r'(<li><span class="n">)\d\d(</span><a href="#p\d+">)', r'(<section class="point" id="p\d+">.*?<span class="n">)\d\d(</span>)'):
                n = iter(range(1, 99))
                s = re.sub(pat, lambda m: '%s%02d%s' % (m.group(1), next(n), m.group(2)), s, flags=re.S)
        s = re.sub(r'(<article class="r card" id="p(\d+)"><p class="n">)\2(?=</p>)', lambda m: m.group(1) + str(int(m.group(2)) - sum(k < int(m.group(2)) for k in C['findings'])), s)   # the points repeated on For AI
        w, v = words(ALL_F), words(ALL_F - len(C['findings']))
        s = POINT.sub(shown, s)
        s = PAIR.sub(lambda m: 'points %d and %d' % tuple(int(x) - sum(k < int(x) for k in C['findings']) for x in m.groups()), s)
        for a, b in ((w, v), (w.lower(), v.lower())):
            s = re.sub(r'\b%s(?=(?:</span> <span class="dl-b">| )(?:points|key findings)\b)' % a, b, s)
    return s


def one(s, rel, pages):
    s = cards(s)
    s = re.sub(r'<li>\s*<a class="dec-card card" href="%s">.*?</a>\s*</li>' % ABS, '', s, flags=re.S)
    s = re.sub(r'<p\b[^>]*>\s*%sRead the decode</a>\s*</p>' % A, '', s)                             # under a drawing in the loop library
    if re.search(r'<a class="nx" href="%s">' % ABS, s):
        card = next_card(rel, pages) if rel not in HELD_FILES else next_card('decodes/trauma/index.html', pages)
        s = re.sub(r'<a class="nx" href="%s">.*?</a>' % ABS, lambda m: card, s, flags=re.S)
    if 'change/' in HELD:
        ch = r'<a\b[^>]*href="https://demismatch\.com/change/"[^>]*>'
        s = re.sub(r'<li>\s*%s(?:(?!</a>).)*</a>\s*</li>' % ch, '', s, flags=re.S)                     # the contents list on Home
        s = re.sub(ch + r'(?:<span class="dl-t">What must change</span><span class="dl-s dl-m">[^<]*</span>|What must change)</a>', '', s)
        s = re.sub(r'<a class="btn" href="https://demismatch\.com/change/">[^<]*</a>', '', s)
    for p, pairs in C.get('texts', {}).items():
        if p in HELD:
            for a, b in pairs: s = s.replace(a, b)

    def plain(m):                                                                                      # any link that is left becomes text
        p = held_url(m.group(1), rel)
        if not p: return m.group(0)
        return HELD[p] if 'demismatch.com/' in m.group(2) else m.group(2)
    s = re.sub(r'<a\b[^>]*\bhref="([^"]*)"[^>]*>((?:(?!</a>).)*)</a>', plain, s, flags=re.S)
    s = findings(s, rel)
    n = len(MADE)
    s = re.sub(r'\bWhat %d things really are' % n, 'What %d things really are' % (n - len(HELD_DEC)), s)
    if rel in HELD_FILES and 'name="robots"' not in s:
        s = re.sub(r'(<head\b[^>]*>)', r'\1\n<meta name="robots" content="noindex">', s, count=1)
    return s


HELD_FILES = {p + 'index.html' for p in HELD}


def llms(s):
    n = len(MADE)
    if 'change/' in HELD:
        s = re.sub(r'### What those in power must change \([^)]*\)\n\n(?:\d+\. [^\n]*\n)+\n?', '', s)
        s = re.sub(r'- \[What those in power must change\]\([^)]*\)[^\n]*\n', '', s)
    s = re.sub(r'- \*\*[^*\n]+\*\* \(https://demismatch\.com/decodes/(?:%s)/[^\n]*\n' % dec, '', s)
    s = re.sub(r'\bAll %d(?= Decodes\b)' % n, 'All %d' % (n - len(HELD_DEC)), s)
    s = re.sub(r'\b%s(?= pages saying what feelings)' % words(n), words(n - len(HELD_DEC)), s)
    for k in C.get('findings', []): s = re.sub(r'\n%d\. \[[^\]]*\]\(%smanifesto/#p%d\)' % (k, re.escape(SITE), k), '', s)
    if C.get('findings'):
        s = POINT.sub(shown, s)
        c = iter(range(1, 99))
        s = re.sub(r'(?m)^\d+(?=\. \[[^\]]*\]\(%smanifesto/#p\d+\))' % re.escape(SITE), lambda m: str(next(c)), s)
        s = re.sub(r'\b%s(?= points\b)' % words(ALL_F), words(ALL_F - len(C['findings'])), s)
    return s


def files(folder):
    for base, dirs, fs in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules')]
        for f in fs:
            if f.endswith(('.html', '.xml')) or f.startswith('llms'):
                p = os.path.join(base, f); yield p, os.path.relpath(p, folder)


def main(folder, check):
    if os.path.realpath(folder) == os.path.realpath(os.path.dirname(HERE)): raise SystemExit('held_back: never on the repo itself')
    cor = os.path.exists(os.path.join(folder, 'corpus.html'))
    txt = {r: open(p, encoding='utf-8').read() for p, r in files(folder)}
    if not check:
        pages, done = dict(txt), 0
        for r, s in txt.items():
            if r.endswith('.xml'): t = re.sub(r'\s*<url><loc>https://demismatch\.com/(?:%s)/</loc>.*?</url>' % alt, '', s, flags=re.S)
            elif r.endswith('.txt'): t = llms(s)
            elif re.search(r'http-equiv="?refresh', s): t = s                                            # an old address that forwards
            else: t = one(s, ('@cor/' + r) if cor else r, pages)
            if t != s: open(os.path.join(folder, r), 'w', encoding='utf-8').write(t); txt[r] = t; done += 1
        print('held_back: %d pages held, %d files changed in %s' % (len(HELD), done, folder))
    bad = []
    for r, s in txt.items():
        rel = ('@cor/' + r) if cor else r
        if re.search(r'http-equiv="?refresh', s): continue
        if r.endswith('.html'):
            bad += ['%s: %s' % (r, u) for u in re.findall(r'<a\b[^>]*\bhref="([^"]*)"', s) if held_url(u, rel)]
            if rel in HELD_FILES and 'content="noindex"' not in s: bad.append(r + ': search engines are not asked to skip it')
            body = re.sub(r'<head\b.*?</head>', '', s, flags=re.S) if rel in HELD_FILES else s
            bad += ['%s: address of %s in the code' % (r, x) for x in re.findall(r'demismatch\.com/((?:%s))(?=[/"<\s])' % alt, body)]
        else: bad += ['%s: %s' % (r, x) for x in re.findall(r'demismatch\.com/((?:%s))/' % alt, s)]
    if not cor:
        for p in HELD_FILES:
            if p not in txt: bad.append(p + ': the page itself is gone')
    for b in bad: print('LEFT', b)
    return bool(bad)


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if x != '--check']
    sys.exit(main(a[0], '--check' in sys.argv))
