#!/usr/bin/env python3
"""
Build the FULL dataset with the six fields a bibliometric study actually needs:

    1. References   - resolved from OpenAlex IDs into readable citation strings
    2. Citations    - per-document cited-by counts (+ reference-side links)
    3. Abstract     - reconstructed from the inverted index
    4. Keywords     - algorithmic keywords + topics
    5. Journals     - source title, ISSN, publisher, source type
    6. Countries    - author countries as ISO codes AND names

INPUT
    data/openalex_corpus.csv produced by r/03_openalex_corpus_builder.py
    (or pass --from /path/to/any.csv with the same columns)

USAGE
    python3 r/07_build_full_dataset.py --mailto you@univ-constantine.dz
    python3 r/07_build_full_dataset.py --mailto you@... --no-references   # skip pass 2

OUTPUT
    data/full_dataset.csv         Scopus-column file, six fields complete
    data/references_long.csv      one row per cited reference (co-citation input)
    output/field_completeness.csv coverage per field -- report this in the paper
    data/openalex_ref_cache.csv   citation-string cache (re-runs are cheap)

WHY REFERENCE RESOLUTION MATTERS
    OpenAlex stores references as OpenAlex work IDs, e.g.
        https://openalex.org/W1576726980
    bibliometrix and VOSviewer need strings like
        "ODEAN T., 1998, JOURNAL OF FINANCE"
    This script batch-resolves those IDs (50 per request) and writes both the
    string form (for bibliometrix's CR field) and the long form (for co-citation
    and bibliographic-coupling networks).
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

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
os.makedirs(DATA, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

API = "https://api.openalex.org"
BATCH = 50

# ISO-3166 alpha-2 -> English name (common research countries; unknown codes pass through)
COUNTRY_NAMES = {
    "DZ": "Algeria", "IN": "India", "ID": "Indonesia", "US": "United States", "GB": "United Kingdom",
    "CN": "China", "MY": "Malaysia", "DE": "Germany", "PK": "Pakistan", "NG": "Nigeria",
    "AU": "Australia", "IT": "Italy", "KR": "South Korea", "TH": "Thailand", "BR": "Brazil",
    "NL": "Netherlands", "SE": "Sweden", "VN": "Vietnam", "AT": "Austria", "CH": "Switzerland",
    "FI": "Finland", "IE": "Ireland", "NP": "Nepal", "TR": "Turkey", "CA": "Canada",
    "CZ": "Czechia", "ES": "Spain", "FR": "France", "IL": "Israel", "PT": "Portugal",
    "RU": "Russia", "SA": "Saudi Arabia", "UA": "Ukraine", "UG": "Uganda", "ZA": "South Africa",
    "AE": "United Arab Emirates", "CY": "Cyprus", "DK": "Denmark", "IQ": "Iraq", "JP": "Japan",
    "KE": "Kenya", "KW": "Kuwait", "NO": "Norway", "NZ": "New Zealand", "OM": "Oman",
    "PH": "Philippines", "RO": "Romania", "TN": "Tunisia", "EG": "Egypt", "JO": "Jordan",
    "LB": "Lebanon", "MA": "Morocco", "SG": "Singapore", "HK": "Hong Kong", "TW": "Taiwan",
    "BD": "Bangladesh", "LK": "Sri Lanka", "IR": "Iran", "GR": "Greece", "PL": "Poland",
    "BE": "Belgium", "AR": "Argentina", "MX": "Mexico", "CL": "Chile", "CO": "Colombia",
    "PE": "Peru", "HU": "Hungary", "BG": "Bulgaria", "HR": "Croatia", "SI": "Slovenia",
    "SK": "Slovakia", "LT": "Lithuania", "LV": "Latvia", "EE": "Estonia", "QA": "Qatar",
}

DOCTYPE_MAP = {"article": "ar", "review": "re", "book-chapter": "ch",
               "conference-paper": "cp", "book": "bk", "preprint": "ar",
               "dataset": "ot", "editorial": "ed", "letter": "le", "report": "rp"}

COLS = ["EID", "DOI", "Title", "Year", "Source title", "ISSN", "Publisher",
        "Source type", "Volume", "Issue", "Page start", "Page end",
        "Cited by", "Document Type", "Language of Original Document",
        # --- the six requested fields ---
        "Abstract", "Author Keywords", "Index Keywords",
        "Countries", "Country_names", "References", "N_references",
        # --- support ---
        "Authors", "Affiliations", "Link", "Open Access", "Source"]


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
            print(f"  ! {exc} -- retry in {wait}s", file=sys.stderr)
            time.sleep(wait)


def api(path, params, api_key):
    if api_key:
        params["api_key"] = api_key
    return fetch(f"{API}{path}?{urllib.parse.urlencode(params)}")


def short(oid):
    return (oid or "").rsplit("/", 1)[-1]


# --------------------------------------------------------------------------- #
# Reference string formatting (bibliometrix CR style)
# --------------------------------------------------------------------------- #
def surname_initial(display_name):
    """"Barber, Brad M." / "Brad M. Barber" -> "BARBER B.M." """
    if not display_name:
        return "ANON"
    name = display_name.strip()
    if "," in name:
        sur, given = [p.strip() for p in name.split(",", 1)]
    else:
        parts = name.split()
        sur, given = (parts[-1], " ".join(parts[:-1])) if len(parts) > 1 else (name, "")
    initials = ".".join(p[0].upper() for p in re.split(r"[\s\-.]+", given) if p) + "."
    return f"{sur.upper()} {initials}".strip()


def format_ref(work):
    first = ""
    authors = work.get("authorships") or []
    if authors:
        first = surname_initial((authors[0].get("author") or {}).get("display_name"))
    year = work.get("publication_year") or "s.d."
    src = ((work.get("primary_location") or {}).get("source") or {}).get("display_name") or ""
    return f"{first}, {year}, {src.upper()}".replace(", ,", ",")


# --------------------------------------------------------------------------- #
def resolve_references(ids, mailto, api_key, cache_path, verbose=True):
    """Batch-resolve OpenAlex work IDs -> {id: formatted citation}."""
    cache = {}
    if os.path.exists(cache_path):
        with open(cache_path, newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                cache[row["ref_id"]] = row
        if verbose:
            print(f"  reference cache: {len(cache)} entries")

    todo = [i for i in ids if i and i not in cache]
    if verbose:
        print(f"  to resolve: {len(todo)} unique references "
              f"(~{max(1, len(todo) // BATCH)} requests)")
    for n in range(0, len(todo), BATCH):
        chunk = todo[n:n + BATCH]
        flt = "openalex_id:" + "|".join(short(c) for c in chunk)
        try:
            payload = api("/works", {"filter": flt, "per-page": "50",
                                     "select": "id,doi,display_name,publication_year,"
                                               "primary_location,authorships",
                                     "mailto": mailto}, api_key)
        except Exception as exc:  # noqa: BLE001
            print(f"  ! batch failed ({exc}); skipping {len(chunk)} references", file=sys.stderr)
            continue
        found = {}
        for w in payload.get("results", []) or []:
            found[w["id"]] = {
                "ref_id": w["id"],
                "ref_doi": (w.get("doi") or "").replace("https://doi.org/", ""),
                "ref_title": w.get("display_name") or "",
                "ref_year": w.get("publication_year") or "",
                "ref_journal": ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or "",
                "ref_first_author": surname_initial(
                    (((w.get("authorships") or [{}])[0].get("author") or {}).get("display_name"))),
                "citation": format_ref(w),
            }
        for c in chunk:
            cache[c] = found.get(c, {
                "ref_id": c, "ref_doi": "", "ref_title": "", "ref_year": "",
                "ref_journal": "", "ref_first_author": "", "citation": "",
            })
        if verbose and (n // BATCH) % 10 == 0:
            print(f"    resolved {min(n + BATCH, len(todo))}/{len(todo)}")
        time.sleep(0.12)

    with open(cache_path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["ref_id", "ref_doi", "ref_title", "ref_year",
                                           "ref_journal", "ref_first_author", "citation"])
        w.writeheader()
        for row in cache.values():
            w.writerow(row)
    return cache


# --------------------------------------------------------------------------- #
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mailto", required=True)
    ap.add_argument("--api-key", default=None)
    ap.add_argument("--from", dest="src", default=os.path.join(DATA, "openalex_corpus.csv"))
    ap.add_argument("--no-references", action="store_true")
    args = ap.parse_args()

    if not os.path.exists(args.src):
        sys.exit(f"missing {args.src} -- run r/03_openalex_corpus_builder.py first")

    with open(args.src, newline="", encoding="utf-8") as fh:
        corpus = list(csv.DictReader(fh))
    print(f"corpus: {len(corpus)} records")

    # ---- pass 1: collect references ------------------------------------- #
    all_ref_ids = set()
    for row in corpus:
        for rid in (row.get("references") or "").split(";"):
            rid = rid.strip()
            if rid:
                all_ref_ids.add(rid)

    ref_map = {}
    if not args.no_references and all_ref_ids:
        print("resolving references ...")
        ref_map = resolve_references(sorted(all_ref_ids), args.mailto, args.api_key,
                                     os.path.join(DATA, "openalex_ref_cache.csv"))
    else:
        print("skipping reference resolution")

    # ---- pass 2: assemble ------------------------------------------------ #
    rows, ref_long = [], []
    for c in corpus:
        raw_refs = [r.strip() for r in (c.get("references") or "").split(";") if r.strip()]
        citing_pairs = []
        for rid in raw_refs:
            info = ref_map.get(rid) or {}
            if info.get("citation"):
                citing_pairs.append(info["citation"])
            ref_long.append({
                "citing_id": short(c.get("openalex_id")),
                "citing_doi": c.get("doi", ""),
                "citing_year": c.get("year", ""),
                "ref_id": short(rid),
                "ref_doi": info.get("ref_doi", ""),
                "ref_year": info.get("ref_year", ""),
                "ref_first_author": info.get("ref_first_author", ""),
                "ref_journal": info.get("ref_journal", ""),
                "ref_title": info.get("ref_title", ""),
            })

        codes = [x for x in (c.get("countries") or "").split("; ") if x]
        names = [COUNTRY_NAMES.get(x, x) for x in codes]

        rows.append({
            "EID": short(c.get("openalex_id")),
            "DOI": c.get("doi", ""),
            "Title": c.get("title", ""),
            "Year": c.get("year", ""),
            "Source title": c.get("source", ""),
            "ISSN": c.get("issn", ""),
            "Publisher": c.get("publisher", ""),
            "Source type": c.get("source_type", ""),
            "Volume": c.get("volume", ""),
            "Issue": c.get("issue", ""),
            "Page start": c.get("pages_start", ""),
            "Page end": c.get("pages_end", ""),
            "Cited by": c.get("cited_by_count", ""),
            "Document Type": DOCTYPE_MAP.get(c.get("type", ""), "ot"),
            "Language of Original Document": c.get("language", ""),
            "Abstract": c.get("abstract", ""),
            "Author Keywords": c.get("keywords", ""),
            "Index Keywords": c.get("topics", ""),
            "Countries": "; ".join(codes),
            "Country_names": "; ".join(names),
            "References": "; ".join(citing_pairs),
            "N_references": len(citing_pairs),
            "Authors": c.get("authors", ""),
            "Affiliations": "",
            "Link": c.get("openalex_id", ""),
            "Open Access": "",
            "Source": "OpenAlex",
        })

    with open(os.path.join(DATA, "full_dataset.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        w.writerows(rows)

    with open(os.path.join(DATA, "references_long.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["citing_id", "citing_doi", "citing_year", "ref_id",
                                           "ref_doi", "ref_year", "ref_first_author",
                                           "ref_journal", "ref_title"])
        w.writeheader()
        w.writerows(ref_long)

    # ---- completeness report --------------------------------------------- #
    n = len(rows)
    checks = {
        "Abstract": lambda r: bool(r["Abstract"]),
        "Author Keywords": lambda r: bool(r["Author Keywords"]),
        "Index Keywords": lambda r: bool(r["Index Keywords"]),
        "Journal (Source title)": lambda r: bool(r["Source title"]),
        "Country": lambda r: bool(r["Countries"]),
        "Citations (>0)": lambda r: str(r["Cited by"]).isdigit() and int(r["Cited by"]) > 0,
        "References (>=1 resolved)": lambda r: int(r["N_references"] or 0) >= 1,
        "DOI": lambda r: bool(r["DOI"]),
    }
    with open(os.path.join(OUT, "field_completeness.csv"), "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["field", "documents_with_value", "n", "coverage"])
        for label, fn in checks.items():
            k = sum(1 for r in rows if fn(r))
            w.writerow([label, k, n, f"{k / max(n, 1):.3f}"])
            print(f"  {label:<28} {k:>5}/{n}  {k / max(n, 1):.1%}")

    print(f"\nwrote data/full_dataset.csv ({n} rows x {len(COLS)} cols)")
    print(f"wrote data/references_long.csv ({len(ref_long)} reference links)")
    print("next: Rscript r/01_bibliometrix_pipeline.R  (reads data/full_dataset.csv='" +
          os.path.join(DATA, 'full_dataset.csv') + "')")


if __name__ == "__main__":
    main()
