import { writeFileSync } from 'node:fs';
import { DetectedEntity, PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { buildCorpus } from './corpus';
import { evaluateEntries, latencyReport } from './metrics';
import { CorpusEntry, EvaluationReport, LatencyReport } from './types';

export interface BenchmarkReport {
  generatedAt: string;
  corpus: {
    entries: number;
    entities: number;
    byLanguage: Record<string, number>;
    byFormat: Record<string, number>;
  };
  modelInitMs: number;
  quality: EvaluationReport;
  latency: {
    repeats: number;
    full: LatencyReport;
    regexOnly: LatencyReport;
    oneKilobyte: LatencyReport;
  };
  roundTrip: {
    total: number;
    correct: number;
    rate: number;
    failedIds: string[];
  };
  resources: {
    wallMs: number;
    cpuMs: number;
    cpuUtilization: number;
    rssBytes: number;
    heapUsedBytes: number;
  };
  objectives: Array<{
    id: string;
    target: string;
    measured: string;
    status: 'met' | 'missed' | 'no-data';
  }>;
}

function parseArgs(argv: string[]): {
  repeats: number;
  json: boolean;
  out?: string;
} {
  let repeats = 5;
  let json = false;
  let out: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--json') json = true;
    else if (arg === '--out') out = argv[++index];
    else if (arg.startsWith('--repeats=')) {
      repeats = Math.max(1, Number(arg.split('=')[1]) || 1);
    }
  }
  return { repeats, json, out };
}

const ONE_KB_TEXT = (
  'Contact Rahul Sharma at rahul.sharma@example.com or +91 98450 12345. ' +
  'Aadhaar 2345 6789 0123, card 4111 1111 1111 1111, IP 10.0.0.5. ' +
  'User 09123456789 in Tehran, national id 1234567890, sheba IR00 0000 0000 0000 0000 0000 00. '
)
  .repeat(10)
  .slice(0, 1024);

function timed<T>(callback: () => T): { value: T; ms: number } {
  const started = performance.now();
  const value = callback();
  return { value, ms: performance.now() - started };
}

