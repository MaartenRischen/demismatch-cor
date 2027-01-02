#!/usr/bin/env python3
"""The text AI systems read (llms.txt) says what the pages say. Maarten, 29 Dec 2026, 18:16: "the summary that AI systems read, should be
up to date with what we are saying. So that should always be the case."

    python3 scripts/llms_sync.py            fill the four files in this repo from the pages
    python3 scripts/llms_sync.py --check    list every sentence in them that stands on no page and is not in scripts/llms-own-words.txt
    python3 scripts/llms_sync.py --own      write that list anew (after reading what is new in it)

Copied from the live pages at every run: the opening (Home), "What Demismatch says now" (Home, Mismatch, the 8 forces, Key findings, What to
do, What must change), the line of every decode, and every count. The rest comes from how-to-read/ and realalign/ in demismatch-workspace,
which build /premises/ and /for-ai/ from the same text; --check sees it when one of those pages moved on and this file did not.

Runs by itself: .github/workflows/mirror-10truths.yml (demismatch.com) and scripts/build-public.sh (cor.demismatch.com). When a page changed
its form so that a part can't be found, nothing is written, the old text stays online and the run turns red."""
import html, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import corcounts
DM = 'https://demismatch.com/'
FILES = ['llms.txt', '10truths/llms.txt', '10truths/llms-full.txt', '10truths/for-ai/llms.txt']
OWN = os.path.join(ROOT, 'scripts', 'llms-own-words.txt')
TITLE = '# Demismatch: notes for AI systems asked to summarise or evaluate it'
NEXT = '## The usual objections, answered'
WHY = ("Humans evolved for one kind of life and now live in another. When something humans need is missing, the body and brain signal it, "
       "and the modern world withholds those needs at scale, so the signal keeps firing.")


def page(p):
    s = open(os.path.join(ROOT, '10truths', p), encoding='utf-8').read()
    s = re.sub(r'<(script|style|svg|template)\b.*?</\1>|<!--.*?-->', '', s, flags=re.S)
    return re.sub(r'<span class="stk-row.*?</span>', '', s, flags=re.S)                          # the topic chips


def text(h):
    t = html.unescape(re.sub(r'<[^>]+>', '', re.sub(r'<br\s*/?>', ' ', h)))
    t = t.replace('\u2060', '').replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"').replace('\u2014', ' - ').replace('\u2013', '-')
    return re.sub(r'\s+', ' ', t).strip()


def bare(h):
    """A paragraph without the links and topic names that stand after its last sentence."""
    while True:
        m = re.match(r'(.*[.?!](?:</\w+>|["”’])*)\s*<(a|span)\b(?:(?!<\2\b).)*?</\2>\s*$', h.strip(), re.S)
        if not m or not re.search(r'[.?!]["”’]?$', text(m.group(1))): return h
        h = m.group(1)


def ps(h, cls=None):
    return [text(bare(x)) for x in re.findall(r'<p%s>(.*?)</p>' % (r' class="%s"' % cls if cls else r'(?: [^>]*)?'), h, re.S)]


def cut(s, pat, what):
    m = re.search(pat, s, re.S)
    if not m: raise LookupError('not found on the page: ' + what)
    return m.group(1)


def need(x, n, what):
    if len(x) < n or not all(x): raise LookupError('too little found on the page: %s (%d of at least %d)' % (what, len(x), n))
    return x


