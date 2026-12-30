#!/usr/bin/env bash
set -euo pipefail

# Builds the publishable cor.demismatch.com site into dist/.
# As of the v2 portal swap (2026-06), this deploys the v2 portal surface
# (baked, dependency-free static site). The v2 source-of-truth/dev folder is
# "../Cor Portal v2" (re-bakes happen there, then the surface is copied here).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/dist"

# --- Harness (21 Nov 2026): no page ships with a NEW core idea in its short mainstream form, or a generic change
# used as evidence. The one list is scripts/harness/concepts.json (copied from the main repo's harness/ by
# harness/install.sh). Known hits are in scripts/harness/baseline.json and get worked off; a new one stops the build
# and the deploy. A true exception is marked in the page text itself with  harness-ok: <reason>.
if command -v python3 >/dev/null 2>&1 && [ -f "$ROOT/scripts/harness/check.py" ]; then
  python3 "$ROOT/scripts/harness/check.py" site --root "$ROOT" --baseline "$ROOT/scripts/harness/baseline.json"
fi

# --- Fast-load derived assets (counts-data.js, finding-index.json, findings/0..19.json, corpus-facets.json) ---
if command -v python3 >/dev/null 2>&1 && [ -f "$ROOT/scripts/build-fast-assets.py" ]; then
  if [ ! -f "$ROOT/js/counts-data.js" ] || \
     [ ! -f "$ROOT/js/doi-data.js" ] || \
     [ ! -f "$ROOT/data/finding-index.json" ] || \
     [ ! -f "$ROOT/data/corpus-facets.json" ] || \
     [ ! -f "$ROOT/data/findings/0.json" ] || \
     [ "$ROOT/data/snapshot.json" -nt "$ROOT/js/counts-data.js" ] || \
     [ "$ROOT/data/corpus-findings.json" -nt "$ROOT/data/finding-index.json" ]; then
    python3 "$ROOT/scripts/build-fast-assets.py" --root "$ROOT"
  fi
fi

# --- v2 live surfaces + redirect stubs for cut pages + infra ---
ROOT_FILES=(
  # v2 pages
  "index.html"
  "about.html"
  "mechanisms.html"
  "mechanism.html"
  "corpus.html"
  "derivation.html"
  "reference.html"
  "eli5.html"
  "bridge-paper.html"
  "constitutional.html"
  "programme.html"
  "mindmap.html"
  "the-gap.html"
  "faq.html"
  "objections.html"
  "search-logs.html"     # the both-ways search logs (site batch sweep 1, 1 Dec 2026)
  # redirect stubs for cut/legacy URLs (see CUTS.md in Cor Portal v2)
  "how-to-read.html"
  "premises.html"
  "methodology.html"
  "selection-criteria.html"
  "spec.html"
  "cor.html"
  "atlas.html"
  "applications.html"
  "cases.html"
  "thinkers.html"
  "works.html"
  "m3-worked-example.html"
  "contact.html"
  "plan.html"
  "downloads.html"     # downloads off (Maarten, 26 Nov 2026, OB 5757): stub to about.html
  # infra
  "404.html"
  "CNAME"
  "CITATION.cff"
  "robots.txt"
  "llms.txt"           # the section for AI systems first (Maarten, 30 Nov 2026)
  "6b1cdbf5bd38838d51b5fb49935db281.txt"   # IndexNow key: lets the site tell Bing and others which pages changed (4 Dec 2026)
  "sitemap.xml"
)

PUBLIC_DIRS=(
  "case"
  "css"
  "data"
  "js"
  "vendor"
  "assets"
  "operationalization"   # holds the M3 redirect stub
  "search-logs"          # one page per search log, built by cor-needs/counter-search/publish_logs.py
)

rm -rf "$DIST"
mkdir -p "$DIST"

# --- llms.txt says what the pages say (Maarten, 29 Dec 2026). When a page changed its form, the committed text goes online. ---
python3 "$ROOT/scripts/llms_sync.py" || echo "::warning::llms.txt not refreshed, see scripts/llms_sync.py"

for file in "${ROOT_FILES[@]}"; do
  if [ -f "$ROOT/$file" ]; then
    cp "$ROOT/$file" "$DIST/$file"
  fi
done

for dir in "${PUBLIC_DIRS[@]}"; do
  rsync -a --delete --exclude=".DS_Store" "$ROOT/$dir/" "$DIST/$dir/"
done

# --- Auto-generate dist/sitemap.xml with current lastmod, live cases, and search-logs ---
if command -v python3 >/dev/null 2>&1 && [ -f "$ROOT/scripts/build-sitemap.py" ]; then
  python3 "$ROOT/scripts/build-sitemap.py" --root "$ROOT" --out "$DIST/sitemap.xml"
fi

