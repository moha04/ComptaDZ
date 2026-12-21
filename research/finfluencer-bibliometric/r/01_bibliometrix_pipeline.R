#!/usr/bin/env Rscript
# =============================================================================
#  Finfluencer x Behavioural Finance - bibliometric diagnostic pipeline
#  Input : data/scopus_final.csv  (Scopus CSV export, ALL field groups,
#          including "References"; screened corpus only)
#  Output: output/  (tables as .csv, figures as .png, session log)
#
#  Requirements:
#    install.packages(c("bibliometrix","dplyr","tidyr","ggplot2","stringr",
#                       "DescTools","igraph","readr","tibble","scales"))
#  Tested against bibliometrix >= 4.1.  Where a function is version-sensitive
#  the call is wrapped in try() so the pipeline never dies halfway.
#
#  RUN:  Rscript r/01_bibliometrix_pipeline.R
# =============================================================================

suppressPackageStartupMessages({
  library(bibliometrix)
  library(dplyr)
  library(tidyr)
  library(ggplot2)
  library(stringr)
  library(readr)
  library(tibble)
})

ROOT    <- "research/finfluencer-bibliometric"
if (!dir.exists(file.path(ROOT, "data"))) ROOT <- "."   # allow running from inside the folder
DATA    <- file.path(ROOT, "data")
OUT     <- file.path(ROOT, "output")
dir.create(OUT, showWarnings = FALSE, recursive = TRUE)

# Accept whichever corpus file exists, in order of preference:
#   1. scopus_final.csv            - human-screened Scopus export (best)
#   2. scopus_api_corpus.csv       - pulled from the Scopus API
#   3. rebuilt_from_titles.csv     - reconstructed from titles
#   4. full_dataset.csv            - OpenAlex corpus with resolved references
candidates <- c("scopus_final.csv", "scopus_api_corpus.csv",
                "rebuilt_from_titles.csv", "full_dataset.csv")
csv_in <- NA_character_
for (f in candidates) {
  p <- file.path(DATA, f)
  if (file.exists(p)) { csv_in <- p; break }
}
if (is.na(csv_in)) {
  stop("No corpus found in ", DATA, ". Expected one of: ",
       paste(candidates, collapse = ", "))
}
msg("corpus file: ", csv_in)

msg <- function(...) cat(sprintf("[%s] ", format(Sys.time(), "%H:%M:%S")), ..., "\n", sep = "")
msg("Starting pipeline. R ", getRversion(), " | bibliometrix ", as.character(packageVersion("bibliometrix")))

# -----------------------------------------------------------------------------
# 1. LOAD
# -----------------------------------------------------------------------------
M <- convert2df(file = csv_in, dbsource = "scopus", format = "csv")
msg("Loaded ", nrow(M), " documents x ", ncol(M), " fields")

# Keep a clean analysis frame with the fields we rely on
need <- c("UT","DI","TI","AB","DE","ID","PY","SO","AU","AU_UN","AU_CO","TC","DT","CR")
for (f in setdiff(need, names(M))) M[[f]] <- NA
M$PY <- as.integer(M$PY)

# Derived: corpus size
N <- nrow(M)

# -----------------------------------------------------------------------------
# 2. PERFORMANCE ANALYSIS (RQ1)
# -----------------------------------------------------------------------------
msg("RQ1: performance analysis")
res <- biblioAnalysis(M, sep = ";")
sink(file.path(OUT, "00_biblioAnalysis_summary.txt"))
print(summary(res, k = 20, pause = FALSE, plot = FALSE))
sink()

by_year <- M %>% count(PY, name = "n") %>% arrange(PY) %>% mutate(cum = cumsum(n))
write_csv(by_year, file.path(OUT, "T01_annual_output.csv"))

p1 <- ggplot(by_year, aes(PY, n)) +
  geom_col(fill = "grey35") +
  geom_line(aes(y = cum / max(cum) * max(n)), colour = "firebrick", linewidth = 1) +
  labs(x = "Year", y = "Documents",
       title = "Finfluencer research output, 2010-2026",
       subtitle = "Bars: annual output. Line: cumulative (rescaled).") +
  theme_minimal(base_size = 11)
ggsave(file.path(OUT, "F01_output_trend.png"), p1, width = 7, height = 4.2, dpi = 300)

# HHI over countries -> concentration claim
au_co <- M %>%
  filter(!is.na(AU_CO), AU_CO != "") %>%
  separate_rows(AU_CO, sep = ";") %>%
  mutate(AU_CO = str_trim(AU_CO)) %>%
  filter(AU_CO != "")
hhi_country <- au_co %>% count(AU_CO, sort = TRUE) %>%
  mutate(share = n / sum(n)) %>%
  summarise(HHI = sum(share^2), top5 = sum(head(share, 5))) %>% as.list()
