#!/usr/bin/env python3
"""
Build an analysis-ready finfluencer corpus WITHOUT any Scopus export.

WHY
    Scopus export can be disabled for an institutional account, and scraping the
    Scopus web UI violates its terms of use and breaks as soon as the session ends.
    OpenAlex is an open scholarly index with the fields a bibliometric study needs:
    DOIs, abstracts, author keywords, referenced works, sources, countries.

WHAT THIS PRODUCES
    data/openalex_corpus.csv            tidy records (one row per work)
    data/scopus_style_from_openalex.csv  Scopus-column-compatible file -> opens
                                         directly in VOSviewer and is read by
                                         bibliometrix::convert2df(dbsource="scopus")
    output/openalex_sources.csv          every source + finance classification
    output/pilot_FVS.csv                 finance venue share by year
    output/pilot_constructs.csv          BFII per construct
    output/pilot_summary.txt             the headline numbers

USAGE
    pip install requests          # or use --no-requests to fall back to urllib
    python3 r/03_openalex_corpus_builder.py --mailto you@univ-constantine.dz
    # optional: add your own key for a higher daily budget
    python3 r/03_openalex_corpus_builder.py --mailto ... --api-key KEY

    # rebuild only the diagnostics from an existing corpus
    python3 r/03_openalex_corpus_builder.py --from-cache

NOTE ON PRECISION
    OpenAlex search is stemmed, so "financial influencer" also matches
    "financial influence". The finance-domain conjunction below suppresses most
    of that noise, but the resulting corpus is a BENCHMARK, not a substitute for
    human screening. Report it as an independent replication / pilot, and run the
    PRISMA screening on top before publication.
"""

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
os.makedirs(DATA, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

API = "https://api.openalex.org"

INFLUENCER_TERMS = ["finfluencer", '"financial influencer"', '"finance influencer"']
FINANCE_TERMS = ["invest", '"stock market"', '"personal finance"', '"financial advice"',
                 '"retail investor"', '"financial literacy"']
YEARS = "2015-2026"

SELECT = ",".join([
    "id", "doi", "display_name", "publication_year", "type", "cited_by_count",
    "authorships", "primary_location", "abstract_inverted_index",
    "referenced_works", "keywords", "topics", "language", "biblio", "open_access",
])

DOCTYPE_MAP = {
    "article": "ar", "review": "re", "book-chapter": "ch", "conference-paper": "cp",
    "book": "bk", "preprint": "ar", "dataset": "ot", "editorial": "ed",
    "letter": "le", "erratum": "er", "report": "rp", "dissertation": "ch",
}


# --------------------------------------------------------------------------- #
# HTTP
# --------------------------------------------------------------------------- #
def fetch(url, tries=5):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "finfluencer-bibliometric/1.0"})
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            if attempt == tries - 1:
                raise
            wait = 3 * (attempt + 1)
            print(f"  ! {exc} -- retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)


def build_filter():
    a = "|".join(INFLUENCER_TERMS)
    b = "|".join(FINANCE_TERMS)
    return (f"title_and_abstract.search:{a},"
            f"title_and_abstract.search:{b},"
            f"publication_year:{YEARS}")


def harvest(mailto, api_key=None, page_size=200):
    records, cursor, page = [], "*", 0
    flt = build_filter()
    while cursor:
        params = {"filter": flt, "per-page": str(page_size), "cursor": cursor,
                  "select": SELECT, "mailto": mailto}
        if api_key:
            params["api_key"] = api_key
        payload = fetch(f"{API}/works?{urllib.parse.urlencode(params)}")
        records.extend(payload.get("results", []))
        total = payload.get("meta", {}).get("count")
        cursor = payload.get("meta", {}).get("next_cursor")
        page += 1
        print(f"  page {page}: {len(records)}/{total}")
        if not cursor:
            break
        time.sleep(0.15)
    print(f"  harvested {len(records)} records")
    return records


# --------------------------------------------------------------------------- #
# Normalisation
# --------------------------------------------------------------------------- #
def abstract_from_inverted(inv):
    if not inv:
        return ""
    slots = []
    for word, positions in inv.items():
        for p in positions:
            slots.append((p, word))
    return " ".join(w for _, w in sorted(slots))


def source_of(rec):
    """Return (display_name, openalex_id, type, issn_l, publisher)."""
    src = (rec.get("primary_location") or {}).get("source") or {}
    return (src.get("display_name") or "",
            src.get("id") or "",
            src.get("type") or "",
            src.get("issn_l") or "",
            src.get("host_organization_name") or "")


def countries_of(rec):
    out = []
    for a in rec.get("authorships") or []:
        for c in a.get("countries") or []:
            out.append(c.rsplit("/", 1)[-1])
    return sorted(set(out))


def keywords_of(rec):
    kws = [k.get("display_name", "") for k in (rec.get("keywords") or []) if k.get("display_name")]
    if not kws:  # fall back to topics
        for t in rec.get("topics") or []:
            if t.get("display_name"):
                kws.append(t["display_name"])
            if len(kws) >= 6:
                break
    return kws[:8]


def topics_of(rec):
    names = []
    for t in rec.get("topics") or []:
        for key in ("display_name",):
            if t.get(key):
                names.append(t[key])
        for k in ("field", "subfield", "domain"):
            if (t.get(k) or {}).get("display_name"):
                names.append(t[k]["display_name"])
    return sorted(set(names))


# --------------------------------------------------------------------------- #
# Finance classification of sources
# --------------------------------------------------------------------------- #
FINANCE_MARKERS = ("financ", "banking", "accounting", "investment", "portfolio",
                   "asset pricing", "financial economics", "risk management",
                   "corporate governance", "money and finance", "stock market")


def classify_sources(source_ids, mailto, api_key=None, cache_path=None):
    """Return {source_id: (display_name, type, is_finance, topics)} using OpenAlex source topics."""
    cache = {}
    if cache_path and os.path.exists(cache_path):
        with open(cache_path, newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                cache[row["source_id"]] = row
        print(f"  source cache: {len(cache)} entries")

    todo = [s for s in source_ids if s and s not in cache]
    for i in range(0, len(todo), 50):
        chunk = todo[i:i + 50]
        ids = "|".join(c.rsplit("/", 1)[-1] for c in chunk)
        params = {"filter": f"openalex_id:{ids}", "per-page": "50",
                  "select": "id,display_name,type,topics,x_concepts,host_organization_name",
                  "mailto": mailto}
        if api_key:
            params["api_key"] = api_key
        payload = fetch(f"{API}/sources?{urllib.parse.urlencode(params)}")
        for s in payload.get("results", []):
            blob = " ".join(
                [s.get("display_name") or ""]
                + [t.get("display_name", "") for t in (s.get("topics") or [])]
                + [(t.get("field") or {}).get("display_name", "") for t in (s.get("topics") or [])]
                + [(t.get("domain") or {}).get("display_name", "") for t in (s.get("topics") or [])]
                + [c.get("display_name", "") for c in (s.get("x_concepts") or [])]
            ).lower()
            is_fin = int(any(m in blob for m in FINANCE_MARKERS))
            cache[s["id"]] = {
                "source_id": s["id"],
                "source": s.get("display_name") or "",
                "source_type": s.get("type") or "",
                "is_finance_auto": str(is_fin),
                "host": s.get("host_organization_name") or "",
                "topics": "; ".join([t.get("display_name", "") for t in (s.get("topics") or [])][:5]),
            }
        time.sleep(0.15)
        print(f"  classified sources {min(i + 50, len(todo))}/{len(todo)}")

    if cache_path:
        with open(cache_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=["source_id", "source", "source_type",
                                               "is_finance_auto", "host", "topics"])
            w.writeheader()
            for row in cache.values():
                w.writerow(row)
    return cache


# --------------------------------------------------------------------------- #
# Construct detection (mirrors the R pipeline's Tier-1 lexicon)
# --------------------------------------------------------------------------- #
def load_lexicon():
    path = os.path.join(ROOT, "04_lexicon_constructs.csv")
    rows = []
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            terms = [t.strip() for t in (row["tier1_strict_terms"] or "").split(";") if t.strip()]
            if terms:
                rows.append((row["construct_id"], row["construct_label_en"], terms))
    return rows


def detect_constructs(corpus, lexicon):
    texts = [f"{r['title']} {r['abstract']}".lower() for r in corpus]
    out = []
    for cid, label, terms in lexicon:
        pat = re.compile(r"\b(" + "|".join(re.escape(t) for t in terms) + r")\b", re.IGNORECASE)
        n = sum(1 for t in texts if pat.search(t))
        out.append({"construct_id": cid, "construct": label, "n_docs": n,
                    "p_c": round(n / max(len(corpus), 1), 4)})
    return sorted(out, key=lambda r: -r["p_c"])


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mailto", required=True)
    ap.add_argument("--api-key", default=None)
    ap.add_argument("--from-cache", action="store_true",
                    help="reuse data/openalex_corpus.csv instead of re-querying")
    args = ap.parse_args()

    corpus_path = os.path.join(DATA, "openalex_corpus.csv")
    fields = ["openalex_id", "doi", "title", "year", "type", "cited_by_count", "source_id",
              "source", "source_type", "issn", "publisher", "volume", "issue",
              "pages_start", "pages_end", "authors", "countries", "keywords", "topics",
              "abstract", "references", "language"]

    if args.from_cache and os.path.exists(corpus_path):
        with open(corpus_path, newline="", encoding="utf-8") as fh:
            corpus = list(csv.DictReader(fh))
        print(f"loaded {len(corpus)} records from cache")
    else:
        print("harvesting OpenAlex ...")
        recs = harvest(args.mailto, args.api_key)
        corpus = []
        for r in recs:
            sname, sid, stype, issn, publisher = source_of(r)
            bib = r.get("biblio") or {}
            corpus.append({
                "openalex_id": r.get("id", ""),
                "doi": (r.get("doi") or "").replace("https://doi.org/", ""),
                "title": r.get("display_name") or "",
                "year": r.get("publication_year") or "",
                "type": r.get("type") or "",
                "cited_by_count": r.get("cited_by_count") or 0,
                "source_id": sid,
                "source": sname,
                "source_type": stype,
                "issn": issn,
                "publisher": publisher,
                "volume": bib.get("volume") or "",
                "issue": bib.get("issue") or "",
                "pages_start": bib.get("first_page") or "",
                "pages_end": bib.get("last_page") or "",
                "authors": "; ".join(a.get("author", {}).get("display_name", "")
                                     for a in (r.get("authorships") or [])),
                "countries": "; ".join(countries_of(r)),
                "keywords": "; ".join(keywords_of(r)),
                "topics": "; ".join(topics_of(r)),
                "abstract": abstract_from_inverted(r.get("abstract_inverted_index")),
                "references": "; ".join(r.get("referenced_works") or []),
                "language": r.get("language") or "",
            })
        with open(corpus_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=fields)
            w.writeheader()
            w.writerows(corpus)
        print(f"wrote {corpus_path} ({len(corpus)} records)")

    # ---- source classification -> FVS ------------------------------------- #
    print("classifying sources ...")
    src_cache = classify_sources({c["source_id"] for c in corpus if c["source_id"]},
                                 args.mailto, args.api_key,
                                 os.path.join(OUT, "openalex_sources.csv"))
    for c in corpus:
        info = src_cache.get(c["source_id"]) or {}
        c["is_finance"] = info.get("is_finance_auto", "0")

    fvs = {}
    for c in corpus:
        y = int(c["year"]) if str(c["year"]).isdigit() else 0
        rec = fvs.setdefault(y, {"year": y, "finance": 0, "non_finance": 0})
        rec["finance" if c["is_finance"] == "1" else "non_finance"] += 1
    with open(os.path.join(OUT, "pilot_FVS.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["year", "finance", "non_finance", "total", "FVS"])
        for y in sorted(fvs):
            r = fvs[y]
            tot = r["finance"] + r["non_finance"]
            w.writerow([y, r["finance"], r["non_finance"], tot,
                        f"{r['finance'] / tot:.4f}" if tot else ""])

    n_fin = sum(1 for c in corpus if c["is_finance"] == "1")
    overall_fvs = n_fin / max(len(corpus), 1)

    # ---- constructs -> BFII ---------------------------------------------- #
    print("detecting constructs ...")
    lex = load_lexicon()
    cons = detect_constructs(corpus, lex)
    with open(os.path.join(OUT, "pilot_constructs.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["construct_id", "construct", "n_docs", "p_c"])
        w.writeheader()
        w.writerows(cons)
    bfii = sum(r["p_c"] for r in cons) / max(len(cons), 1)

    # ---- Scopus-compatible export for VOSviewer / bibliometrix ------------ #
    scopus_cols = ["Authors", "Author full names", "Author(s) ID", "Title", "Year",
                   "Source title", "Volume", "Issue", "Art. no.", "Page start", "Page end",
                   "Page count", "Cited by", "DOI", "Link", "Affiliations",
                   "Authors with affiliations", "Abstract", "Author Keywords",
                   "Index Keywords", "References", "Correspondence Address", "Publisher",
                   "ISSN", "ISBN", "CODEN", "PubMed ID", "Language of Original Document",
                   "Abbreviated Source Title", "Document Type", "Publication Stage",
                   "Open Access", "Source", "EID"]
    with open(os.path.join(DATA, "scopus_style_from_openalex.csv"), "w", newline="",
              encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=scopus_cols)
        w.writeheader()
        for c in corpus:
            w.writerow({
                "Authors": c["authors"],
                "Title": c["title"],
                "Year": c["year"],
                "Source title": c["source"],
                "Cited by": c["cited_by_count"],
                "DOI": c["doi"],
                "Link": c["openalex_id"],
                "Abstract": c["abstract"],
                "Author Keywords": c["keywords"],
                "Index Keywords": c["topics"],
                "References": c["references"],
                "Language of Original Document": c["language"],
                "Abbreviated Source Title": c["source"],
                "Document Type": DOCTYPE_MAP.get(c["type"], "ot"),
                "Source": "OpenAlex",
                "EID": c["openalex_id"].rsplit("/", 1)[-1],
            })

    # ---- country concentration ------------------------------------------- #
    cc = Counter()
    for c in corpus:
        for code in (c["countries"] or "").split("; "):
            if code:
                cc[code] += 1
    total_assign = sum(cc.values()) or 1
    top = cc.most_common(10)
    hhi = sum((v / total_assign) ** 2 for v in cc.values())

    lines = [
        f"corpus size (OpenAlex benchmark)      : {len(corpus)}",
        f"finance sources (auto-classified)     : {n_fin}  -> FVS = {overall_fvs:.3f}",
        f"BFII (mean construct penetration)     : {bfii:.4f}",
        "top countries                         : " + ", ".join(f"{k}={v}" for k, v in top),
        f"country HHI                           : {hhi:.4f}",
        "",
        "construct penetration:",
    ] + [f"  {r['construct']:<45} {r['n_docs']:>4}  {r['p_c']:.3f}" for r in cons]
    text = "\n".join(lines)
    with open(os.path.join(OUT, "pilot_summary.txt"), "w", encoding="utf-8") as fh:
        fh.write(text + "\n")
    print("\n" + text)

    print("\nNext:")
    print("  Rscript r/01_bibliometrix_pipeline.R   (point it at data/scopus_style_from_openalex.csv)")
    print("  open data/scopus_style_from_openalex.csv in VOSviewer (Scopus format)")


if __name__ == "__main__":
    main()
