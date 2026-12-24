#!/usr/bin/env python3
"""Is every decode page on this site made by the one page maker? Maarten, 24 Dec 2026, 06:06: "Wherever I make my decodes ... this has to be
the Bible for making decodes" (DP-093 in captain/must-have/decode-page.md of the workspace).

    python3 scripts/check-decodes.py [folder]      prints the pages that are not, one per line; exit 1 when there is one

The page maker (cor-needs/decode-pages/to_site.py in demismatch-workspace) writes scripts/decodes-made.json: per page a hash of its words
and its links to Cor, without the numbers, because Cor's counts are filled in later. It lets a new topic through only when every step of
the method left something behind and Maarten said yes. .github/workflows/mirror-10truths.yml asks this script before demismatch.com is
updated: a page that is not in the file, or whose words changed by hand, stays as it was online, and the rest of the site goes on.
To change a page: change its page file in the workspace, build it with to_site.py, push both files."""
import hashlib, html, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def text_of(t):
    a, b = t.find('<main'), t.find('</main>')
    m = re.sub(r'<svg.*?</svg>|<script.*?</script>|<style.*?</style>', '', t[a:b] if 0 <= a < b else t, flags=re.S)
    links = ' '.join(re.findall(r'href="(https://cor\.demismatch\.com/[^"]+)"', m))
    words = html.unescape(re.sub(r'<[^>]+>', ' ', m))
    return hashlib.sha256((re.sub(r'\s+', ' ', re.sub(r'\d[\d,.]*', '#', words)) + '|' + links).encode()).hexdigest()[:16]


def wrong(folder, made):
    out = []
    for s in sorted(os.listdir(folder)):
        f = os.path.join(folder, s, 'index.html')
        if not os.path.exists(f) or s == 'how-a-decode-is-made': continue
        t = open(f, encoding='utf-8').read()
        if '<main' not in t and re.search(r'http-equiv="?refresh', t): continue      # an old address that forwards
        if s not in made: out.append((s, 'not made by the page maker'))
        elif made[s]['text'] != text_of(t): out.append((s, 'the words changed outside the page maker'))
        elif 'decode-look.css' not in t: out.append((s, 'not in the form of the decode pages'))
    return out


if __name__ == '__main__':
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '10truths', 'decodes')
    bad = wrong(folder, json.load(open(os.path.join(ROOT, 'scripts', 'decodes-made.json'))))
    for s, why in bad: print(s); print('%s: %s' % (s, why), file=sys.stderr)
    sys.exit(bool(bad))
