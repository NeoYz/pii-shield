# Benchmark Results

- **Date:** 2026-12-18
- **Environment:** Linux 7.0.0-44-generic, 4 vCPU, Node v22.0.0, Bun 1.3.14, `ENCRYPTION_BACKEND=aes`
- **Harness:** `packages/server/api/bench` (`bun run bench -- --repeats=3`)
- **Machine-readable output:** `docs/audit/benchmark-latest.json` (latest run)

## Methodology

- **Corpus:** synthetic, hand-labelled entries generated deterministically (seed 42) by
  `bench/corpus.ts`. Values are generated test data, never real personal data. Languages:
  English, Persian, Arabic and mixed; formats: prose, JSON, OCR-like layout and
  malformed/non-PII inputs. Each entity span is recorded by the builder at insertion
  time, independently of the detector.
- **Matching:** greedy one-to-one, same entity type, IoU >= 0.5. Unmatched predictions
  are false positives; unmatched gold spans are false negatives.
- **Aggregation:** overall, per entity type, per language and per format.
- **Latency:** `engine.detect` per corpus entry, 3 repeats, nearest-rank percentiles.
  "Regex-only" disables the statistical compromise NER (`statisticalNer: false`).
  The 1 KB scenario repeats a documented mixed-PII string to exactly 1024 characters.
- **Round-trip:** `anonymize` followed by `deanonymize` with entity, hash and encrypt
  mappings; the original text must match exactly.
- **Resources:** one process, measured after the run (`process.memoryUsage`,
  `process.cpuUsage`); CPU can exceed 100% on multi-core runtimes.
- **Objectives** are macro-averaged over the high-risk entity types present
  (`EMAIL_ADDRESS`, `PHONE_NUMBER`, `CREDIT_CARD`, `IN_AADHAAR`, `IR_NATIONAL_ID`,
  `IR_SHEBA`, `IP_ADDRESS`) and over `fa`/`ar`/`mixed` F1 respectively. They are
  measured, not assumed.

## Run 1 - baseline (before the MENA pack)

| Objective | Target | Measured | Status |
| --- | --- | --- | --- |
| structured-high-risk-recall | >= 99% | 93.7% | missed |
| structured-high-risk-precision | >= 98% | 98.9% | met |
| multilingual-f1 | >= 90% | 60.2% | missed |
| round-trip | 100% | 100.0% | met |
| regex-only-1kb-p95 | < 10 ms | 0.73 ms | met |

Overall precision 95.3%, recall 67.8%, F1 79.2% (TP 122, FP 6, FN 58).
Language F1: en 88.5%, fa 78.7%, ar 40.0%, mixed 62.1%.
Full engine p95 1.58 ms; regex-only 1 KB p95 0.73 ms.

Root causes found by debugging the misses:

- `normalizePersonTitles` and `splitAtLineBreaks` dropped NER spans without ASCII
  letters/digits - every Persian/Arabic name and city.
- No recognizer covered Gulf phone formats (`+971 ...`).
- Persian/Arabic city and person names had no deterministic recognizer.
- A checksum-valid Iranian national id (score 0.8) lost overlap resolution to a
  context-boosted generic 10-digit phone pattern (0.85).

## Run 2 - after the MENA pack and Unicode fixes

