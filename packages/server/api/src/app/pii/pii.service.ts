import { Injectable } from '@nestjs/common';
import { PiiEngine } from '@pii-shield/core';
import {
  AnonymizeOptions,
  AnonymizeResult,
  DetectedEntity,
  Recognizer,
} from '@pii-shield/core';

@Injectable()
export class PiiService {
  private readonly baseList: Recognizer[];

  constructor(private readonly engine: PiiEngine) {
    this.baseList = [...engine.recognizers];
  }

  get supportedEntities(): string[] {
    return this.engine.supportedEntities;
  }

  /** Configured global confidence floor (policy layers may only raise it). */
  get scoreThreshold(): number {
    return this.engine.defaultScoreThreshold;
  }

  /**
   * Append recognizers managed at runtime (admin panel) to the static
   * built-in + YAML registry. Always rebuilds from the base list, so removed
   * recognizers disappear immediately.
   */
  applyRecognizers(recognizers: Recognizer[]): void {
    this.engine.setRecognizers(recognizers);
  }

  /** The static built-in + YAML recognizers, before any admin overrides. */
  get baseRecognizers(): Recognizer[] {
    return this.baseList;
  }

  detect(text: string, options: AnonymizeOptions = {}): DetectedEntity[] {
    return this.engine.detect(text, options);
  }

  anonymize(text: string, options: AnonymizeOptions = {}): AnonymizeResult {
    return this.engine.anonymize(text, options);
  }

  deanonymize(
    text: string,
    entityMapping: Record<string, string>,
    hashMapping?: Record<string, string>,
    encryptMapping?: Record<string, string>,
  ): string {
    return this.engine.deanonymize(
      text,
      entityMapping,
      hashMapping,
      encryptMapping,
    );
  }
}