export function runBenchmark(repeats = 5): BenchmarkReport {
  const corpus = buildCorpus();
  const wallStart = process.hrtime.bigint();
  const cpuStart = process.cpuUsage();

  const init = timed(() => {
    const recognizers = createDefaultRecognizers();
    return new PiiEngine(recognizers);
  });
  const engine = init.value;

  const quality = evaluateEntries(corpus, (entry: CorpusEntry) =>
    engine.detect(entry.text).map((entity: DetectedEntity) => ({
      entityType: entity.entityType,
      start: entity.start,
      end: entity.end,
    })),
  );

  const fullLatencies: number[] = [];
  const regexEngine = new PiiEngine(createDefaultRecognizers(), {
    statisticalNer: false,
  });
  const regexLatencies: number[] = [];
  for (let run = 0; run < repeats; run++) {
    for (const entry of corpus) {
      fullLatencies.push(timed(() => engine.detect(entry.text)).ms);
      regexLatencies.push(timed(() => regexEngine.detect(entry.text)).ms);
    }
  }

  const oneKilobyteLatencies: number[] = [];
  for (let run = 0; run < Math.max(50, repeats * 20); run++) {
    oneKilobyteLatencies.push(timed(() => regexEngine.detect(ONE_KB_TEXT)).ms);
  }

  let correct = 0;
  const failedIds: string[] = [];
  for (const entry of corpus) {
    const result = engine.anonymize(entry.text);
    const restored = engine.deanonymize(
      result.anonymizedText,
      result.entityMapping,
      result.hashMapping,
      result.encryptMapping,
    );
    if (restored === entry.text) correct += 1;
    else failedIds.push(entry.id);
  }

  const wallMs = Number(process.hrtime.bigint() - wallStart) / 1_000_000;
  const cpu = process.cpuUsage(cpuStart);
  const cpuMs = (cpu.user + cpu.system) / 1000;
  const memory = process.memoryUsage();

  const byLanguage: Record<string, number> = {};
  const byFormat: Record<string, number> = {};
  let entities = 0;
  for (const entry of corpus) {
    byLanguage[entry.language] = (byLanguage[entry.language] ?? 0) + 1;
    byFormat[entry.format] = (byFormat[entry.format] ?? 0) + 1;
    entities += entry.entities.length;
  }

  const highRisk = [
    'EMAIL_ADDRESS',
    'PHONE_NUMBER',
    'CREDIT_CARD',
    'IN_AADHAAR',
    'IR_NATIONAL_ID',
    'IR_SHEBA',
    'IP_ADDRESS',
  ];
  const highRiskMetrics = highRisk
    .map((type) => quality.byEntity[type])
    .filter(Boolean);
  const highRiskRecall = highRiskMetrics.length
    ? highRiskMetrics.reduce((sum, item) => sum + item.recall, 0) /
      highRiskMetrics.length
    : 0;
  const highRiskPrecision = highRiskMetrics.length
    ? highRiskMetrics.reduce((sum, item) => sum + item.precision, 0) /
      highRiskMetrics.length
    : 0;
  const multilingual = ['fa', 'ar', 'mixed']
    .map((language) => quality.byLanguage[language])
    .filter(Boolean);
  const multilingualF1 = multilingual.length
    ? multilingual.reduce((sum, item) => sum + item.f1, 0) / multilingual.length
    : 0;
  const roundTripRate = corpus.length ? correct / corpus.length : 0;

  return {
    generatedAt: new Date().toISOString(),
    corpus: {
      entries: corpus.length,
      entities,
      byLanguage,
      byFormat,
    },
    modelInitMs: init.ms,
    quality,
    latency: {
      repeats,
      full: latencyReport(fullLatencies),
      regexOnly: latencyReport(regexLatencies),
      oneKilobyte: latencyReport(oneKilobyteLatencies),
    },
    roundTrip: {
      total: corpus.length,
      correct,
      rate: roundTripRate,
      failedIds,
    },
    resources: {
      wallMs,
      cpuMs,
      cpuUtilization: wallMs > 0 ? cpuMs / wallMs : 0,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
    },
    objectives: [
      {
        id: 'structured-high-risk-recall',
        target: '>= 99%',
        measured: `${(highRiskRecall * 100).toFixed(1)}%`,
        status: highRiskMetrics.length
          ? highRiskRecall >= 0.99
            ? 'met'
            : 'missed'
          : 'no-data',
      },
      {
        id: 'structured-high-risk-precision',
        target: '>= 98%',
        measured: `${(highRiskPrecision * 100).toFixed(1)}%`,
        status: highRiskMetrics.length
          ? highRiskPrecision >= 0.98
            ? 'met'
            : 'missed'
          : 'no-data',
      },
      {
        id: 'multilingual-f1',
        target: '>= 90%',
        measured: `${(multilingualF1 * 100).toFixed(1)}%`,
        status: multilingual.length
          ? multilingualF1 >= 0.9
            ? 'met'
            : 'missed'
          : 'no-data',
      },
      {
        id: 'round-trip',
        target: '100%',
        measured: `${(roundTripRate * 100).toFixed(1)}%`,
        status: roundTripRate === 1 ? 'met' : 'missed',
      },
      {
        id: 'regex-only-1kb-p95',
        target: '< 10 ms',
        measured: `${latencyReport(oneKilobyteLatencies).p95.toFixed(2)} ms`,
        status: latencyReport(oneKilobyteLatencies).p95 < 10 ? 'met' : 'missed',
      },
    ],
  };
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function renderMarkdown(report: BenchmarkReport): string {
  const lines: string[] = [];
  lines.push('# PII Shield Detection Benchmark');
  lines.push('');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push('');
  lines.push(
    `Corpus: ${report.corpus.entries} entries / ${report.corpus.entities} labelled entities`,
  );
  lines.push(
    `Languages: ${Object.entries(report.corpus.byLanguage)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}`,
  );
  lines.push(
    `Formats: ${Object.entries(report.corpus.byFormat)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')}`,
  );
  lines.push('');
  lines.push('## Objectives (measured, not assumed)');
  lines.push('');
  lines.push('| Objective | Target | Measured | Status |');
  lines.push('| --- | --- | --- | --- |');
  for (const objective of report.objectives) {
    lines.push(
      `| ${objective.id} | ${objective.target} | ${objective.measured} | ${objective.status} |`,
    );
  }
  lines.push('');
  lines.push('## Detection quality');
  lines.push('');
  lines.push(
    `Overall: precision ${percent(report.quality.overall.precision)}, recall ${percent(
      report.quality.overall.recall,
    )}, F1 ${percent(report.quality.overall.f1)} (TP ${report.quality.overall.truePositives}, FP ${report.quality.overall.falsePositives}, FN ${report.quality.overall.falseNegatives})`,
  );
  for (const [title, group] of [
    ['By entity', report.quality.byEntity],
    ['By language', report.quality.byLanguage],
    ['By format', report.quality.byFormat],
  ] as const) {
    lines.push('');
    lines.push(`### ${title}`);
    lines.push('');
    lines.push('| Key | Precision | Recall | F1 | TP | FP | FN |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const [key, metrics] of Object.entries(group).sort()) {
      lines.push(
        `| ${key} | ${percent(metrics.precision)} | ${percent(metrics.recall)} | ${percent(metrics.f1)} | ${metrics.truePositives} | ${metrics.falsePositives} | ${metrics.falseNegatives} |`,
      );
    }
  }
  lines.push('');
  lines.push('## Latency');
  lines.push('');
  lines.push('| Scenario | p50 | p95 | p99 | max | throughput |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const [name, latency] of [
    ['full engine (per entry)', report.latency.full],
    ['regex-only (per entry)', report.latency.regexOnly],
    ['regex-only (1 KB text)', report.latency.oneKilobyte],
  ] as const) {
    lines.push(
      `| ${name} | ${latency.p50.toFixed(2)} ms | ${latency.p95.toFixed(2)} ms | ${latency.p99.toFixed(2)} ms | ${latency.max.toFixed(2)} ms | ${latency.throughputPerSecond.toFixed(1)}/s |`,
    );
  }
  lines.push('');
  lines.push('## Resources');
  lines.push('');
  lines.push(
    `Model init ${report.modelInitMs.toFixed(1)} ms; RSS ${(report.resources.rssBytes / 1_048_576).toFixed(1)} MB; heap ${(report.resources.heapUsedBytes / 1_048_576).toFixed(1)} MB; CPU ${percent(report.resources.cpuUtilization)} over ${report.resources.wallMs.toFixed(0)} ms.`,
  );
  lines.push('');
  lines.push('## Round-trip restoration');
  lines.push('');
  lines.push(
    `${report.roundTrip.correct}/${report.roundTrip.total} (${percent(report.roundTrip.rate)})` +
      (report.roundTrip.failedIds.length
        ? `; failed entries: ${report.roundTrip.failedIds.join(', ')}`
        : ''),
  );
  lines.push('');
  return lines.join('\n');
}

if (require.main === module) {
  const options = parseArgs(process.argv.slice(2));
  const report = runBenchmark(options.repeats);
  if (options.out) {
    writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  process.stdout.write(
    options.json
      ? `${JSON.stringify(report, null, 2)}\n`
      : renderMarkdown(report),
  );
}
