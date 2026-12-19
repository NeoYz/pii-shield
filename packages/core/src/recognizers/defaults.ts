import { Recognizer } from '../engine/types';
import { createStandardRecognizers } from './standard';
import { createIndiaRecognizers } from './india';
import { createIranRecognizers } from './persian';
import { createMenaRecognizers } from './mena';

/**
 * Deterministic (regex/checksum/gazetteer) recognizer registry.
 *
 * Framework-independent: the API adds its Nest-coupled NER and
 * privacy-redact integrations on top. The SDK uses this set directly.
 */
export function createDeterministicRecognizers(): Recognizer[] {
  return [
    ...createStandardRecognizers(),
    ...createIndiaRecognizers(),
    ...createIranRecognizers(),
    ...createMenaRecognizers(),
  ];
}