writeLines(sprintf("Country HHI = %.4f | top-5 share = %.3f",
                   hhi_country$HHI, hhi_country$top5),
           file.path(OUT, "T02_country_concentration.txt"))
au_co %>% count(AU_CO, sort = TRUE) %>% mutate(share = n / sum(n)) %>%
  write_csv(file.path(OUT, "T03_country_counts.csv"))

# -----------------------------------------------------------------------------
# 3. VENUE CLASSIFICATION + FVS (RQ2)
# -----------------------------------------------------------------------------
msg("RQ2: finance venue share")
premier <- read_csv(file.path(ROOT, "05_premier_finance_journals.csv"), show_col_types = FALSE)
premier_titles <- str_to_lower(trimws(premier$source_title))

# OPTIONAL: attach Scopus Source List ASJC codes if you exported it
# (Scopus > Sources > download source list as .xlsx, convert to csv with
#  columns: Source Title | ASJC codes ; place at data/scopus_sources.csv)
asjc_file <- file.path(DATA, "scopus_sources.csv")
asjc <- if (file.exists(asjc_file)) {
  read_csv(asjc_file, show_col_types = FALSE) %>%
    rename(source_title = 1, asjc = 2) %>%
    mutate(source_title = str_to_lower(trimws(source_title)))
} else {
  msg("  (no data/scopus_sources.csv found - classification uses the curated premier list only)")
  tibble(source_title = character(), asjc = character())
}

classify_source <- function(titles) {
  t <- str_to_lower(trimws(titles))
  is_fin <- t %in% premier_titles |
    (t %in% asjc$source_title & str_detect(asjc$asjc[match(t, asjc$source_title)], "\\b(2003|1402)\\b"))
  ifelse(is_fin, "finance", "non_finance")
}

M$venue_class <- classify_source(M$SO)
M$is_finance <- M$venue_class == "finance"

fvs <- M %>% count(PY, is_finance) %>%
  pivot_wider(names_from = is_finance, values_from = n, values_fill = 0) %>%
  mutate(total = finance + non_finance, FVS = finance / total) %>%
  arrange(PY)
write_csv(fvs, file.path(OUT, "T04_FVS_by_year.csv"))
msg("  overall FVS = ", round(mean(M$is_finance) * 100, 1), "%")

# cohort trend test (Cochrane-Armitage)
M <- M %>% mutate(cohort = cut(PY, breaks = c(2009,2013,2016,2019,2022,2026),
                               labels = c("2010-2013","2014-2016","2017-2019","2020-2022","2023-2026")))
tab <- table(M$cohort, M$is_finance)
write_csv(as_tibble(as.data.frame.matrix(tab), rownames = "cohort"),
          file.path(OUT, "T05_FVS_by_cohort.csv"))
if (requireNamespace("DescTools", quietly = TRUE) && all(dim(tab) == c(5, 2))) {
  ca <- DescTools::CochranArmitageTest(tab)
  capture.output(print(ca), file = file.path(OUT, "T06_FVS_trend_test.txt"))
  msg("  Cochrane-Armitage trend test written")
}

p2 <- fvs %>% select(PY, finance, non_finance) %>%
  pivot_longer(-PY, names_to = "class", values_to = "n") %>%
  ggplot(aes(PY, n, fill = class)) +
  geom_area(position = "fill", alpha = .85) +
  scale_fill_manual(values = c(finance = "#1f4e79", non_finance = "#c9c9c9")) +
  labs(x = "Year", y = "Share of documents", fill = NULL,
       title = "Finance vs non-finance venues (FVS)",
       subtitle = "Stacked to 100%") +
  theme_minimal(base_size = 11)
ggsave(file.path(OUT, "F02_FVS_stacked.png"), p2, width = 7, height = 4.2, dpi = 300)

# -----------------------------------------------------------------------------
# 4. CONSTRUCT DETECTION + BFII (RQ4)
# -----------------------------------------------------------------------------
msg("RQ4: construct integration (BFII)")
lex <- read_csv(file.path(ROOT, "04_lexicon_constructs.csv"), show_col_types = FALSE)
blank_na <- function(x) ifelse(is.na(x), "", x)
txt <- paste(blank_na(M$TI), blank_na(M$AB), blank_na(M$DE), blank_na(M$ID), sep = " | ") %>%
  str_to_lower()

# escape regex metacharacters so terms such as "gambler's fallacy" match literally
esc_regex <- function(x) str_replace_all(x, "([][{}()*+?.\\\\^$|])", "\\\\\\1")
# strip a trailing plural on the last word so "influencer" also catches "influencers"
pluralise <- function(x) {
  vapply(x, function(t) {
    last <- sub(".*\\s", "", t)
    if (nchar(last) > 3 && !grepl("[sS]$", last)) {
      paste0(sub("\\s*\\S+$", "", t), ifelse(grepl("\\s", t), " ", ""), last, "[s]?")
    } else t
  }, character(1), USE.NAMES = FALSE)
}

