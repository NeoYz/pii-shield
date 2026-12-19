# NER Backend Integration

Verified on 2026-12-19 at commit `94f7e3a` (plus this phase's changes) by running
**real ONNX inference** locally. No external model API was used.

## Reused architecture (nothing duplicated)

- `NerCoordinator` (`packages/server/api/src/app/pii/recognizers/ner-coordinator.ts`)
- `NerBackend` contract (`packages/core/src/engine/ner-backend.ts`)
- `TransformersNerRecognizer` / `TransformersNerBackend` (in-process ONNX via
  Transformers.js)
- `PresidioNerRecognizer` / `PresidioNerBackend` (existing Python sidecar)
- `LlmNerRecognizer` / `LlmNerBackend`
- `NerModelService` (active model per project)
- `PrivacyPipeline` (`packages/server/api/src/app/policy/privacy-pipeline.ts`),
  used by REST, proxy and the OpenAI gateway

The Python sidecar was not extended in this phase: the repository already has a
local ONNX path in TypeScript, which is simpler to run offline and was selected
after evaluation (see `NER_EVALUATION_RESULTS.md`).

## Models evaluated

| Model | Backend | Size (dtype) | Languages measured | License | Pinned revision |
| --- | --- | --- | --- | --- | --- |
| `Xenova/bert-base-NER` | ONNX / Transformers.js | 412 MB (fp32) | English | Apache-2.0 (base model) | `8e892123e8b7c2c0c2bd1dcb598b7d244c4e53aa` |
| `onnx-community/nym-pii-multilingual-ONNX` | ONNX / Transformers.js | 195 MB (q4) | Arabic and Persian script measured; English | MIT | `7ce7f1a4dfc55a8037c3ae539b538fee2d44e5f0` |

`HooshvareLab/bert-fa-base-uncased-ner-peyma` is listed in the admin catalog but
has PyTorch weights only; it was **not** used because no verified ONNX export is
available in this environment. No language coverage is claimed beyond what was
measured.

## Inference implementation

- **Runtime:** ONNX Runtime through `@huggingface/transformers` (already a
  dependency). CPU is the default; `TRANSFORMERS_NER_DEVICE` allows another
  Transformers.js device where available. No GPU is required.
- **Model init / warm-up / readiness:** `warmUp()` loads the pipeline and runs
  one inference. `readiness()` returns
  `disabled|unloaded|loading|ready|failed`; `GET /ready` returns 503 when an
  enabled backend is in `failed`.
- **Revision:** `TRANSFORMERS_NER_REVISION` is passed to the pipeline (pin the
  values above).
- **Input limit:** `TRANSFORMERS_NER_MAX_INPUT_LENGTH` (default 4000 chars).
  Longer text is split into overlapping windows on whitespace boundaries and
  offsets are shifted back to the original string; duplicate spans from the
  overlap are removed deterministically.
- **Confidence:** `TRANSFORMERS_NER_THRESHOLD` (default 0.6).
- **Label taxonomy:** built-in PER/LOC/ORG/GPE mapping plus a configurable
  `TRANSFORMERS_NER_LABELS` JSON map. `NYM_PII_LABEL_MAP` maps a PII model's
  labels (GIVEN_NAME, SURNAME, CITY, STREET_ADDRESS, EMAIL, ...) onto the
  canonical taxonomy.
- **Bounded resources:** one pipeline per model, result cache bounded by
  `TRANSFORMERS_NER_CACHE_SIZE`, per-backend timeout in the coordinator
  (`NER_TIMEOUT_MS`), per-request chunk windows, and process-level concurrency
  limited by the Node event loop and ONNX Runtime threads.
- **Graceful shutdown:** the process exits with the API; no external worker.
- **Privacy-safe errors:** errors contain only the model id and the underlying
  message - never input text. Inference failures throw; they are no longer
  converted to "no entities".
- **Request cancellation:** the coordinator's timeout aborts the wait; ONNX
  inference itself is not pre-emptible in-process (documented limitation).

## Offsets

- Transformers.js returns JavaScript UTF-16 offsets. Spans are validated
  against the original text and grown to Unicode word boundaries
  (`\p{L}\p{N}`), so Persian, Arabic, combining marks and emoji are handled.
- Presidio (Python) returns Unicode **code-point** offsets. They are converted
  with `offsets.ts` (`codePointSpanToUtf16`) before entering the engine.
- Tests cover emoji, supplementary-plane digits, Persian, Arabic, combining
  marks and mixed text (`test/ner-backends.test.ts`).

## Hybrid detection

Deterministic recognizers are preserved. NER spans are passed to the existing
engine as `additionalResults`; the engine performs deterministic overlap
resolution, and a validated high-risk structured identifier always wins over a
low-confidence NER span. Structured identifiers (email, phone, card, IBAN,
Aadhaar, IP) were detected at 100% exact recall in the evaluation except where
the model produced overlapping noise.

## Failure semantics

| Mode | Behaviour |
| --- | --- |
| Regex only | NER disabled; unchanged deterministic detection. |
| Optional NER | A backend failure is logged, counted (`failures`), and the request continues only if policy coverage permits. |
| Mandatory NER | `NER_STRICT=true` / `*_NER_STRICT=true` or `minimumDetectionCoverage` rejects the request before upstream transmission when a backend is unavailable, disabled, unknown, times out, or returns malformed output. |

A requested-but-disabled backend is now reported as a failure instead of being
silently dropped. The gateway rejects a request that asks for NER when no
coordinator is present.

## Configuration

```bash
TRANSFORMERS_NER_ENABLED=true
TRANSFORMERS_NER_MODEL=Xenova/bert-base-NER
TRANSFORMERS_NER_REVISION=8e892123e8b7c2c0c2bd1dcb598b7d244c4e53aa
TRANSFORMERS_NER_THRESHOLD=0.6
TRANSFORMERS_NER_MAX_INPUT_LENGTH=4000
TRANSFORMERS_NER_CACHE_SIZE=100
# TRANSFORMERS_NER_DTYPE=fp32
# TRANSFORMERS_NER_LABELS={"GIVEN_NAME":"PERSON","SURNAME":"PERSON"}
TRANSFORMERS_CACHE_DIR=.cache/transformers
NER_STRICT=true
```

## Docker NER profile

Inference is in-process, so no service is added:

```bash
docker compose -f docker-compose.yml -f docker-compose.ner.yml up --build
```

The override enables NER, pins the revision through environment variables, sets
`NER_STRICT=true` and mounts a persistent `model-cache` volume at `/models`.
The model is downloaded once; the API health endpoint is unchanged and
`/ready` reflects backend failure.

## Reproducible commands

```bash
# Real inference tests (English, Persian, Arabic, chunking)
cd packages/server/api
RUN_REAL_NER_TESTS=true npx tsx --test test/ner-real-inference.test.ts

# Focused multilingual evaluation
RUN_REAL_NER_TESTS=true npx tsx bench/ner-eval/run.ts

# Combined official-SDK + real-NER gateway test
cd packages/tests-sdk
NER_ENABLED=true bash run-e2e.sh
```

## Limitations

- The multilingual model was measured at q4 quantization; quality varies by
  entity and language.
- Persian/Arabic spans can be fragmented by the tokenizer; word-boundary growth
  and merge logic mitigate but do not eliminate this.
- ONNX inference cannot be cancelled mid-execution.
- No GPU validation was performed.
- The Presidio sidecar still supports English spaCy models only.
