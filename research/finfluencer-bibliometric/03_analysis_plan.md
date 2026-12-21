# Analysis plan — RQ → indicator → tool → output

*Lock this document before analysis (pre-registration). Every row produces one table or figure in the manuscript.*

---

## 0. Indicator definitions (the three diagnostic indices)

| Index | Definition | Formula | Interpretation |
|---|---|---|---|
| **FVS** — Finance Venue Share | Share of corpus documents published in sources classified as finance | `FVS_t = (# docs in finance sources in year t) / (# docs in year t)` | Near zero and flat ⇒ venue marginalisation confirmed |
| **TII** — Theory-Import Index | Share of corpus documents whose reference list includes ≥1 canonical behavioural-finance anchor | `TII = (# docs citing ≥1 anchor) / N` | Low TII despite visible keywords ⇒ decorative citation |
| **BFII** — Behavioural Finance Integration Index | Mean penetration of the pre-registered construct set, weighted equally | `BFII = (1/K) Σ_c p_c`, where `p_c = (# docs mentioning construct c)/N` | Report `K`, the construct list, and per-construct `p_c` — never BFII alone |
| **BFII-Fin** | Same as BFII, computed on the finance-venue subset only | as above on subset | If BFII-Fin ≫ BFII, the theory lives where the topic does not |

### Venue classification rule (must be stated verbatim in the paper)

A source is **finance** if it meets *either* condition:
1. Its Scopus Source List entry carries ASJC code **2003 (Finance)** or **1402 (Accounting)**; **or**
2. It appears in the curated premier list (`05_premier_finance_journals.csv`).

A source is **non-finance** otherwise, and is sub-classified into marketing / communication / information systems / psychology / economics / other, using the dominant ASJC code of the source.

> `docs` = documents; sources classified once, applied to all years (sources do not change class over time; note any reclassification).

### Construct detection rule

A construct is **present** in a document if at least one Tier-1 term from `04_lexicon_constructs.csv` matches title, abstract, author keywords or index keywords, case-insensitive, on word boundaries. Tier-2 terms are used **only** in the sensitivity analysis. Report both.

---

## 1. RQ1 — Performance and structure

| Indicator | Tool | Output |
|---|---|---|
| Annual output, cumulative output, CAGR | `biblioAnalysis` + `ggplot2` | Fig. 1 — publication trend |
| Top 20 sources, top 20 authors, top 20 institutions, top 20 countries | `biblioAnalysis` | Table 1 (performance) |
| Citations per year, h-index of corpus, most-cited documents | `biblioAnalysis`, `citations()` | Table 2 |
| Country collaboration network, international co-authorship rate | `biblioNetwork(analysis="collaboration", network="countries")` + `networkPlot` | Fig. 2 |
| Geographic/institutional concentration | Herfindahl–Hirschman Index over country counts | Single statistic + note (tests the "US–India dominance" claim quantitatively) |

**Falsifiable prediction to state up front:** output grows exponentially, but HHI over countries remains high and the US+India share exceeds 40%.

---

## 2. RQ2 — Venue marginalisation (FVS)

| Step | Detail |
|---|---|
| Classify sources | ASJC join + curated list |
| Compute FVS by year and by 3-year cohort | `dplyr` |
| Test trend | **Cochrane–Armitage** test for trend in proportions (`descTools::CochranArmitageTest`) — cohorts: 2010–2013, 2014–2016, 2017–2019, 2020–2022, 2023–2026 |
| Robustness | (a) curated list only; (b) ASJC only; (c) restrict to articles+reviews; (d) weight by citations instead of document counts |
| Output | Fig. 3 — stacked area of finance vs non-finance share by year; Table 3 — FVS by cohort with test statistic and p |

**Key manuscript sentence this supports:** "Of N documents, x% appeared in finance venues; the share was y% in 2010–2015 and z% in 2020–2026 (Cochrane–Armitage z = …, p = …)."

---

## 3. RQ3 — Theory import (TII, reference side)

