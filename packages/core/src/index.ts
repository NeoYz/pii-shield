/**
 * `@pii-shield/core` - framework-independent PII detection, anonymization,
 * restoration and tenant-context primitives.
 *
 * No NestJS, database or HTTP dependency: the API, SDKs and workers embed it.
 */
export * from './tenant-context';
export * from './engine/types';
export * from './engine/engine';
export * from './engine/operators';
export * from './engine/pipeline';
export * from './engine/restoration';
export * from './engine/global-allow-list';
export * from './engine/ner-backend';
export * from './recognizers/pattern-recognizer';
export * from './recognizers/safe-regex';
export * from './recognizers/regex-safety';
export * from './recognizers/standard';
export * from './recognizers/india';
export * from './recognizers/persian';
export * from './recognizers/mena';
export * from './recognizers/custom';
export * from './recognizers/packs';
export * from './recognizers/defaults';
