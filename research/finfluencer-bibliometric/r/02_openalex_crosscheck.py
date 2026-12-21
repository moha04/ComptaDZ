#!/usr/bin/env python3
"""
OpenAlex + Crossref triangulation for the finfluencer / behavioural-finance corpus.

WHY THIS EXISTS
    SNDL does not provide Web of Science, and Scopus is only reachable through an
    institutional login. OpenAlex and Crossref are open APIs, so this script can be
    run from anywhere and gives you an independent estimate of corpus size,
    venue distribution and growth. Use it to (a) disclose coverage limitations and
    (b) sanity-check the Scopus corpus, not to replace it.

USAGE
    python3 r/02_openalex_crosscheck.py --mailto you@univ-constantine.dz
    # optional: point it at your Scopus export to compute overlap
    python3 r/02_openalex_crosscheck.py --scopus data/scopus_final.csv

OUTPUT (in research/finfluencer-bibliometric/output/)
    openalex_annual.csv          annual output, 2010-2026
    openalex_sources.csv         top sources + finance/non-finance classification
    openalex_overlap.txt         DOI overlap between OpenAlex and the Scopus export
    openalex_records.json        raw records (for audit)
"""

import argparse
import collections
import csv
import json
import os
import time
import urllib.parse
import urllib.request

BASE = "https://api.openalex.org/works"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "output")
DATA = os.path.join(ROOT, "data")
os.makedirs(OUT, exist_ok=True)

# Finfluencer vocabulary, OpenAlex search syntax (searches title+abstract+fulltext)
QUERY = (
    '("finfluencer" OR "finfluencers" OR "financial influencer" OR "financial influencers" '
    'OR "finance influencer" OR "finance influencers" OR "financial youtuber" '
    'OR "investing influencer" OR "stock influencer" OR "fintwit")'
)
FILTER = "from_publication_date:2010-01-01,to_publication_date:2026-12-31"


def get(url, tries=4):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            if attempt == tries - 1:
                raise
            print(f"  retry {attempt+1}/{tries}: {exc}")
            time.sleep(2 * (attempt + 1))


def fetch_all(mailto):
    records, cursor, page = [], "*", 0
    while cursor:
        params = {
            "search": QUERY,
            "filter": FILTER,
            "per-page": "200",
            "cursor": cursor,
            "mailto": mailto,
        }
        url = f"{BASE}?{urllib.parse.urlencode(params)}"
        payload = get(url)
        page += 1
        records.extend(payload.get("results", []))
        cursor = payload.get("meta", {}).get("next_cursor")
        print(f"  page {page}: {len(records)} / {payload['meta']['count']} records")
        if not cursor:
            break
        time.sleep(0.2)
    return records


def is_finance_source(source):
    """Heuristic: OpenAlex carries no ASJC, so use concept/topic tags on the source."""
    if not source:
        return False
    blob = " ".join(
        str(x).lower()
        for x in (
            (source.get("display_name") or ""),
            [c.get("display_name") for c in (source.get("x_concepts") or [])],
        )
    )
    finance_markers = ("financ", "banking", "accounting", "investment", "portfolio",
                       "journal of risk and", "financial economics", "asset pricing")
    return any(m in blob for m in finance_markers)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mailto", required=True, help="your email (OpenAlex polite pool)")
    ap.add_argument("--scopus", default=None, help="path to scopus_final.csv for overlap")
    args = ap.parse_args()

    print("Querying OpenAlex ...")
    recs = fetch_all(args.mailto)
    with open(os.path.join(OUT, "openalex_records.json"), "w", encoding="utf-8") as fh:
        json.dump(recs, fh, ensure_ascii=False)

    annual = collections.Counter(int(r["publication_year"]) for r in recs
                                 if r.get("publication_year"))
    with open(os.path.join(OUT, "openalex_annual.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["year", "n"])
        for year in range(2010, 2027):
            w.writerow([year, annual.get(year, 0)])

    src = collections.Counter()
    src_fin = {}
    for r in recs:
        s = ((r.get("primary_location") or {}).get("source") or {})
        name = s.get("display_name") or "unknown"
        src[name] += 1
        src_fin[name] = is_finance_source(s)
    total = sum(src.values()) or 1
    fin_share = sum(v for k, v in src.items() if src_fin[k]) / total
    with open(os.path.join(OUT, "openalex_sources.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["source", "n", "finance_source_flag"])
        for name, n in src.most_common():
            w.writerow([name, n, int(src_fin[name])])
    print(f"  documents = {len(recs)} | heuristic finance-source share = {fin_share:.1%}")

    if args.scopus and os.path.exists(args.scopus):
        scopus_dois = set()
        with open(args.scopus, newline="", encoding="utf-8", errors="replace") as fh:
            for row in csv.DictReader(fh):
                doi = (row.get("DOI") or "").strip().lower()
                if doi:
                    scopus_dois.add(doi)
        oa_dois = {str(r.get("doi") or "").replace("https://doi.org/", "").lower()
                   for r in recs}
        oa_dois.discard("")
        both = scopus_dois & oa_dois
        lines = [
            f"Scopus DOIs           : {len(scopus_dois)}",
            f"OpenAlex DOIs         : {len(oa_dois)}",
            f"Overlap (both)        : {len(both)}",
            f"Scopus only           : {len(scopus_dois - oa_dois)}",
            f"OpenAlex only         : {len(oa_dois - scopus_dois)}",
            f"Overlap / Scopus      : {len(both)/max(len(scopus_dois),1):.1%}",
        ]
        with open(os.path.join(OUT, "openalex_overlap.txt"), "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
        print("\n".join("  " + x for x in lines))
    else:
        print("  (no --scopus given: overlap not computed)")

    print(f"Done. Outputs in {OUT}")


if __name__ == "__main__":
    main()
