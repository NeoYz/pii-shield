# Load Test Results

## Verdict

**Not executed.** No throughput, latency, memory or saturation numbers are
reported, because none were measured in this pass.

## Workload that exists

`packages/server/api/bench/k6/gateway-load.js`:

- `ramping-vus`: 0 -> 100 (1 min) -> 1000 (2 min) -> 5000 (2 min) -> 0.
- One `POST /detect` per iteration with a mixed PII sentence.
- Thresholds: `http_req_failed < 1%`, p95 < 2 s, p99 < 5 s.

Note that VUs are concurrent users, not requests per second; the achieved RPS
depends on server latency.

## Why it was not run

- k6 is not installed on this host.
- Running it via a container was not possible with the available disk space
  after the production image build filled the filesystem.
- The API needs a running instance; no stack was started in this pass.

## Required matrix (to execute later)

| Virtual users | Target | Status |
| --- | --- | --- |
| 10 | smoke | NOT RUN |
| 100 | baseline | NOT RUN |
| 500 | stress | NOT RUN |
| 1000 | stress | NOT RUN |
| 5000 | capacity | NOT RUN (needs infrastructure) |

Also required: soak test, dependency-failure scenarios (Postgres/Redis/NER
down), and a check that mandatory privacy enforcement is not bypassed under
overload. Record hardware, virtual users, achieved RPS, p50/p95/p99 latency,
TTFT for streaming, gateway overhead, CPU/memory, DB contention, queue depth,
error rate, privacy-block rate, detector failures and storage growth.

## What can be said now

Unit-level latency of the detection engine from the regression benchmark
(0.79 ms p50, 3.59 ms p95 per entry for the full engine on this host) is a
detector micro-measurement, not a gateway load result.
