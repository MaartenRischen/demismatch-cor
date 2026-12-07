#!/usr/bin/env python3
"""Tell Bing and the other IndexNow engines which pages changed (Maarten, 5 Dec 2026, "Go").

Cold reads on 5 Dec showed AI search tools quoting copies of the sites days to weeks old. Bing's index feeds several of
them, so every deploy now pings IndexNow with the pages that changed. The key file sits at the root of both sites
(6b1cdbf5bd38838d51b5fb49935db281.txt, added 4 Dec 2026).

  python3 scripts/indexnow.py changed <before-sha> <after-sha>   pages changed between two commits
  python3 scripts/indexnow.py all                                every URL in both sitemaps
"""
import json, re, subprocess, sys, urllib.request

KEY = "6b1cdbf5bd38838d51b5fb49935db281"
SITES = {  # host: (folder in this repo, sitemap)
    "demismatch.com": ("10truths/", "10truths/sitemap.xml"),
    "cor.demismatch.com": ("", "sitemap.xml"),
}


def url_for(path):
    """Map a changed file to its page URL, or None if it is not a page."""
    if not path.endswith(".html"):
        return None
    if path.startswith("10truths/"):
        host, rel = "demismatch.com", path[len("10truths/"):]
    elif "/" not in path or path.startswith("case/") or path.startswith("search-logs/"):
        host, rel = "cor.demismatch.com", path
    else:
        return None
    if rel.endswith("index.html"):
        rel = rel[: -len("index.html")]
    return host, f"https://{host}/{rel}"


def ping(host, urls):
    urls = sorted(set(urls))[:10000]
    if not urls:
        return
    body = {"host": host, "key": KEY, "keyLocation": f"https://{host}/{KEY}.txt", "urlList": urls}
    req = urllib.request.Request("https://api.indexnow.org/indexnow", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            print(host, len(urls), "urls ->", r.status)
    except urllib.error.HTTPError as e:
        print(host, len(urls), "urls -> HTTP", e.code, e.read()[:300])


def main():
    by_host = {h: [] for h in SITES}
    if sys.argv[1] == "all":
        for host, (_, sm) in SITES.items():
            by_host[host] = re.findall(r"<loc>([^<]+)</loc>", open(sm, encoding="utf-8").read())
    else:
        out = subprocess.run(["git", "diff", "--name-only", sys.argv[2], sys.argv[3]],
                             capture_output=True, text=True).stdout.split()
        for p in out:
            u = url_for(p)
            if u:
                by_host[u[0]].append(u[1])
    for host, urls in by_host.items():
        ping(host, urls)


if __name__ == "__main__":
    main()
