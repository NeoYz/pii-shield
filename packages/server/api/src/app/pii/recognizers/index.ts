import { Recognizer } from '@pii-shield/core';
import { createDeterministicRecognizers } from '@pii-shield/core';
import { createPrivacyRedactRecognizer } from './privacy-redact';

/**
 * The API's default recognizer registry: the framework-independent
 * deterministic set from `@pii-shield/core` plus the Nest-configured
 * privacy-redact integration.
 */
export function createDefaultRecognizers(
  options: {
    regionPack?: () => string;
  } = {},
): Recognizer[] {
  return [
    ...createDeterministicRecognizers(),
    createPrivacyRedactRecognizer({ regionPack: options.regionPack }),
  ];
}
