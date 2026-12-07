#!/usr/bin/env python3
"""Auto-generate sitemap.xml for cor.demismatch.com from live HTML pages.

Includes:
  - active root HTML pages (skips 404.html, redirect stubs, noindex pages)
  - active case/*.html pages (skips noindex redirect stubs)
  - all search-logs/*.html pages

Uses git log last-modified date per file (falling back to snapshot built_at or today UTC).
"""
import argparse
import datetime
import glob
import json
import os
import re
import subprocess

BASE_URL = "https://cor.demismatch.com"

ROOT_ORDER = [
    "index.html",
    "about.html",
    "derivation.html",
    "mechanisms.html",
    "mechanism.html",
    "corpus.html",
    "the-gap.html",
    "reference.html",
    "faq.html",
    "bridge-paper.html",
    "constitutional.html",
    "programme.html",
    "objections.html",
    "rerun.html",
    "search-logs.html",
    "mindmap.html",
]


def is_indexable(path):
    try:
        head = open(path, encoding="utf-8", errors="ignore").read(4096).lower()
    except OSError:
        return False
    if 'name="robots"' in head and "noindex" in head:
        return False
    if 'http-equiv="refresh"' in head:
        return False
    return True


def git_lastmod(root, rel, fallback):
    try:
        out = subprocess.run(
            ["git", "-C", root, "log", "-1", "--format=%cs", "--", rel],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout.strip()
        if re.match(r"^\d{4}-\d{2}-\d{2}$", out):
            return out
    except Exception:
        pass
    return fallback


def build_sitemap(root, out_path=None):
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    snap_date = today
    snap_path = os.path.join(root, "data", "snapshot.json")
    if os.path.exists(snap_path):
        try:
            b = (json.load(open(snap_path, encoding="utf-8")).get("meta") or {}).get("built_at")
            if b:
                snap_date = str(b)[:10]
        except Exception:
            pass

    urls = []
    seen = set()

    def add(rel):
        if rel in seen:
            return
        full = os.path.join(root, rel)
        if not os.path.isfile(full) or not is_indexable(full):
            return
        seen.add(rel)
        loc = f"{BASE_URL}/" if rel == "index.html" else f"{BASE_URL}/{rel}"
        lm = git_lastmod(root, rel, snap_date)
        # Dynamic data-backed pages should never report older than the snapshot date
        if rel in ("index.html", "corpus.html", "mechanisms.html", "mechanism.html", "the-gap.html", "derivation.html", "reference.html", "mindmap.html"):
            if lm < snap_date:
                lm = snap_date
        urls.append((loc, lm))

    for f in ROOT_ORDER:
        add(f)

    for p in sorted(glob.glob(os.path.join(root, "case", "*.html"))):
        add(os.path.relpath(p, root))

    for p in sorted(glob.glob(os.path.join(root, "search-logs", "*.html"))):
        add(os.path.relpath(p, root))

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for loc, lm in urls:
        lines.append(f"  <url><loc>{loc}</loc><lastmod>{lm}</lastmod></url>")
    lines.append("</urlset>")
    xml = "\n".join(lines) + "\n"

    dest = out_path or os.path.join(root, "sitemap.xml")
    with open(dest, "w", encoding="utf-8") as f:
        f.write(xml)
    print(f"  sitemap built: {len(urls)} URLs -> {dest}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    build_sitemap(args.root, args.out)


if __name__ == "__main__":
    main()