| Step | Detail |
|---|---|
| Extract cited references | `metaTagExtraction(M, field="CR")`; check `References` column survived export |
| Anchor matching | Match `data/anchor_dois.csv` (or author+year+journal strings) against each document's `CR` string |
| Co-citation network | `biblioNetwork(M, analysis="co-citation", network="references")` → `networkPlot(n=50)` |
| Journal-level coupling | `metaTagExtraction(M, field="CR_SO")`; cluster documents by cited-source profile |
| Bibliographic coupling of documents | `biblioNetwork(M, analysis="coupling", network="references")` |
| Output | Fig. 4 — co-citation map with finance vs non-finance cited sources coloured differently; Table 4 — TII overall and by venue class |

**Diagnostic logic:** if the co-citation map shows two disconnected components (marketing/influencer cluster; finance cluster) with no bridge nodes, the structural disconnection is demonstrated visually and quantitatively (report modularity and the number of inter-component edges).

---

## 4. RQ4 — Construct integration (BFII)

| Step | Detail |
|---|---|
| Detection | Tier-1 lexicon on TI+AB+DE+ID |
| Per-construct penetration `p_c` | Table 5, sorted descending |
| Centrality | Co-occurrence network restricted to construct terms + top corpus keywords; degree/betweenness centrality per construct |
| Trend | Cochrane–Armitage per construct across cohorts; report only constructs with n ≥ 10 for stability |
| Absence list | Constructs with `p_c < 2%` are reported explicitly — **the absence list is the paper's central finding**, not a footnote |
| Sensitivity | Tier-2 lexicon; abstracts only; index keywords excluded; stemming on/off |
| Output | Fig. 5 — heatmap construct × cohort; Fig. 6 — construct co-occurrence network; Table 5 — `p_c`, centrality, trend |

---

## 5. RQ5 — Thematic structure and convergence

| Step | Detail |
|---|---|
| Thematic map | `thematicMap(M, field="DE", n=250, minfreq=5)` → quadrant plot (centrality vs density) |
| Thematic evolution | `thematicEvolution(M, field="ID", years=c(2010,2016,2021,2026), minfreq=2)` |
| Conceptual structure | `conceptualStructure(M, field="ID", method="MCA", qualita=TRUE)` |
| Convergence test | Do behavioural-finance constructs migrate from the "emerging/declining" quadrants to the "motor themes" quadrant across the 2021→2026 cut? Report the quadrant membership table. |
| Output | Fig. 7 — thematic map; Fig. 8 — thematic evolution Sankey; Table 6 — quadrant membership by cut |

---

## 6. RQ6 — Agenda construction (not narrative hand-waving)

Build a **2×2 priority matrix**, scored explicitly:

- **Axis 1 — Construct centrality**: `p_c` (how much the field already talks about it) × centrality (how much it connects other constructs).
- **Axis 2 — Finance payoff**: whether the construct has an established market-level measurement tradition (yes/no, justified by a citation).

Quadrants → actions:
| | High finance payoff | Low finance payoff |
|---|---|---|
| **Low presence** | ✅ **Priority A** (import now): disposition effect, anchoring, attention-driven trading | ⚠️ Conceptual refinement needed |
| **High presence** | ⚙️ **Priority B** (re-theorise): herding/FOMO, trust & credibility | ❌ Leave to marketing |

Then, for each Priority A construct, specify: target design (event study / natural experiment / pre-registered experiment / administrative panel), minimum data requirement, and 2–3 target outlets from `05_premier_finance_journals.csv`.

---

## 7. Threats to validity (write this section; do not let a reviewer write it for you)

| Threat | Mitigation |
|---|---|
| Scopus-only coverage (WoS unavailable via SNDL) | OpenAlex/Crossref triangulation (`r/02_openalex_crosscheck.py`); disclose; report overlap |
| Lexicon artefact ("BFII is just keyword counting") | Pre-registration + hash; two-tier lexicon; manual validation on a random sample of 50 documents with κ; report false-negative rate |
| Sources change class over time | Apply fixed classification; report any reclassifications |
| Young field → unstable trends | Cohort aggregation instead of annual; suppress cells with n < 10 |
| Pre-2020 records dominated by "influencer marketing" noise | Screening criteria I1; report excluded counts by reason |
| English-only | Disclose; note the Chinese and Arabic finfluencer literatures as an explicit limitation and an agenda item |