```
# PII Shield Detection Benchmark

Generated: 2026-12-18T20:11:25.421Z

Corpus: 51 entries / 180 labelled entities
Languages: en=30, fa=11, ar=5, mixed=5
Formats: text=36, json=5, ocr=4, malformed=6

## Objectives (measured, not assumed)

| Objective | Target | Measured | Status |
| --- | --- | --- | --- |
| structured-high-risk-recall | >= 99% | 100.0% | met |
| structured-high-risk-precision | >= 98% | 100.0% | met |
| multilingual-f1 | >= 90% | 99.1% | met |
| round-trip | 100% | 100.0% | met |
| regex-only-1kb-p95 | < 10 ms | 0.82 ms | met |

## Detection quality

Overall: precision 97.7%, recall 93.3%, F1 95.5% (TP 168, FP 4, FN 12)

### By entity

| Key | Precision | Recall | F1 | TP | FP | FN |
| --- | --- | --- | --- | --- | --- | --- |
| ADDRESS | 0.0% | 0.0% | 0.0% | 0 | 4 | 0 |
| CREDIT_CARD | 100.0% | 100.0% | 100.0% | 8 | 0 | 0 |
| EMAIL_ADDRESS | 100.0% | 100.0% | 100.0% | 35 | 0 | 0 |
| IN_AADHAAR | 100.0% | 100.0% | 100.0% | 3 | 0 | 0 |
| IN_PAN | 100.0% | 100.0% | 100.0% | 3 | 0 | 0 |
| IN_PIN_CODE | 0.0% | 0.0% | 0.0% | 0 | 0 | 4 |
| IP_ADDRESS | 100.0% | 100.0% | 100.0% | 13 | 0 | 0 |
| IR_NATIONAL_ID | 100.0% | 100.0% | 100.0% | 13 | 0 | 0 |
| IR_POSTAL_CODE | 100.0% | 100.0% | 100.0% | 3 | 0 | 0 |
| IR_SHEBA | 100.0% | 100.0% | 100.0% | 8 | 0 | 0 |
| LOCATION | 100.0% | 80.0% | 88.9% | 16 | 0 | 4 |
| PERSON | 100.0% | 88.6% | 93.9% | 31 | 0 | 4 |
| PHONE_NUMBER | 100.0% | 100.0% | 100.0% | 35 | 0 | 0 |

### By language

| Key | Precision | Recall | F1 | TP | FP | FN |
| --- | --- | --- | --- | --- | --- | --- |
| ar | 100.0% | 100.0% | 100.0% | 20 | 0 | 0 |
| en | 94.9% | 87.2% | 90.9% | 75 | 4 | 11 |
| fa | 100.0% | 100.0% | 100.0% | 54 | 0 | 0 |
| mixed | 100.0% | 95.0% | 97.4% | 19 | 0 | 1 |

### By format

| Key | Precision | Recall | F1 | TP | FP | FN |
| --- | --- | --- | --- | --- | --- | --- |
| json | 100.0% | 100.0% | 100.0% | 20 | 0 | 0 |
| malformed | 0.0% | 0.0% | 0.0% | 0 | 0 | 0 |
| ocr | 100.0% | 83.3% | 90.9% | 10 | 0 | 2 |
| text | 97.2% | 93.2% | 95.2% | 138 | 4 | 10 |

## Latency

| Scenario | p50 | p95 | p99 | max | throughput |
| --- | --- | --- | --- | --- | --- |
| full engine (per entry) | 0.73 ms | 1.62 ms | 1.88 ms | 2.47 ms | 1248.5/s |
| regex-only (per entry) | 0.19 ms | 0.36 ms | 0.43 ms | 0.45 ms | 4921.3/s |
| regex-only (1 KB text) | 0.55 ms | 0.82 ms | 1.26 ms | 1.26 ms | 1671.1/s |

## Resources

Model init 2.1 ms; RSS 173.5 MB; heap 37.9 MB; CPU 143.5% over 370 ms.

## Round-trip restoration

51/51 (100.0%)
```

## Analysis

**What improved**

- Persian/Arabic recall went from 40-79% F1 to 100% on this corpus after the Unicode
  pipeline fix, the MENA recognizer pack and the national-id precedence fix.
- PHONE_NUMBER reached 100% recall (Gulf formats) and IR_NATIONAL_ID 100%.
- Round-trip restoration stayed exact at 100%.

**Caveats - do not over-read the 99.1% multilingual F1**

- The corpus and the MENA gazetteer were written in the same project, and the gazetteer
  contains common names that also appear in the corpus. This measures regression and
  coverage of known patterns, not generalization to unseen names. A held-out corpus and
  a trained multilingual NER model are still needed.
- Remaining PERSON misses (4) are English names the statistical NER skipped
  (`Priya Rao`, `Ananya Rao`, `Vikram Desai`, `Meera Iyer`).
- Remaining LOCATION misses (4) are cities inside labelled addresses that the address
  merger reports as one ADDRESS span - a label-boundary disagreement, not a leak.
- IN_PIN_CODE (4 FN) vs ADDRESS (4 FP) is the same disagreement from the other side.
- The corpus is small and synthetic; macro-averaging weights small groups equally.
- Latency was measured in-process, not through HTTP. The k6 profile
  (`bench/k6/gateway-load.js`) covers concurrency up to 5,000 VUs but was not run here
  (k6 is not installed). VUs are concurrent clients, not requests per second.
- The objectives are not CI-gated: the harness is a benchmark, not a unit test.

## Regression check after the package split

Re-running the harness after extracting `@pii-shield/core` and `@pii-shield/sdk`
produced identical quality numbers (precision 97.7%, recall 93.3%, F1 95.5%), the same
objective statuses and 100% round-trip restoration. Latency varies with machine load
and is not compared across runs.

## Reproduce

```bash
cd packages/server/api
bun run bench -- --repeats=3
bun run bench -- --json --out ../../../docs/audit/benchmark-latest.json
```

---

## Second-pass note (2026-12-19)

The benchmark was re-executed on the baseline commit and reproduced the numbers
above exactly (51 entries / 180 labelled entities, overall precision 97.7%,
recall 93.3%, F1 95.5%, multilingual F1 99.1%, round-trip restoration 51/51).

This corpus is a **regression benchmark**, not an independent evaluation: it is
small, synthetic, and shares generators with development material. No claim of
production generalization is made. An independent held-out evaluation is still
missing (see `DETECTION_EVALUATION.md`).