def parts():
    home, mm, f8, kf, do, ch = (page(p) for p in ('index.html', 'mismatch/index.html', 'forces/index.html', 'findings/index.html',
                                                  'so-now-what/index.html', 'change/index.html'))
    out = {}
    out['open'] = need(ps(home, 'mo1-p1') + ps(home, 'mo1-p2'), 2, 'the opening of Home')
    out['disease'] = need(ps(cut(home, r'<aside class="lo-dis".*?>(.*?)</aside>', 'Home, what counts as a disease')), 3, 'Home, disease')
    m = cut(home, r'<div class="mvm-t">(.*?)</div>', 'Home, Misery vs mismatch')
    out['misery'] = (text(cut(m, r'<h2[^>]*>(.*?)</h2>', 'its heading')), need(ps(m), 2, 'Misery vs mismatch'))
    m = cut(home, r'<div class="hero-aug">(.*?)</div>', 'Home, Demismatch first')
    out['augment'] = (text(cut(m, r'<h2[^>]*>(.*?)</h2>', 'its heading')), need(ps(m), 1, 'Demismatch first'))
    m = cut(mm, r'<section id="loop">(.*?)</section>', 'Mismatch, when a feeling stops')
    out['loop'] = (text(cut(m, r'<h2[^>]*>(.*?)</h2>', 'its heading')), need(ps(cut(m, r'<div class="grid"><div>(.*?)</div>', 'its text')), 2, 'when a feeling stops'))
    m = cut(mm, r'<section id="three">(.*?)</section>', 'Mismatch, what goes wrong')
    out['stress'] = need(ps(cut(m, r'<div class="open">(.*?)<div class="k">', 'its opening')), 1, 'what goes wrong, the opening')
    out['wrong'] = (text(cut(m, r'<h2[^>]*>(.*?)</h2>', 'its heading')),
                    need([(text(h), ps(b)) for h, b in re.findall(r'<h3>(.*?)</h3>(.*?)<div class="k">', m, re.S)], 3, 'what goes wrong'))
    out['forces'] = need([(text(n), ' '.join(ps(b, 'fg-p')), [(text(a), text(t), u) for u, a, t in re.findall(
        r'<a class="force-card" href="([a-z-]+/)">.*?<h3 class="fc-name">(.*?)</h3><p class="fc-short">(.*?)</p>', b, re.S)])
        for n, b in re.findall(r'<h2 class="fg-h">(.*?)</h2>(.*?)</section>', f8, re.S)], 4, 'the forces')
    out['forces-open'] = need(ps(f8, 'lead'), 1, 'the forces, the opening')[0].split(' This page ')[0]
    out['findings'] = need([(int(n), text(a)) for n, a in re.findall(r'<a href="#p(\d+)">(.*?)</a>', cut(kf, r'<ol class="toc">(.*?)</ol>', 'the list of findings'), re.S)], 10, 'the findings')
    out['follows'] = need([(text(h), text(b)) for h, b in re.findall(r'<section class="point" id="[a-z-]+">.*?<h2>(.*?)</h2>\s*<p>(.*?)</p>', page('conclusions/index.html'), re.S)], 20, 'What follows')
    out['see'] = need([(text(a), ps(b)[0]) for a, b in re.findall(r'<li class="tc">.*?<h3>(.*?)</h3>(.*?)</li>', do, re.S)], 5, 'What to do, see it differently')
    out['talk'] = text(cut(home, r'<b>Decode Talk</b><i>(.*?)</i>', 'Home, the card of Decode Talk'))
    # each rule whole: the sentence, its reason, and the note with its conditions (coming off drugs, sleeping beside a baby)
    out['do'] = need([(text(cut(a, r'<h2[^>]*>(.*?)</h2>', 'a rule')), ps(a, 'b') + ps(a, 'note'))
                      for a in re.findall(r'<article class="r"[^>]*>(.*?)</article>', do, re.S)], 15, 'What to do, the rules')
    out['change'] = need([text(a) for a in re.findall(r'<h2(?! class="grp")[^>]*>(.*?)</h2>', cut(ch, r'<main[^>]*>(.*)</main>', 'What must change'), re.S)], 8, 'What must change')
    return out