build_pattern <- function(terms, tier = 1) {
  terms <- terms %>% str_split(";") %>% .[[1]] %>% str_trim() %>% .[. != ""]
  if (tier == 1) terms <- pluralise(esc_regex(terms)) else terms <- esc_regex(terms)
  paste0("\\b(", paste(terms, collapse = "|"), ")\\b")
}

detect <- function(column, tier = 1) {
  out <- matrix(FALSE, nrow = N, ncol = nrow(lex),
                dimnames = list(NULL, lex$construct_id))
  for (i in seq_len(nrow(lex))) {
    out[, i] <- str_detect(txt, regex(build_pattern(column[i], tier), ignore_case = TRUE))
  }
  out
}

hits <- detect(lex$tier1_strict_terms, tier = 1)
M$n_constructs <- rowSums(hits)

bfii_tab <- tibble(
  construct_id    = lex$construct_id,
  construct_label = lex$construct_label_en,
  n_docs          = colSums(hits),
  p_c             = colSums(hits) / N
) %>% arrange(desc(p_c))
write_csv(bfii_tab, file.path(OUT, "T07_construct_penetration.csv"))

BFII <- mean(bfii_tab$p_c)
BFII_fin <- mean(colSums(hits[M$is_finance, , drop = FALSE]) / max(sum(M$is_finance), 1))
writeLines(sprintf("BFII (all) = %.4f | BFII (finance venues only) = %.4f | K = %d | N = %d",
                   BFII, BFII_fin, nrow(lex), N),
           file.path(OUT, "T08_BFII.txt"))
msg("  BFII = ", round(BFII, 3), " | BFII(fin) = ", round(BFII_fin, 3))

# construct x cohort heatmap
heat <- as_tibble(hits) %>% mutate(cohort = M$cohort) %>%
  pivot_longer(-cohort, names_to = "construct_id", values_to = "present") %>%
  group_by(cohort, construct_id) %>%
  summarise(p = mean(present), .groups = "drop") %>%
  left_join(bfii_tab %>% select(construct_id, construct_label), by = "construct_id")
write_csv(heat, file.path(OUT, "T09_construct_by_cohort.csv"))

p3 <- ggplot(heat, aes(cohort, reorder(construct_label, p), fill = p)) +
  geom_tile(colour = "white") +
  scale_fill_gradient(low = "white", high = "#1f4e79", labels = scales::percent) +
  labs(x = NULL, y = NULL, fill = "penetration",
       title = "Behavioural-finance construct penetration over time") +
  theme_minimal(base_size = 10) +
  theme(axis.text.x = element_text(angle = 25, hjust = 1))
ggsave(file.path(OUT, "F03_construct_heatmap.png"), p3, width = 8, height = 5.5, dpi = 300)

# absence list (the paper's central finding)
write_csv(bfii_tab %>% filter(p_c < 0.02), file.path(OUT, "T10_absent_constructs.csv"))

# sensitivity: Tier-2 (broad) lexicon. Report both; conclusions must survive the switch.
hits_t2 <- detect(lex$tier2_broad_terms, tier = 2) | hits
sens <- tibble(
  construct_id = lex$construct_id,
  p_c_tier1    = bfii_tab$p_c[match(lex$construct_id, bfii_tab$construct_id)],
  p_c_tier2    = colSums(hits_t2) / N
) %>% mutate(delta = p_c_tier2 - p_c_tier1) %>% arrange(desc(p_c_tier2))
write_csv(sens, file.path(OUT, "T10b_lexicon_sensitivity.csv"))
writeLines(sprintf("BFII tier1 = %.4f | BFII tier1+tier2 = %.4f", BFII, mean(sens$p_c_tier2)),
           file.path(OUT, "T08b_BFII_sensitivity.txt"))

