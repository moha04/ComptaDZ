#!/usr/bin/env python3
"""
Pull the finfluencer corpus from the Scopus Search API - no Excel, no CSV, no web UI.

WHY THIS SOLVES YOUR PROBLEM
    If the Scopus interface refuses to export, the API is the legitimate route.
    Your institution's Scopus subscription includes API entitlement; you only need
    a free key.

HOW TO GET THE KEY (5 minutes)
    1. Connect from your university network (or VPN), then open
       https://dev.elsevier.com/apikey/manage
    2. Sign in with your Elsevier / Scopus account -> "Create API Key".
    3. Copy the key. Optionally copy your institutional token from the same page
       (label: "insttoken") - this is what entitles you to full metadata.
    4. Never commit the key. Put it in an environment variable:
         export ELSEVIER_API_KEY=xxxxxxxx
         export ELSEVIER_INSTTOKEN=yyyyyyyy      (optional but recommended)

USAGE
    python3 r/04_scopus_api_pull.py --query-file data/query_s1.txt
    python3 r/04_scopus_api_pull.py --query-file data/query_s1.txt --references
    python3 r/04_scopus_api_pull.py --query "TITLE-ABS-KEY(finfluencer)" --max 50

OUTPUT
    data/scopus_api_corpus.csv     Scopus-compatible columns (VOSviewer + bibliometrix)
    output/scopus_api_log.txt      request log and counts

RATE LIMITS
    Institutional keys usually allow ~20,000 requests/week. The --references flag
    costs one extra request per document, so budget accordingly.
"""

import argparse
import csv
import json
import os
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
os.makedirs(DATA, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

SEARCH = "https://api.elsevier.com/content/search/scopus"
ABSTRACT = "https://api.elsevier.com/content/abstract/doi/{}"

COLS = ["EID", "DOI", "Title", "Year", "Source title", "Volume", "Issue", "Page start",
        "Page end", "Cited by", "Authors", "Affiliations", "Abstract", "Author Keywords",
        "Index Keywords", "References", "Document Type", "Language of Original Document",
        "Link", "Open Access"]


def headers(key, insttoken=None):
    h = {"X-ELS-APIKey": key, "Accept": "application/json",
         "User-Agent": "finfluencer-bibliometric/1.0"}
    if insttoken:
        h["X-ELS-Insttoken"] = insttoken
    return h


def get(url, key, insttoken=None, tries=4):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers(key, insttoken))
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            if attempt == tries - 1:
                raise
            wait = 5 * (attempt + 1)
            print(f"  ! {exc} -- retry in {wait}s", file=sys.stderr)
            time.sleep(wait)


def harvest(query, key, insttoken, page_size=25, cap=None):
    entries, start, total = [], 0, None
    while True:
        params = {"query": query, "count": str(page_size), "start": str(start),
                  "view": "COMPLETE", "httpAccept": "application/json"}
        payload = get(f"{SEARCH}?{urllib.parse.urlencode(params)}", key, insttoken)
        block = payload.get("search-results", {})
        if total is None:
            total = int(block.get("opensearch:totalResults", 0))
            print(f"  total results: {total}")
        batch = block.get("entry", []) or []
        if not batch or (batch[0] and batch[0].get("error")):
            break
        entries.extend(batch)
        start += page_size
        print(f"  {len(entries)}/{total}")
        if start >= total or (cap and len(entries) >= cap):
            break
        time.sleep(0.12)
    return entries


def abstract_for(doi, key, insttoken):
    try:
        payload = get(f"{ABSTRACT.format(urllib.parse.quote(doi, safe=''))}?view=META_ABS",
                      key, insttoken)
        core = (payload.get("abstracts-retrieval-response") or {}).get("coredata", {})
        return core.get("dc:description", "") or ""
    except Exception:  # noqa: BLE001
        return ""


def refs_for(doi, key, insttoken):
    try:
        payload = get(f"{ABSTRACT.format(urllib.parse.quote(doi, safe=''))}?view=REF",
                      key, insttoken)
        refs = (((payload.get("abstracts-retrieval-response") or {})
                 .get("references") or {}).get("reference") or [])
        bits = []
        for r in refs:
            bits.append(" ".join(x for x in [
                r.get("dc:creator", ""),
                (r.get("prism:coverDate") or "")[:4],
                r.get("prism:publicationName", ""),
            ] if x).strip())
        return "; ".join(bits)
    except Exception:  # noqa: BLE001
        return ""


def keyword_list(entry, tag):
    out = []
    for k in (entry.get(tag) or []):
        if isinstance(k, dict):
            val = k.get("$") or k.get("#text") or ""
            if val:
                out.append(val)
    return "; ".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--query", default=None)
    ap.add_argument("--query-file", default=None)
    ap.add_argument("--max", type=int, default=None)
    ap.add_argument("--references", action="store_true",
                    help="fetch the reference list per document (needed for RQ3/TII)")
    args = ap.parse_args()

    key = os.environ.get("ELSEVIER_API_KEY")
    insttoken = os.environ.get("ELSEVIER_INSTTOKEN")
    if not key:
        sys.exit("Set ELSEVIER_API_KEY (see the docstring for how to obtain it).")

    if args.query_file:
        query = open(args.query_file, encoding="utf-8").read().strip()
    elif args.query:
        query = args.query
    else:
        sys.exit("Provide --query or --query-file.")
    query = " ".join(query.split())

    print("querying Scopus ...")
    entries = harvest(query, key, insttoken, cap=args.max)

    rows = []
    for i, e in enumerate(entries, 1):
        doi = e.get("prism:doi", "")
        abstract = e.get("dc:description", "") or (abstract_for(doi, key, insttoken) if doi else "")
        refs = refs_for(doi, key, insttoken) if (args.references and doi) else ""
        rows.append({
            "EID": e.get("eid", ""),
            "DOI": doi,
            "Title": e.get("dc:title", ""),
            "Year": (e.get("prism:coverDate") or "")[:4],
            "Source title": e.get("prism:publicationName", ""),
            "Volume": e.get("prism:volume", ""),
            "Issue": e.get("prism:issueIdentifier", ""),
            "Page start": e.get("prism:pageRange", "").split("-")[0] if e.get("prism:pageRange") else "",
            "Page end": e.get("prism:pageRange", "").split("-")[-1] if e.get("prism:pageRange") else "",
            "Cited by": e.get("citedby-count", ""),
            "Authors": "; ".join(
                a.get("given-name", "") + " " + a.get("surname", "")
                for a in ((e.get("author") or []))),
            "Affiliations": "; ".join(
                (a.get("affiliation") or [{}])[0].get("affilname", "")
                for a in (e.get("author") or []) if a.get("affiliation")),
            "Abstract": abstract,
            "Author Keywords": keyword_list(e, "authkeywords"),
            "Index Keywords": "",
            "References": refs,
            "Document Type": e.get("subtypeDescription", ""),
            "Language of Original Document": e.get("language", ""),
            "Link": ((e.get("link") or [{}])[0].get("prism:url", "")),
            "Open Access": e.get("openaccessFlag", ""),
        })
        if i % 25 == 0:
            print(f"  enriched {i}/{len(entries)}")

    path = os.path.join(DATA, "scopus_api_corpus.csv")
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        w.writerows(rows)

    with open(os.path.join(OUT, "scopus_api_log.txt"), "w", encoding="utf-8") as fh:
        fh.write(f"query: {query}\nretrieved: {len(rows)}\nreferences: {args.references}\n")
    print(f"wrote {path} ({len(rows)} records)")


if __name__ == "__main__":
    main()