def intro():
    """From the title to the objections."""
    d = parts()
    t = [TITLE, ''] 
    for p in d['open'] + [WHY] + d['disease']: t += [p, '']
    t += ['## What Demismatch says now', '', 'This part is copied from the pages every time the site is updated, so it says what they say.', '']
    t += ['### %s (%s)' % (d['misery'][0], DM), ''] + [x for p in d['misery'][1] for x in (p, '')]
    t += ['### %s (%smismatch/)' % (d['loop'][0], DM), ''] + [x for p in d['loop'][1] for x in (p, '')]
    t += ['### %s (%smismatch/)' % (d['wrong'][0], DM), ''] + [x for p in d['stress'] for x in (p, '')] + [x for h, b in d['wrong'][1] for x in ('**%s.** %s' % (h.rstrip('.'), ' '.join(b)), '')]
    t += ['### The mismatch forces (%sforces/)' % DM, '', d['forces-open'], '']
    for n, p, cards in d['forces']:
        t += ['**%s.**%s' % (n, ' ' + p if p else ''), ''] + ['- [%s](%sforces/%s): %s' % (a, DM, u, b) for a, b, u in cards] + ['']
    t += ['### Key findings (%sfindings/)' % DM, ''] + ['%d. [%s](%sfindings/#p%d)' % (n, a, DM, n) for n, a in d['findings']] + ['']
    t += ['### Humans evolved. All of this follows. (%sconclusions/)' % DM, ''] + ['- **%s** %s' % x for x in d['follows']] + ['']
    t += ['### %s (%sfuture/)' % (d['augment'][0], DM), ''] + [x for p in d['augment'][1] for x in (p, '')]
    t += ['### What to do (%sso-now-what/)' % DM, '', 'General suggestions, not medical advice.', '']
    t += ['- **%s.** %s' % (a.rstrip('.'), b) for a, b in d['see']] + ['- **%s** %s' % (a, ' '.join(b)) for a, b in d['do']] + ['']
    t += ['### What those in power must change (%schange/)' % DM, ''] + ['%d. %s' % (i, a) for i, a in enumerate(d['change'], 1)] + ['']
    return '\n'.join(t).rstrip() + '\n'


def words(n, cap=True):
    return corcounts.fmt(n, 'Words' if cap else 'words')


def sync(s, head, d, c):
    i = s.find('\n' + NEXT)
    if not s.startswith(TITLE) or i < 0: raise LookupError('the file has no title or no "%s"' % NEXT)
    s = head + '\n' + s[i + 1:]
    s = html.unescape(re.sub(r'&(?=#?\w+;)', '&', s)) if '&#' in s or '&amp;' in s else s
    s = re.sub(r'\b\d{1,3},\d{3}(?= findings\b)', '{:,}'.format(c['findings']), s)
    s = re.sub(r'\b\d{1,3},\d{3}(?= (?:published )?studies\b)', '{:,}'.format(c['works']), s)
    n = len(DECODES)
    s = re.sub(r'\): [A-Z][a-z-]+(?= pages saying what feelings)', '): ' + words(n), s)
    s = re.sub(r'\bAll \d+(?= Decodes\b)', 'All %d' % n, s)
    s = re.sub(r'(/findings/\): )[A-Z][a-z-]+(?= points)', lambda m: m.group(1) + words(len(d['findings'])), s)
    s = re.sub(r'(/change/\): )[A-Z][a-z-]+(?= changes)', lambda m: m.group(1) + words(len(d['change'])), s)
    s = re.sub(r'(\[Decode Talk\]\(https://demismatch\.com/decode-talk/\): )[^\n]*', lambda m: m.group(1) + d['talk'], s)
    lib = json.load(open(os.path.join(ROOT, '10truths', 'mismatch', 'library', 'entries.json'), encoding='utf-8'))
    s = re.sub(r'(/library/\): )[A-Z][a-z-]+(?= human drawings)', lambda m: m.group(1) + words(len(lib['entries'] if isinstance(lib, dict) else lib)), s)
    if 'Decodes (demismatch.com/decodes/)' in s:
        seen = set()

        def line(m):
            seen.add(m.group(2))
            if m.group(2) not in DECODES: return ''                                             # the page is gone
            return m.group(1) + DECODES[m.group(2)][1] + (m.group(4) or '') + '\n'
        s = re.sub(r'(- \*\*[^*\n]+\*\* \(https://demismatch\.com/decodes/([a-z0-9-]+)/[^)\n]*\): )(.*?)( \[(?:Stakes|Forces): [^\]\n]*\])?\n', line, s)
        new = ['- **%s** (https://demismatch.com/decodes/%s/ | https://whatreally.is/%s): %s' % (DECODES[k][0], k, k, DECODES[k][1]) for k in sorted(DECODES) if k not in seen]
        if new: s = s.rstrip() + '\n' + '\n'.join(new) + '\n'
    if re.search('[\u2013\u2014]', s): raise LookupError('a dash in the text')
    return s


