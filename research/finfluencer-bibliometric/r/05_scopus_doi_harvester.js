/* ============================================================================
   Scopus result-page harvester  --  LAST RESORT ONLY
   ============================================================================
   Use this only if (a) Scopus refuses to export AND (b) you cannot get an
   Elsevier API key. It collects what is visible on the page you are looking at.
   It does NOT bypass any restriction: you run it in your own logged-in browser,
   at human pace, one page at a time. Automating page requests would breach the
   Scopus terms of use; running this manually does not.

   WHAT YOU GET
     DOI, title, year, source, document type, citation count for every row on the
     current page -- enough to (1) document the retrieval and (2) re-build full
     metadata from OpenAlex/Crossref afterwards with r/03_openalex_corpus_builder.py
     or the DOI enrichment step below.

   HOW TO RUN
     1. Open the Scopus advanced search, run your query (data/query_s1.txt).
     2. Set "Documents per page" to 20 (Scopus maximum).
     3. Open DevTools (F12) -> Console.
     4. Paste this whole file, press Enter.
     5. It copies a TSV block to the clipboard and prints it.
        Paste it into a text file, e.g. data/page_001.tsv.
     6. Click "Next", repeat. Yes, it is tedious: that is exactly why the API
        route (r/04_scopus_api_pull.py) exists.
     7. Concatenate all pages, keep one header row:
          cat page_*.tsv > data/scopus_pages.tsv
   ========================================================================== */

(function harvestScopusPage() {
  const pick = (el, sels) => {
    for (const s of sels) {
      const n = el.querySelector(s);
      if (n && n.textContent.trim()) return n.textContent.trim().replace(/\s+/g, ' ');
    }
    return '';
  };

  // Scopus has changed markup several times; try every plausible row container.
  let rows = Array.from(document.querySelectorAll('li[data-eid], tr[data-eid], li[id^="result"], tr[id^="result"]'));
  if (!rows.length) {
    rows = Array.from(document.querySelectorAll('#results-list > li, .searchArea li'));
  }
  if (!rows.length) {
    console.warn('No result rows found. Inspect one row and update the selector list.');
    return;
  }

  const out = [];
  for (const row of rows) {
    const text = row.innerText || '';
    const doiLink = row.querySelector('a[href*="doi.org"], a[data-ga="doi"], a[href*="/doi/"]');
    let doi = '';
    if (doiLink) {
      const m = doiLink.getAttribute('href').match(/10\.\d{4,9}\/[^\s"'<>]+/);
      if (m) doi = m[0];
    }
    if (!doi) {
      const m = text.match(/10\.\d{4,9}\/[^\s"'<>]+/);
      if (m) doi = m[0];
    }
    out.push({
      eid: row.getAttribute('data-eid') || '',
      doi: doi.replace(/[),.;]+$/, ''),
      title: pick(row, ['h3 a', '.ddm-documentheader a', 'a[data-ga="title"]', 'h3']),
      year: pick(row, ['.ddm-publicationdate', '[data-testid="publication-date"]']),
      source: pick(row, ['.ddm-publicationName', '[data-testid="publication-title"]', 'h4']),
      doctype: pick(row, ['.ddm-documentType', '[data-testid="document-type"]']),
      cited: pick(row, ['.ddm-citations', '[data-testid="citation-count"]']),
      authors: pick(row, ['.ddm-authors', '[data-testid="author-list"]'])
    });
  }

  const header = ['eid', 'doi', 'title', 'year', 'source', 'doctype', 'cited', 'authors'];
  const tsv = [header.join('\t')]
    .concat(out.map(r => header.map(h => (r[h] || '').replace(/\t/g, ' ')).join('\t')))
    .join('\n');

  console.log(`Harvested ${out.length} rows from this page.`);
  console.log(tsv);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(tsv)
      .then(() => console.log('Copied to clipboard as TSV.'))
      .catch(() => console.log('Clipboard blocked: select the printed table manually.'));
  }
  return { count: out.length };
})();

/* ============================================================================
   STEP 2 -- enrichment (run locally, not in the browser)

   Once you have data/scopus_pages.tsv, resolve each DOI against OpenAlex to get
   abstract, keywords and references:

     python3 - <<'PY'
     import csv, json, time, urllib.parse, urllib.request
     rows = list(csv.DictReader(open('data/scopus_pages.tsv'), delimiter='\t'))
     out = []
     for r in rows:
         doi = r['doi'].strip()
         if not doi:
             continue
         url = 'https://api.openalex.org/works/https://doi.org/' + urllib.parse.quote(doi, safe='')
         try:
             with urllib.request.urlopen(url, timeout=60) as fh:
                 w = json.loads(fh.read().decode())
         except Exception:
             continue
         inv = w.get('abstract_inverted_index') or {}
         slots = sorted((p, k) for k, ps in inv.items() for p in ps)
         r['abstract'] = ' '.join(k for _, k in slots)
         r['keywords'] = '; '.join(k['display_name'] for k in (w.get('keywords') or [])[:8])
         r['references'] = '; '.join(w.get('referenced_works') or [])
         out.append(r)
         time.sleep(0.1)
     w = csv.DictWriter(open('data/scopus_enriched.csv', 'w', newline=''),
                        fieldnames=list(rows[0].keys()))
     w.writeheader(); w.writerows(out)
     print(len(out), 'enriched')
     PY
   ========================================================================== */
