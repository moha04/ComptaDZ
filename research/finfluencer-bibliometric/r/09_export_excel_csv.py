#!/usr/bin/env python3
"""
Export the parsed Scopus records as an Excel-ready CSV + a screening worklist.

WHY A SEPARATE STEP
    data/scopus_html_records.tsv is a machine file (tab-separated, no BOM).
    Excel mangles Arabic and splits on commas. This script writes:
      - UTF-8 **with BOM** (Excel opens it correctly, Arabic included)
      - a `flags` column so nothing is silently lost: duplicates, missing year,
        missing source, suspect title
      - a short summary of every issue found

USAGE
    python3 r/09_export_excel_csv.py

OUTPUT
    data/scopus_records_349.csv     Excel-ready, flagged
    output/screening_issues.txt     what needs a human decision
"""

import csv
import os
import re
import unicodedata
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")

SRC = os.path.join(DATA, "scopus_html_records.tsv")
DEST = os.path.join(DATA, "scopus_records_349.csv")


def norm(t):
    t = unicodedata.normalize("NFKD", str(t or "")).lower()
    t = re.sub(r"[^a-z0-9 ]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def main():
    with open(SRC, newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh, delimiter="\t"))

    # duplicates: identical normalised title (keep the first occurrence)
    groups = defaultdict(list)
    for r in rows:
        groups[norm(r["title"])].append(r)

    dup_of = {}
    for title, group in groups.items():
        if len(group) > 1:
            keep = group[0]["result_no"]
            for r in group[1:]:
                dup_of[r["result_no"]] = keep

    cols = ["result_no", "eid", "title", "authors", "source", "year", "cited_by",
            "notes", "flags", "screening_decision", "exclusion_reason"]
    issues = []

    with open(DEST, "w", newline="", encoding="utf-8-sig") as fh:  # BOM for Excel
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        for r in rows:
            flags = []
            if r["result_no"] in dup_of:
                flags.append(f"duplicate_of_{dup_of[r['result_no']]}")
                issues.append(f"dup  #{r['result_no']:<4} = {r['title'][:60]}")
            if not r["year"].strip():
                flags.append("missing_year")
            if not r["source"].strip():
                flags.append("missing_source")
            if r["notes"]:
                flags.append(r["notes"])
            if len(r["title"].strip()) < 12:
                flags.append("suspect_title")
                issues.append(f"titl #{r['result_no']:<4} {r['title']!r} (source: {r['source'][:40]!r})")
            out = dict(r)
            out["flags"] = ";".join(flags)
            out["screening_decision"] = ""
            out["exclusion_reason"] = ""
            w.writerow({k: out.get(k, "") for k in cols})

    n_dup = len(dup_of)
    n_my = sum(1 for r in rows if not r["year"].strip())
    n_ms = sum(1 for r in rows if not r["source"].strip())
    n_sus = sum(1 for r in rows if len(r["title"].strip()) < 12)
    summary = [
        f"records                : {len(rows)}",
        f"duplicate titles       : {n_dup} redundant rows ({len(rows) - n_dup} unique)",
        f"missing year           : {n_my}",
        f"missing source         : {n_ms}",
        f"suspect/short title    : {n_sus}",
        "",
        "manual review list:",
    ] + (issues if issues else ["  (none)"])
    with open(os.path.join(OUT, "screening_issues.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(summary) + "\n")
    print("\n".join(summary))
    print(f"\nwrote {DEST} (UTF-8 BOM, opens in Excel)")


if __name__ == "__main__":
    main()
