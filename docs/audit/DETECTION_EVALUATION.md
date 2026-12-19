# Detection Evaluation

## What exists and was verified

The fast regression benchmark (`packages/server/api/bench`) was executed in
this pass:

| Metric | Value |
| --- | --- |
| Corpus | 51 synthetic entries, 180 labelled entities |
| Overall precision | 97.7% |
| Overall recall | 93.3% |
| Overall F1 | 95.5% |
| Multilingual F1 | 99.1% |
| Round-trip restoration | 51/51 |

Per-language: en F1 90.9%, fa 100%, ar 100%, mixed 97.4%.
Per-format: text F1 95.2%, json 100%, ocr 90.9%, malformed 0% (no entities
labelled in that bucket).

This reproduces `BENCHMARK_RESULTS.md` exactly and is useful as a **regression
signal**. It is not evidence of production generalization: the corpus is
small, synthetic, and shares generators/gazetteers with development material.

## What is missing (release blocker RB-06)

- Separate development / validation / held-out test splits.
- A larger diverse corpus (target 10,000 documents over time) covering
  English, Persian, Arabic, mixed-language, unseen names/addresses, financial
  and national identifiers, JSON, OCR artifacts, malformed inputs, negative
  examples and Unicode obfuscation.
- Gazetteer/training overlap checks against held-out data.
- Exact-span and partial-span precision/recall, classification accuracy,
  per-language F1, per-entity recall, residual character leakage,
  document-level leakage, utility loss, calibration, latency and resources.
- Confidence intervals and sample counts.
- A rule that the held-out set is never used to tune the detector.

## Proposed evaluation protocol (not yet executed)

1. Generate documents by language/format with a fixed seed and keep the
   generator out of the repository used for tuning.
2. Split by generator template *and* entity value, not randomly by document,
   to prevent leakage.
3. Report exact-span and partial-span P/R, per entity type and language, with
   Wilson or bootstrap confidence intervals.
4. Report two leakage measures separately: (a) residual sensitive characters
   in the anonymized output, (b) document-level leakage (any labelled span
   surviving).
5. Track false-positive utility loss (benign spans removed) so recall gains
   are not free.
6. Freeze the held-out set and log every access.

No accuracy number beyond the regression benchmark is claimed in this
document.
