#!/usr/bin/env python3
"""
Rebuild a Scopus-style export file from a list of article TITLES.

WORKFLOW THIS SUPPORTS
    You cannot export from Scopus. You do have the titles (screenshots, copied
    page text, or a hand-typed list). This script resolves each title against
    OpenAlex, recovers the metadata Scopus would have given you, and writes a
    file in Scopus column order -- which opens directly in VOSviewer and is read
    by bibliometrix::convert2df(dbsource="scopus", format="csv").

    title list  ->  OpenAlex title search  ->  fuzzy match  ->  Scopus-style CSV

USAGE
    # 1. paste your titles (one per line, or TSV with header title<TAB>year<TAB>source)
    #    into data/titles.tsv, then:
    python3 r/06_rebuild_from_titles.py --input data/titles.tsv --mailto you@univ-constantine.dz

    # with an API key (higher daily budget, recommended for 500+ titles)
    python3 r/06_rebuild_from_titles.py --input data/titles.tsv --mailto you@... --api-key KEY

OUTPUT
    data/rebuilt_from_titles.csv        Scopus-style CSV (only accepted matches)
    output/title_match_report.csv       every input title + score + decision
    data/needs_review.tsv               ambiguous matches for a human to confirm
    data/unmatched_titles.txt           titles OpenAlex could not resolve

WHAT IS NOT RECOVERABLE (disclose in the methods section)
    - Scopus "Author Keywords" and "Index Keywords": OpenAlex supplies its own
      algorithmic `keywords` and `topics` instead. Semantically close, not equal.
    - Scopus EID, Scopus citation counts, Scopus reference strings.
      References come back as OpenAlex work IDs -- enough for bibliographic
      coupling and co-citation, not for a human-readable reference list.
    - Abstracts are present for most records but missing for a minority of
      publishers. Missing abstracts bias construct-penetration estimates
      DOWNWARD, so always report the abstract-availability rate.
"""

