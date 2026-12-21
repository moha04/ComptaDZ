#!/usr/bin/env python3
"""
Parse saved Scopus result pages (HTML) into a structured title list.

WHY
    You can save each Scopus result page from the browser (Ctrl+S) even when the
    export button is unavailable. The saved file contains the rendered table,
    including each document's EID -- a stable identifier we can use for
    de-duplication and cross-checking.

WHAT IT EXTRACTS
    result_no, eid, title, authors, source, year, cited_by, doctype

USAGE
    python3 r/08_parse_scopus_html.py "/path/page1.html" "/path/page2.html" ...
    python3 r/08_parse_scopus_html.py --dir ~/Downloads --pattern "Scopus*.html"

OUTPUT
    data/scopus_html_records.tsv   one row per document
    output/scopus_html_coverage.txt result-number coverage + gaps

NOTES
    - Works on pages saved from the Scopus web app (Next.js build). Scopus changes
      its CSS class names periodically; if row parsing returns 0 rows, inspect one
      <tr> and update ROW_MARKER / the field regexes below.
    - No DOI is present in the results table, so run r/06_rebuild_from_titles.py
      next to resolve DOIs, abstracts, keywords, journals and countries.
"""

import argparse
import csv
import glob
import html
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
os.makedirs(DATA, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

ROW_RE = re.compile(r'<tr class="TableItems_resultsRow.*?</tr>', re.S)
TAG_RE = re.compile(r"<[^>]+>")


def text_of(fragment):
    """Strip tags, unescape entities, collapse whitespace."""
    return re.sub(r"\s+", " ", html.unescape(TAG_RE.sub(" ", fragment))).strip()


def cells_of(block):
    """Split a row into its <td> inner-HTML blocks, in document order."""
    return re.findall(r"<td[^>]*>(.*?)</td>", block, re.S)


DOCTYPE_LABELS = ("Article in Press", "Conference Review", "Conference Paper", "Book Chapter",
                  "Data Paper", "Short Survey", "Retracted", "Article", "Review", "Editorial",
                  "Erratum", "Letter", "Note", "Book", "Abstract Report")


def parse_file(path):
    raw = open(path, encoding="utf-8", errors="replace").read()

    total = None
    m = re.search(r'([\d,]{1,6})\s*(?:document\s+)?results', raw, re.I)
    if m:
        total = int(m.group(1).replace(",", ""))

    rows = []
    for block in ROW_RE.findall(raw):
        # only real result rows carry a checkbox cell; the rendering also emits
        # footer/header <tr>s with the same class prefix, which we skip.
        if "TableItems_cellCheckbox" not in block or "TableItems_cellTitle" not in block:
            continue
        tds = cells_of(block)
        if len(tds) < 5:
            continue

        eid_m = re.search(r'for="document-2-s2\.0-(\d+)"', block)
        num_m = re.search(r'Select result (\d+)', block)

        title_html = tds[1] if len(tds) > 1 else ""
        h3 = re.search(r"<h3[^>]*>(.*?)</h3>", title_html, re.S)
        title = text_of(h3.group(1)) if h3 else text_of(title_html)
        if title in ("[No title available]", "[No title available.]"):
            title = ""

        authors = [text_of(a) for a in re.findall(
            r'<span class="Typography_[^"]*">([^<]*)</span>', tds[2] if len(tds) > 2 else "")]
        authors = [a for a in authors if a and a not in (",", ";")]
        if not authors:
            authors = [text_of(tds[2])] if len(tds) > 2 and text_of(tds[2]) else []

        source = ""
        if len(tds) > 3:
            spans = [text_of(x) for x in re.findall(r"<span[^>]*>([^<]+)</span>", tds[3])]
            spans = [x for x in spans if x and not x.isdigit()]
            # journal titles are the longest span in the cell; the short ones are page/volume bits
            source = max(spans, key=len) if spans else text_of(tds[3])
            if source.strip().lower() in ("undefined", "null", "none", "-", "--"):
                source = ""

        year = ""
        if len(tds) > 4:
            ym = re.search(r"(19|20)(\d{2})", text_of(tds[4]))
            year = ym.group(0) if ym else ""
            if year in ("1900", "0000", "1989") and text_of(tds[4]).strip() == "0":
                year = ""

        cited = "0"
        if len(tds) > 5:
            cm = re.search(r'title="Cited by:?\s*([\d,]+)"', tds[5])
            if cm:
                cited = cm.group(1).replace(",", "")
            else:
                ct = text_of(tds[5])
                cited = ct if ct.isdigit() else "0"

        # Scopus renders some records (trade press, magazine pieces) without a
        # proper title cell: the article title then sits in the source column.
        note = ""
        if not title and source:
            title, source, note = source, "", "title_from_source_column"

        rows.append({
            "result_no": int(num_m.group(1)) if num_m else "",
            "eid": f"2-s2.0-{eid_m.group(1)}" if eid_m else "",
            "title": title,
            "authors": "; ".join(authors),
            "source": source,
            "year": year,
            "cited_by": cited,
            "doctype": "",
            "notes": note,
            "file": os.path.basename(path),
        })
    return rows, total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="*", help="saved .html pages")
    ap.add_argument("--dir", default=None)
    ap.add_argument("--pattern", default="*.html")
    args = ap.parse_args()

    paths = list(args.files)
    if args.dir:
        paths += sorted(glob.glob(os.path.join(os.path.expanduser(args.dir), args.pattern)))
    if not paths:
        sys.exit("no input files")

    all_rows, totals = [], set()
    for p in paths:
        rows, total = parse_file(p)
        if total:
            totals.add(total)
        print(f"  {os.path.basename(p):<45} rows={len(rows):>4}  page_total={total}")
        all_rows.extend(rows)

    # de-duplicate by EID (fallback: title+year)
    seen, unique = set(), []
    for r in all_rows:
        key = r["eid"] or (r["title"].lower(), r["year"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(r)
    unique.sort(key=lambda r: (r["result_no"] if isinstance(r["result_no"], int) else 10**9))

    path = os.path.join(DATA, "scopus_html_records.tsv")
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["result_no", "eid", "title", "authors", "source",
                                           "year", "cited_by", "doctype", "notes", "file"],
                           delimiter="\t")
        w.writeheader()
        w.writerows(unique)

    nums = [r["result_no"] for r in unique if isinstance(r["result_no"], int)]
    total = max(totals) if totals else None
    lines = [f"files parsed            : {len(paths)}",
             f"rows parsed (raw)       : {len(all_rows)}",
             f"unique documents        : {len(unique)}",
             f"result-number range     : {min(nums) if nums else '-'} .. {max(nums) if nums else '-'}",
             f"reported total on page  : {total if total else '-'}"]
    if total and nums:
        missing = sorted(set(range(1, total + 1)) - set(nums))
        lines.append(f"missing result numbers  : {len(missing)}")
        if missing:
            ranges, start = [], missing[0]
            prev = start
            for x in missing[1:]:
                if x != prev + 1:
                    ranges.append((start, prev))
                    start = x
                prev = x
            ranges.append((start, prev))
            lines.append("missing ranges          : " +
                         ", ".join(f"{a}-{b}" if a != b else str(a) for a, b in ranges[:20]))
    with open(os.path.join(OUT, "scopus_html_coverage.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    print(f"\nwrote {path}")
    print("next: python3 r/06_rebuild_from_titles.py --input " + path +
          " --mailto you@univ-constantine.dz --references")


if __name__ == "__main__":
    main()
