# Protocol — SNDL / Scopus execution manual

*Companion to `01_positioning.md`. Everything here is copy-paste ready.*

---

## §1 Access map (verified against sndl.cerist.dz, page "Bases de données")

| Resource | SNDL entry point | Role in this study |
|---|---|---|
| Scopus | `https://www.sndl.cerist.dz/login.php?port=25&url=https://www.scopus.com/` | **Primary corpus + export** |
| SciVal | `...?port=859120&url=https://scival.com` | Optional benchmarking |
| ScienceDirect | `...?port=24&url=https://www.sciencedirect.com/` | Full-text verification |
| SpringerLink | `...?port=27&url=https://link.springer.com` | Full-text verification |
| Taylor & Francis | `...?port=859029&url=https://www.tandfonline.com/` | *Journal of Behavioral Finance*, etc. |
| JSTOR (incl. **Business IV**) | `...?port=859024&url=https://www.jstor.org` | Classic behavioural-finance sources |
| Web of Science | **not listed on SNDL** | Substitute: OpenAlex + Crossref (`r/02_openalex_crosscheck.py`) |

> Access requires an institutional account issued through CERIST/university credentials. **I cannot log in on your behalf** — this is the one step you must perform.

---

## §2 Reporting standard

- **SPAR-4-SLR** (Paul, Lim, O'Brien & Sun, 2021): assembling, arranging, assessing.
- **PRISMA 2020** flow diagram — record every number in §7. Reviewers now expect the identification → screening → included counts to reconcile exactly.

---

## §3 Search strings (Scopus Advanced Search)

### S1 — Core string (recommended primary)

```
TITLE-ABS-KEY (
  ( finfluencer* OR "fin-fluencer*" OR "financial influencer*" OR "finance influencer*"
    OR "investing influencer*" OR "financial youtuber*" OR "financial instagrammer*"
    OR "fin-twitter" OR fintwit OR "stock influencer*" OR "trading influencer*" )
  OR
  ( ( "social media influencer*" OR "digital influencer*" OR "online influencer*"
      OR youtuber* OR "content creator*" )
    AND ( financ* OR invest* OR "stock market" OR "stock recommendation*" OR portfolio
      OR "personal finance" OR trading OR "mutual fund*" OR "asset allocation"
      OR cryptotrading OR "retail investor*" ) )
)
AND PUBYEAR > 2009 AND PUBYEAR < 2027
AND LANGUAGE ( english )
AND DOCTYPE ( ar OR re OR ch OR cp )
```

Deliberately **no subject-area filter at search stage** — applying `SUBJAREA` filtering here would mechanically pre-determine RQ2 (venue marginalisation). Disciplinary filtering happens at screening and classification, not at retrieval.

### S2 — Exclusion sanity check (what you should NOT get)
Run and note the count; it documents search precision:
```
TITLE-ABS-KEY ( finfluencer* ) AND NOT TITLE-ABS-KEY ( financ* OR invest* OR money OR saving* OR crypto* OR stock* )
```

### S3 — Sensitivity check (broader, for robustness only)
```
TITLE-ABS-KEY ( ("social media" OR instagram OR tiktok OR youtube OR twitter OR "x.com" OR reddit)
  AND ( influencer* OR "opinion leader*" OR "content creator*" )
  AND ( invest* OR "stock market" OR "retail investor*" OR "financial advice" OR "investment decision*" ) )
AND PUBYEAR > 2009 AND PUBYEAR < 2027 AND LANGUAGE ( english )
```
Report the overlap between S1 and S3 as a coverage/sensitivity statistic.

### S4 — Canonical-anchor set for the Theory-Import Index
Do **not** search these as a corpus. They are a curated list of anchor works used in RQ3 (see `05_premier_finance_journals.csv` neighbours and `01_positioning.md` §7). Keep them in a separate file `data/anchor_dois.csv`.

---

## §4 Export procedure (the critical step)

1. In Scopus result list: **Select all → Export**.
2. Format: **CSV**.
3. `Export format` → tick **all four** groups:
   - Citation information
   - Bibliographical information
   - **Abstract & keywords**
   - **References** ← without this, RQ3 (theory import) is impossible
4. `Export` → save as `data/scopus_raw.csv`.
5. Repeat with **BibTeX** → `data/scopus_raw.bib` (backup + `convert2df(dbsource="scopus", format="bibtex")`).
6. After screening, re-export only the included records → `data/scopus_final.csv`. **Analyse `scopus_final.csv`, never `scopus_raw.csv`.**

> Scopus CSV caps: export in chunks of ≤2,000 records and concatenate (`Export → ... and continue`). Keep the chunk order.
> Column names in the CSV include `Authors, Author full names, Author(s) ID, Title, Year, Source title, Volume, Issue, Art. no., Page start, Page end, Page count, Cited by, DOI, Link, Affiliations, Authors with affiliations, Abstract, Author Keywords, Index Keywords, Molecular Seq. Numbers, Chemicals/CAS, Tradenames, Manufacturers, Funding Details, Funding Text 1..n, References, Correspondence Address, Publisher, ISSN, ISBN, CODEN, PubMed ID, Language of Original Document, Abbreviated Source Title, Document Type, Publication Stage, Open Access, Source, EID` — `bibliometrix::convert2df(dbsource="scopus", format="csv")` expects exactly this layout.

---

## §5 Inclusion / exclusion criteria

| # | Criterion | Include | Exclude |
|---|---|---|---|
| I1 | Object of study | Finfluencers / social-media finance content creators, or their effect on investors/markets | Influencer marketing with no finance content; celebrity endorsements of non-financial products |
| I2 | Language | English | Other languages (disclose) |
| I3 | Period | 2010–2026 | Before 2010 |
| I4 | Document type | Article, review, book chapter, conference paper | Editorial, note, erratum, retraction, trade press |
| I5 | Evidence | Empirical, conceptual, review, or methodological | Purely practitioner commentary, blog, opinion piece |
| I6 | Accessibility | Abstract available for screening | No abstract and no full text retrievable |
| I7 | Duplicates | First occurrence retained | Duplicate of an included record (same DOI/EID) |

**Two-coder rule.** Coders A and B screen independently on title+abstract, then on full text. Report Cohen's κ at each stage (target κ ≥ 0.80). Disagreements resolved by discussion; unresolved → coder C. Log the disagreements in `data/screening_log.csv` (`eid, coder_a, coder_b, stage, resolution`).

---

## §6 Fields to extract during screening

Per included document: `EID, DOI, Year, Source title, Document type, Country of first author, Authors, Title, Abstract, Author keywords, Index keywords, Cited by, References, Fin_or_nonfin (0/1), Doc_perspective (finance / marketing / communication / IS / psychology / other), Data_type (primary survey / content analysis / market data / experimental / conceptual / review), Behavioural_constructs_present (semicolon list), Notes`.

The `Doc_perspective` and `Data_type` fields are what let you write a substantive discussion rather than just reporting counts — do not skip them.

---

## §7 PRISMA record sheet (fill in as you go)

| Stage | Source | n |
|---|---|---|
| Identified — S1 (قبل فلترة نوع الوثيقة) | Scopus | **349** (مُتحقَّق 2026-12-21) |
| Retrieved & parsed من صفحات HTML | Scopus | **349** |
| Duplicates removed (عناوين مكرّرة) | — | **37** (→ 312 فريد) |
| Identified — S3 (sensitivity) | Scopus | |
| Duplicates removed | — | |
| Screened (title/abstract) | — | |
| Excluded at title/abstract | — | |
| Full text assessed | — | |
| Excluded at full text (by criterion I1…I7) | — | |
| **Included in analysis** | — | |
| Included — finance venues | — | |
| Included — non-finance venues | — | |
| κ (title/abstract) | — | |
| κ (full text) | — | |

---

## §8 Pre-registration checklist (do this *before* running the pipeline)

- [ ] Freeze the construct lexicon (`04_lexicon_constructs.csv`) and record its SHA-256 hash.
- [ ] Freeze the venue classification rule (ASJC 2003/1402 + curated list).
- [ ] Freeze the anchor set for TII.
- [ ] Declare the trend test (Cochrane–Armitage) and the sensitivity thresholds.
- [ ] Deposit on OSF or AsPredicted; put the link in the manuscript's methods section.

This is what separates a diagnostic contribution from a descriptive one. Without it, a reviewer can call BFII "an arbitrary keyword count".
