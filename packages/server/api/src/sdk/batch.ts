import { readFileSync, writeFileSync } from 'node:fs';
import { PiiEngine } from '../app/pii/engine/engine';
import { AnonymizeOptions, AnonymizeResult } from '../app/pii/engine/types';

export interface BatchItem {
  index: number;
  success: boolean;
  result?: AnonymizeResult;
  error?: string;
}

export interface BatchResult {
  total: number;
  succeeded: number;
  failed: number;
  items: BatchItem[];
}

export interface BatchOptions {
  maxWorkers?: number;
}

/**
 * Batch PII processing over lists of texts, CSV files and records.
 */
export class BatchProcessor {
  constructor(
    private readonly engine: PiiEngine,
    private readonly options: BatchOptions = {},
  ) {}

  anonymizeTexts(texts: string[], options: AnonymizeOptions = {}): BatchResult {
    const items: BatchItem[] = texts.map((text, index) => {
      try {
        return {
          index,
          success: true,
          result: this.engine.anonymize(text, options),
        };
      } catch (cause) {
        return { index, success: false, error: String(cause) };
      }
    });
    return summarize(items);
  }

  async anonymizeTextsAsync(
    texts: string[],
    options: AnonymizeOptions = {},
  ): Promise<BatchResult> {
    const limit = Math.max(1, this.options.maxWorkers ?? 4);
    const items: BatchItem[] = new Array(texts.length);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < texts.length) {
        const index = cursor++;
        try {
          items[index] = {
            index,
            success: true,
            result: this.engine.anonymize(texts[index], options),
          };
        } catch (cause) {
          items[index] = { index, success: false, error: String(cause) };
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(limit, texts.length) }, worker),
    );
    return summarize(items);
  }

  /** Anonymize the given text columns of an array of records (dataframe-like). */
  anonymizeRecords(
    records: Array<Record<string, unknown>>,
    textColumns: string[],
    options: AnonymizeOptions = {},
  ): Array<Record<string, unknown>> {
    return records.map((record) => {
      const copy: Record<string, unknown> = { ...record };
      for (const column of textColumns) {
        const value = copy[column];
        if (typeof value === 'string' && value) {
          copy[column] = this.engine.anonymize(value, options).anonymizedText;
        }
      }
      return copy;
    });
  }

  /** Stream a CSV file row by row, anonymizing the given text columns. */
  anonymizeCsv(
    inputPath: string,
    outputPath: string,
    textColumns: string[],
    options: AnonymizeOptions = {},
  ): BatchResult {
    const rows = parseCsv(readFileSync(inputPath, 'utf8'));
    if (!rows.length) {
      writeFileSync(outputPath, '');
      return summarize([]);
    }
    const header = rows[0];
    const indexes = textColumns
      .map((column) => header.indexOf(column))
      .filter((index) => index >= 0);

    const items: BatchItem[] = [];
    const output: string[][] = [header];
    rows.slice(1).forEach((row, index) => {
      if (!row.some((cell) => cell !== '')) return;
      try {
        const copy = [...row];
        for (const columnIndex of indexes) {
          if (copy[columnIndex]) {
            const result = this.engine.anonymize(copy[columnIndex], options);
            copy[columnIndex] = result.anonymizedText;
            items.push({ index, success: true, result });
            continue;
          }
        }
        if (!indexes.length) items.push({ index, success: true });
        output.push(copy);
      } catch (cause) {
        items.push({ index, success: false, error: String(cause) });
        output.push(row);
      }
    });
    writeFileSync(outputPath, serializeCsv(output));
    return summarize(items);
  }
}

function summarize(items: BatchItem[]): BatchResult {
  const succeeded = items.filter((item) => item.success).length;
  return {
    total: items.length,
    succeeded,
    failed: items.length - succeeded,
    items,
  };
}

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function serializeCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) =>
          /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
        )
        .join(','),
    )
    .join('\n');
}