# --- Every count of Cor itself (OB 6383, 2 Dec 2026): a page marks a count with data-cor="<key>" and
# scripts/corcounts.py fills it from the baked snapshot, so no page types a count of Cor (including the
# #pv-* home counts, the strip under the bar, About, and the bridge paper). Unknown keys stop the build.
python3 "$ROOT/scripts/corcounts.py" "$DIST"

# --- Pages of demismatch.com held back for now (Maarten, 30 Dec 2026): no menu, list or link in dist/ points to them.
# scripts/held-back.json names them; the repo itself keeps every link. A link that is left stops the build.
python3 "$ROOT/scripts/held_back.py" "$DIST"
python3 "$ROOT/scripts/held_back.py" "$DIST" --check

# --- Exclude dead, internal, and unshipped files from dist/ ---
# Downloads off (Maarten, 26 Nov 2026, Open Brain 5757: "just delete this feature for now. No downloads").
# Dead/internal data and legacy files stay in the repo, never published to Pages.
rm -rf "$DIST/data/exports" \
       "$DIST/data/exports-corpus.json" \
       "$DIST/data/cleanup-candidates.json" \
       "$DIST/data/work-citations.json" \
       "$DIST/data/roseto-source-dedup-backup.json" \
       "$DIST/assets/demismatch-overview.mp3" \
       "$DIST/js/exports-data.js" \
       "$DIST/js/exports.js" \
       "$DIST/js/downloads.js" \
       "$DIST/js/mechanisms.js" \
       "$DIST/css/exports.css" \
       "$DIST/css/downloads.css" \
       "$DIST/css/mechanisms.css"

# --- Snapshot-hash cache busting (?v=<short-hash>) on js/*-data.js and data/*.json in dist/ ---
python3 - "$DIST" <<'PYBUST'
import glob, hashlib, os, re, sys

dist = sys.argv[1]
snap_path = os.path.join(dist, "data", "snapshot.json")
h = hashlib.sha256()
with open(snap_path, "rb") as f:
    for chunk in iter(lambda: f.read(65536), b""):
        h.update(chunk)
ver = h.hexdigest()[:10]

# 1. HTML script tags pointing at js/*-data.js (or ../js/*-data.js)
html_re = re.compile(r'(<script\b[^>]*\bsrc=")((?:\.\./|/)?js/[a-zA-Z0-9_-]+-data\.js)(")')
# 2. JS fetch strings pointing at data/*.json (and sharded data/findings/ + bucket + .json)
js_data_re = re.compile(r'(["\'])((?:\.\./|/)?data/[a-zA-Z0-9_/-]+\.json)\1')
js_shard_re = re.compile(r'("data/findings/"\s*\+\s*[a-zA-Z0-9_$]+\s*\+\s*)"\.json"')

html_changed = 0
for path in glob.glob(os.path.join(dist, "**", "*.html"), recursive=True):
    s = open(path, encoding="utf-8").read()
    t = html_re.sub(rf'\g<1>\g<2>?v={ver}\g<3>', s)
    if t != s:
        open(path, "w", encoding="utf-8").write(t)
        html_changed += 1

js_changed = 0
for path in glob.glob(os.path.join(dist, "js", "*.js")):
    if path.endswith("-data.js"):
        continue
    s = open(path, encoding="utf-8").read()
    t = js_data_re.sub(rf'\g<1>\g<2>?v={ver}\g<1>', s)
    t = js_shard_re.sub(rf'\g<1>".json?v={ver}"', t)
    if t != s:
        open(path, "w", encoding="utf-8").write(t)
        js_changed += 1

# 3. Every other stylesheet and script gets a hash of its own content (23 Dec 2026), so a visitor never sees a new page
#    with an old stylesheet. A link that already carries a ?v= keeps it.
own_re = re.compile(r'(\b(?:href|src)=")((?:\.\./|/)?)((?:css|js)/[A-Za-z0-9_-]+\.(?:css|js))(")')
own = {}
for path in glob.glob(os.path.join(dist, "**", "*.html"), recursive=True):
    s = open(path, encoding="utf-8").read()

    def one(m):
        f = os.path.join(dist, m.group(3))
        if not os.path.exists(f):
            return m.group(0)
        if f not in own:
            own[f] = hashlib.sha256(open(f, "rb").read()).hexdigest()[:8]
        return m.group(1) + m.group(2) + m.group(3) + "?v=" + own[f] + m.group(4)
    t = own_re.sub(one, s)
    if t != s:
        open(path, "w", encoding="utf-8").write(t)

print(f"  cache-busted (?v={ver}): {html_changed} HTML file(s), {js_changed} JS file(s)")
PYBUST

cp "$ROOT/.nojekyll" "$DIST/.nojekyll"

echo "Built publishable site in $DIST"