import argparse
import csv
import difflib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
os.makedirs(DATA, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

API = "https://api.openalex.org"
SELECT = ",".join(["id", "doi", "display_name", "publication_year", "type",
                   "cited_by_count", "authorships", "primary_location", "biblio",
                   "abstract_inverted_index", "keywords", "topics", "language"])

DOCTYPE_MAP = {"article": "ar", "review": "re", "book-chapter": "ch",
               "conference-paper": "cp", "book": "bk", "preprint": "ar",
               "dataset": "ot", "editorial": "ed", "letter": "le", "report": "rp"}

ACCEPT, REVIEW = 0.90, 0.78


# --------------------------------------------------------------------------- #
def norm_title(t):
    t = unicodedata.normalize("NFKD", str(t or ""))
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = t.lower().replace("&", " and ")
    t = re.sub(r"[^a-z0-9\s]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


STOPWORDS = {"a", "an", "and", "the", "of", "or", "in", "on", "for", "to", "with",
             "at", "by", "from", "as", "is", "are", "be", "its", "their", "this",
             "that", "does", "do", "how", "why", "what"}


def content_tokens(t):
    return [w for w in norm_title(t).split() if w not in STOPWORDS and len(w) > 2]


def _coverage(a, b):
    """Fraction of the input's content tokens that appear in the candidate.

    Handles the common case where a screenshot truncates a long title: the
    visible fragment is fully contained in the candidate even though the plain
    string ratio is only ~0.8.
    """
    ta, tb = set(content_tokens(a)), set(content_tokens(b))
    if len(ta) < 3 or not tb:
        return 0.0
    inter = ta & tb
    if len(inter) < 3:
        return 0.0
    return len(inter) / len(ta)


def similarity(a, b):
    ratio = difflib.SequenceMatcher(None, norm_title(a), norm_title(b)).ratio()
    cov = _coverage(a, b)
    score = max(ratio, round(cov * 0.95, 4))
    # guard: a very short fragment of a much longer candidate must not auto-pass
    if cov >= 0.99 and len(content_tokens(a)) < 0.35 * max(len(content_tokens(b)), 1) and ratio < 0.55:
        score = min(score, 0.85)
    return round(score, 4)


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
            print(f"  ! {exc} -- retry in {wait}s", file=sys.stderr)
            time.sleep(wait)


def api_get(path, params, api_key):
    if api_key:
        params["api_key"] = api_key
    return fetch(f"{API}{path}?{urllib.parse.urlencode(params)}")


# --------------------------------------------------------------------------- #
# Resolution: three progressively looser attempts
# --------------------------------------------------------------------------- #
def resolve(title, mailto, api_key):
    clean = re.sub(r"\s+", " ", str(title)).strip()
    head = " ".join(clean.split()[:10])
    attempts = [
        ("phrase", "/works", {"filter": f'display_name.search:"{clean}"',
                              "select": SELECT, "per-page": "5", "mailto": mailto}),
        ("short-phrase", "/works", {"filter": f'display_name.search:"{head}"',
                                    "select": SELECT, "per-page": "5", "mailto": mailto}),
        ("relevance", "/works", {"search": clean, "select": SELECT,
                                 "per-page": "8", "mailto": mailto}),
    ]
    best = None
    for mode, path, params in attempts:
        try:
            payload = api_get(path, params, api_key)
        except Exception as exc:  # noqa: BLE001
            print(f"  ! lookup failed ({mode}): {exc}", file=sys.stderr)
            continue
        for cand in payload.get("results", []) or []:
            score = similarity(clean, cand.get("display_name", ""))
            if best is None or score > best["score"]:
                best = {"mode": mode, "score": round(score, 4), "work": cand}
        if best and best["score"] >= ACCEPT:
            break
        time.sleep(0.1)
    return best


# --------------------------------------------------------------------------- #
def abstract_from_inverted(inv):
    if not inv:
        return ""
    slots = sorted((p, w) for w, ps in inv.items() for p in ps)
    return " ".join(w for _, w in slots)


def row_from_work(work):
    src = (work.get("primary_location") or {}).get("source") or {}
    bib = work.get("biblio") or {}
    authors, insts, countries = [], [], set()
    for a in work.get("authorships") or []:
        nm = (a.get("author") or {}).get("display_name")
        if nm:
            authors.append(nm)
        for inst in a.get("institutions") or []:
            if inst.get("display_name"):
                insts.append(inst["display_name"])
        for c in a.get("countries") or []:
            countries.add(c)
    return {
        "Authors": "; ".join(authors),
        "Title": work.get("display_name") or "",
        "Year": work.get("publication_year") or "",
        "Source title": src.get("display_name") or "",
        "Volume": bib.get("volume") or "",
        "Issue": bib.get("issue") or "",
        "Page start": bib.get("first_page") or "",
        "Page end": bib.get("last_page") or "",
        "Cited by": work.get("cited_by_count") or 0,
        "DOI": (work.get("doi") or "").replace("https://doi.org/", ""),
        "Link": work.get("id") or "",
        "Affiliations": "; ".join(sorted(set(insts))),
        "Authors with affiliations": "; ".join(sorted(set(insts))),
        "Abstract": abstract_from_inverted(work.get("abstract_inverted_index")),
        "Author Keywords": "; ".join(k.get("display_name", "")
                                     for k in (work.get("keywords") or [])),
        "Index Keywords": "; ".join(t.get("display_name", "")
                                    for t in (work.get("topics") or [])),
        "References": "",  # filled in a second pass if --references is given
        "Correspondence Address": ", ".join(sorted(countries)),
        "Publisher": src.get("host_organization_name") or "",
        "ISSN": src.get("issn_l") or "",
        "Language of Original Document": work.get("language") or "",
        "Abbreviated Source Title": src.get("display_name") or "",
        "Document Type": DOCTYPE_MAP.get(work.get("type"), "ot"),
        "Publication Stage": "Final",
        "Open Access": "1" if (work.get("open_access") or {}).get("is_oa") else "0",
        "Source": "OpenAlex",
        "EID": (work.get("id") or "").rsplit("/", 1)[-1],
        "Title_shown_on_screenshot": "",
        "Match_score": "",
        "Match_mode": "",
    }


COLS = ["Authors", "Title", "Year", "Source title", "Volume", "Issue", "Page start",
        "Page end", "Cited by", "DOI", "Link", "Affiliations", "Authors with affiliations",
        "Abstract", "Author Keywords", "Index Keywords", "References",
        "Correspondence Address", "Publisher", "ISSN", "Language of Original Document",
        "Abbreviated Source Title", "Document Type", "Publication Stage", "Open Access",
        "Source", "EID", "Title_shown_on_screenshot", "Match_score", "Match_mode"]


# --------------------------------------------------------------------------- #
def read_titles(path):
    """Accepts .tsv/.txt (one title per line) or .csv with a header."""
    with open(path, newline="", encoding="utf-8", errors="replace") as fh:
        raw = fh.read()
    if not raw.strip():
        sys.exit("input file is empty")
    lines = [ln for ln in raw.splitlines() if ln.strip()]
    delim = "\t" if "\t" in raw else ("," if raw.count(",") > len(lines) else None)
    if delim:
        reader = csv.DictReader(lines, delimiter=delim)
        field_names = reader.fieldnames or []
        key = next((f for f in field_names
                    if f and f.strip().lower() in ("title", "titles", "article title",
                                                   "document title", "العنوان")), None)
        if key:
            return [{"title": r.get(key, ""),
                     "year_hint": r.get("year") or r.get("Year") or "",
                     "source_hint": r.get("source") or r.get("Source") or ""}
                    for r in reader if (r.get(key) or "").strip()]
    return [{"title": ln.strip(), "year_hint": "", "source_hint": ""} for ln in lines]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--mailto", required=True)
    ap.add_argument("--api-key", default=None)
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--references", action="store_true",
                    help="second pass: fetch referenced_works per matched DOI")
    args = ap.parse_args()

    items = read_titles(args.input)
    if args.limit:
        items = items[:args.limit]
    print(f"titles to resolve: {len(items)}")

    accepted, review, unmatched, report = [], [], [], []
    seen = set()

    for i, item in enumerate(items, 1):
        title = item["title"]
        best = resolve(title, args.mailto, args.api_key)
        decision, work, score, mode = "unmatched", None, 0.0, ""
        if best:
            score, mode, work = best["score"], best["mode"], best["work"]
            decision = "accept" if score >= ACCEPT else ("review" if score >= REVIEW else "unmatched")
        if decision != "unmatched":
            w_year = work.get("publication_year")
            hint = str(item.get("year_hint") or "").strip()
            if hint.isdigit() and w_year and abs(int(hint) - int(w_year)) > 1:
                decision = "review"

        report.append({
            "n": i,
            "input_title": title,
            "matched_title": (work or {}).get("display_name", ""),
            "doi": ((work or {}).get("doi") or "").replace("https://doi.org/", ""),
            "year_input": item.get("year_hint", ""),
            "year_matched": (work or {}).get("publication_year", ""),
            "score": score,
            "mode": mode,
            "decision": decision,
        })

        if decision == "accept" and work:
            key = work.get("id")
            if key not in seen:
                seen.add(key)
                r = row_from_work(work)
                r["Title_shown_on_screenshot"] = title
                r["Match_score"] = score
                r["Match_mode"] = mode
                accepted.append(r)
        elif decision == "review" and work:
            review.append({"input_title": title,
                           "matched_title": work.get("display_name", ""),
                           "doi": (work.get("doi") or "").replace("https://doi.org/", ""),
                           "score": score})
        else:
            unmatched.append(title)

        if i % 20 == 0:
            print(f"  {i}/{len(items)}  accepted={len(accepted)} review={len(review)} "
                  f"unmatched={len(unmatched)}")
        time.sleep(0.08)

    # optional second pass for references
    if args.references:
        print("fetching references ...")
        for j, r in enumerate(accepted, 1):
            oid = r["EID"]
            try:
                w = api_get(f"/works/{oid}", {"select": "id,referenced_works"}, args.api_key)
                r["References"] = "; ".join(w.get("referenced_works") or [])
            except Exception:  # noqa: BLE001
                pass
            if j % 25 == 0:
                print(f"  refs {j}/{len(accepted)}")
            time.sleep(0.08)

    with open(os.path.join(DATA, "rebuilt_from_titles.csv"), "w", newline="",
              encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        w.writerows(accepted)

    with open(os.path.join(OUT, "title_match_report.csv"), "w", newline="",
              encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["n", "input_title", "matched_title", "doi",
                                           "year_input", "year_matched", "score", "mode",
                                           "decision"])
        w.writeheader()
        w.writerows(report)

    with open(os.path.join(DATA, "needs_review.tsv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["input_title", "matched_title", "doi", "score"],
                           delimiter="\t")
        w.writeheader()
        w.writerows(review)

    with open(os.path.join(DATA, "unmatched_titles.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(unmatched) + ("\n" if unmatched else ""))

    n_abs = sum(1 for r in accepted if r["Abstract"])
    print(f"\naccepted {len(accepted)} | review {len(review)} | unmatched {len(unmatched)}")
    print(f"abstract available: {n_abs}/{len(accepted)} "
          f"({n_abs / max(len(accepted), 1):.0%})  <-- report this rate")
    print("next: Rscript r/01_bibliometrix_pipeline.R  "
          "(point it at data/rebuilt_from_titles.csv)")


if __name__ == "__main__":
    main()