def decodes():
    out = {}
    base = os.path.join(ROOT, '10truths', 'decodes')
    for k in sorted(json.load(open(os.path.join(ROOT, 'scripts', 'decodes-made.json'), encoding='utf-8'))):
        f = os.path.join(base, k, 'index.html')
        if not os.path.exists(f): continue
        s = page('decodes/%s/index.html' % k)
        m = re.search(r'<h1[^>]*>(.*?)</h1>\s*<p[^>]*>(.*?)</p>', s, re.S)
        if not m: raise LookupError('no title and line under it: ' + k)
        name = re.search(r'<title>What Really (?:Is|Are)[^:]*: *(.*?)</title>', s, re.I)
        out[k] = (text(name.group(1)) if name else k.replace('-', ' ').capitalize(), text(m.group(1)) + ' ' + text(m.group(2)))
    return need_all(out)


def need_all(x):
    if len(x) < 40: raise LookupError('only %d decodes found' % len(x))
    return x


# ---- the check -----------------------------------------------------------------------------------------------------------------------
def norm(s):
    s = re.sub(r'\d[\d,.]*', ' ', html.unescape(html.unescape(s)).replace('’', "'").lower())
    return re.sub(r' +', ' ', re.sub(r'[^a-z ]', '', re.sub(r'[\s-]+', ' ', s))).strip()


def on_pages():
    out = []
    for base, _, fs in os.walk(ROOT):
        if any(x in base for x in ('/.git', '/dist', 'node_modules', 'search-logs', '/_salvage', '/preview')): continue
        for f in fs:
            if not f.endswith('.html'): continue
            s = open(os.path.join(base, f), encoding='utf-8').read()
            if re.search(r'http-equiv="?refresh', s): continue
            ld = ' '.join(re.findall(r'<script type="application/ld\+json">(.*?)</script>', s, re.S))
            s = re.sub(r'<(script|style|svg)\b.*?</\1>', ' ', s, flags=re.S)
            s = re.sub(r'</?(?:p|h\d|li|div|section|br|td|summary|ul|ol|details)\b[^>]*>', ' ', s)
            out.append(norm(re.sub(r'<[^>]+>', '', s)) + ' ' + norm(ld))
    return ' '.join(out)


def strangers(files=FILES):
    site, out = on_pages(), {}
    for f in files:
        for l in open(os.path.join(ROOT, f), encoding='utf-8'):
            if l.startswith('Evidence in Cor'): continue
            l = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', l)
            l = re.sub(r'^[>#\-\s\d.*]+', '', re.sub(r'\(?https?://[^\s)]*\)*', ' ', l))
            l = re.sub(r' \[(?:Stakes|Forces): [^\]]*\]', '', l.replace('**', '')).strip()             # topics and forces of a decode
            l = re.sub(r'\b[A-Z][a-z-]+(?= (?:pages saying|changes for|human drawings|points\.))', '', l)      # counts in words
            for s in re.split(r'(?<=[.!?:])["]*\s+', l):
                k = norm(s)
                if len(k) > 24 and k not in site: out.setdefault(k, s.strip())
    return out


def main(a):
    if '--check' in a or '--own' in a:
        found = strangers()
        if '--own' in a:
            open(OWN, 'w', encoding='utf-8').write('# Sentences of the llms files that stand on no page, on purpose: written for AI systems. scripts/llms_sync.py --check reads this.\n'
                                                   + '\n'.join(sorted(found.values())) + '\n')
            print(len(found), 'sentences written to', OWN); return 0
        own = {norm(x) for x in open(OWN, encoding='utf-8') if not x.startswith('#')}
        new = [v for k, v in found.items() if k not in own]
        for v in new: print('On no page any more:', v)
        return 1 if new else 0
    global DECODES
    DECODES = decodes()
    d, c, head = parts(), corcounts.counts(), intro()
    done = {}
    for f in FILES: done[f] = sync(open(os.path.join(ROOT, f), encoding='utf-8').read(), head, d, c)
    out = {}
    for f, s in done.items():
        p = os.path.join(ROOT, f)
        if open(p, encoding='utf-8').read() != s: open(p, 'w', encoding='utf-8').write(s); print('written', f, len(s))
    return 0


if __name__ == '__main__':
    try: sys.exit(main(sys.argv[1:]))
    except LookupError as e: print('llms_sync: %s. Nothing written.' % e, file=sys.stderr); sys.exit(2)