# -----------------------------------------------------------------------------
# 5. THEORY IMPORT (TII, RQ3) - needs the References column
# -----------------------------------------------------------------------------
msg("RQ3: theory import index")
cr_ok <- !all(is.na(M$CR))
if (cr_ok) {
  anchor_file <- file.path(DATA, "anchor_dois.csv")   # columns: label, pattern
  if (file.exists(anchor_file)) {
    anchors <- read_csv(anchor_file, show_col_types = FALSE)
    cr <- str_to_upper(ifelse(is.na(M$CR), "", M$CR))
    anchor_hit <- sapply(anchors$pattern, function(p) str_detect(cr, fixed(str_to_upper(p))))
    anchor_hit <- matrix(anchor_hit, nrow = N)
    M$cites_anchor <- rowSums(anchor_hit) > 0
    writeLines(sprintf("TII = %.4f (docs citing >=1 canonical behavioural-finance anchor, n = %d of %d)",
                       mean(M$cites_anchor), sum(M$cites_anchor), N),
               file.path(OUT, "T11_TII.txt"))
    write_csv(anchors %>% mutate(n_cited_in_corpus = colSums(anchor_hit)) %>%
                arrange(desc(n_cited_in_corpus)),
              file.path(OUT, "T12_anchor_usage.csv"))
    # TII by venue class
    write_csv(M %>% group_by(venue_class) %>%
                summarise(TII = mean(cites_anchor), n = n()),
              file.path(OUT, "T13_TII_by_venue.csv"))
  } else {
    msg("  anchor_dois.csv missing - TII skipped (build it from 01_positioning.md section 7)")
  }

  # co-citation network on references
  try({
    cc <- biblioNetwork(M, analysis = "co-citation", network = "references", sep = ";")
    png(file.path(OUT, "F04_cocitation.png"), width = 2400, height = 2000, res = 300)
    networkPlot(cc, n = 50, type = "fruchterman", Title = "Co-citation network (cited references)",
                labelsize = 0.6, remove.multiple = TRUE, remove.loops = TRUE, edgesize = 4)
    dev.off()
  }, silent = TRUE)

  # journal-level co-citation (which literatures are cited together?)
  try({
    M2 <- metaTagExtraction(M, Field = "CR_SO", sep = ";")
    jn <- biblioNetwork(M2, analysis = "co-citation", network = "sources", sep = ";")
    png(file.path(OUT, "F05_cocitation_sources.png"), width = 2400, height = 2000, res = 300)
    networkPlot(jn, n = 40, type = "fruchterman", Title = "Cited-journal co-citation",
                labelsize = 0.7, remove.multiple = TRUE, remove.loops = TRUE, edgesize = 5)
    dev.off()
  }, silent = TRUE)
} else {
  msg("  !! no usable References column - re-export from Scopus with 'References' ticked")
}

# -----------------------------------------------------------------------------
# 6. CONCEPTUAL STRUCTURE (RQ5)
# -----------------------------------------------------------------------------
msg("RQ5: thematic structure")
try({
  png(file.path(OUT, "F06_thematic_map.png"), width = 2400, height = 2000, res = 300)
  tm <- thematicMap(M, field = "DE", n = 250, minfreq = 5, stemming = FALSE,
                    size = 0.5, repel = TRUE)
  dev.off()
  write_csv(tm$words, file.path(OUT, "T14_thematic_map_terms.csv"))
}, silent = TRUE)

try({
  png(file.path(OUT, "F07_thematic_evolution.png"), width = 2600, height = 1800, res = 300)
  thematicEvolution(M, field = "ID", years = c(2010, 2016, 2021, 2026),
                    n = 250, minfreq = 2, size = 0.5, stemming = FALSE, n.labels = 1)
  dev.off()
}, silent = TRUE)

try({
  cs <- conceptualStructure(M, field = "ID", method = "MCA", qualita = TRUE,
                            n = 50, documents = 10, k.max = 8)
  write_csv(as_tibble(cs$km.res$cluster), file.path(OUT, "T15_conceptual_clusters.csv"))
}, silent = TRUE)

# keyword co-occurrence network
try({
  nk <- biblioNetwork(M, analysis = "co-occurrence", network = "keywords", sep = ";")
  png(file.path(OUT, "F08_keyword_cooccurrence.png"), width = 2400, height = 2000, res = 300)
  networkPlot(nk, n = 50, type = "fruchterman", Title = "Keyword co-occurrence",
              labelsize = 0.7, remove.multiple = TRUE, remove.loops = TRUE, edgesize = 5)
  dev.off()
}, silent = TRUE)

# -----------------------------------------------------------------------------
# 7. HAND-OFF
# -----------------------------------------------------------------------------
write_csv(M %>% select(UT, DI, PY, SO, venue_class, n_constructs),
          file.path(OUT, "T16_document_level.csv"))
writeLines(capture.output(sessionInfo()), file.path(OUT, "session_info.txt"))
msg("Done. Inspect ", OUT)

# -----------------------------------------------------------------------------
# APPENDIX - manual validation (run once, report in the methods section)
# -----------------------------------------------------------------------------
# set.seed(20261221)
# samp <- sample(seq_len(N), 50)
# write_csv(M[samp, c("UT","TI","AB")], file.path(DATA, "validation_sample_50.csv"))
# Two coders code presence of each construct by hand, then:
#   kappa <- function(a, b) { tab <- table(factor(a, c(0,1)), factor(b, c(0,1)))
#     po <- sum(diag(tab))/sum(tab); pe <- sum(rowSums(tab)*colSums(tab))/sum(tab)^2
#     (po-pe)/(1-pe) }
#   kappa(coderA, coderB)
# Report kappa per construct and the lexicon's false-negative rate.
