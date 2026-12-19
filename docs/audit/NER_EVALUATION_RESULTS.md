# NER Evaluation Results

Date: 2026-12-19. Real local ONNX inference; no external model API.
Corpus: `packages/server/api/bench/ner-eval/corpus.jsonl` (committed).
Raw results: `packages/server/api/bench/ner-eval/results.json`.

> This is a **focused integration evaluation**, not an enterprise detection
> benchmark. It does not establish general production accuracy.

## Corpus

| Attribute | Value |
| --- | --- |
| Documents | 320 (100 en, 100 fa, 100 ar, 20 mixed) |
| Labelled entities | 830 |
| Content | Names, cities, organizations, street addresses, emails, phones, cards, IBAN, Aadhaar, IP, negative/order-only examples |
| Generation | Deterministic (`generate.ts`, fixed seed 20261219) from held-out name/city pools |
| Gazetteer overlap | **0 hits** against the repository's recognizer sources |

Held-out pools were chosen so that no PERSON/LOCATION/ORGANIZATION value appears
in the recognizer source tree. The corpus is evaluation-only and must not be
used to tune the recognizers it measures.

## Models and configuration

| Slot | Model | Revision | dtype | Threshold |
| --- | --- | --- | --- | --- |
| English | `Xenova/bert-base-NER` | `8e892123...` | fp32 | 0.5 |
| Persian/Arabic/mixed | `onnx-community/nym-pii-multilingual-ONNX` | `7ce7f1a4...` | q4 | 0.5 |

## Overall exact-span results

| Configuration | Precision | Recall | F1 |
| --- | --- | --- | --- |
| Regex/contextual engine only | 74.3% | 44.2% | 55.4% |
| Real NER only | 51.1% | 64.1% | 56.9% |
| **Hybrid (regex + NER)** | **70.1%** | **84.1%** | **76.5%** |

## Per-language F1

| Language | Regex | NER | Hybrid |
| --- | --- | --- | --- |
| English | 77.7% | 43.9% | 80.8% |
| Persian | 34.2% | 63.7% | 80.0% |
| Arabic | 31.3% | 62.0% | 68.0% |
| Mixed | 60.9% | 60.0% | 75.0% |

## Per-entity hybrid exact-span results

| Entity | Precision | Recall | F1 |
| --- | --- | --- | --- |
| PERSON | 76.2% | 96.0% | 85.0% |
| LOCATION | 90.6% | 70.9% | 79.5% |
| ORGANIZATION | 76.1% | 50.0% | 60.3% |
| ADDRESS | 98.0% | 68.6% | 80.7% |
| EMAIL_ADDRESS | 61.1% | 100.0% | 75.9% |
| PHONE_NUMBER | 58.3% | 100.0% | 73.7% |
| CREDIT_CARD | 100% | 100% | 100% |
| IBAN_CODE | 100% | 100% | 100% |
| IN_AADHAAR | 100% | 100% | 100% |
| IP_ADDRESS | 100% | 100% | 100% |

Lower precision for email/phone comes from overlapping NER fragments counted
as extra spans. The hybrid configuration never suppresses a validated
structured identifier.

## Residual leakage (hybrid anonymization)

| Metric | Value |
| --- | --- |
| Gold values still present after anonymization | 1 / 830 (0.12%) |
| Documents with any residual | 1 / 320 (0.31%) |
| Entity type | LOCATION (`ar-49`, city "حلب" was not detected by the model) |

This is a detection miss, not a restoration bug: the value was never detected.

## Performance and resources

| Metric | Value |
| --- | --- |
| NER latency p50 / p95 | 40.0 ms / 75.9 ms |
| Hybrid latency p50 / p95 | 0.8 ms / 2.5 ms (NER excluded) |
| RSS before / after loading both models | 129 MB / 1192 MB |

Measured on the development host (CPU, Node 22, q4/fp32 as listed). Memory is
dominated by the two ONNX models; a single-model deployment is smaller.

## Interpretation

- Real NER approximately doubles Persian/Arabic recall over the regex engine
  alone; the hybrid never loses structured identifiers.
- English NER alone is weak on this corpus (the English model is small), but
  the hybrid improves over regex.
- Organization recall and address spans remain the weakest areas.
- q4 quantization and tokenizer fragmentation produce noisy spans; this is
  measured, not hidden.

## Reproduce

```bash
cd packages/server/api
npx tsx bench/ner-eval/generate.ts        # regenerate the committed corpus
RUN_REAL_NER_TESTS=true npx tsx bench/ner-eval/run.ts
```

Model weights are read from the local Transformers.js cache
(`TRANSFORMERS_CACHE_DIR`, default `.cache/transformers`) and are not committed.
