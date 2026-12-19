import { Strategy } from '@pii-shield/core';
import { AppType } from './apps.dto';

/**
 * Versioned application templates.
 *
 * A template only seeds an application's initial configuration. It never
 * overrides platform/project mandatory policy, and selecting one does not
 * imply regulatory compliance.
 */
export interface ApplicationTemplate {
  id: string;
  version: number;
  name: string;
  description: string;
  appType: AppType;
  strategies: Record<string, Strategy>;
  suggestedPolicyActions: Record<string, string>;
  enforcementMode: 'standard' | 'strict';
  retentionSeconds: number;
  detectorRequirements: {
    nerBackends: string[];
    minimumDetectionCoverage?: number;
  };
  restorationRestrictions: {
    restoreEnabled: boolean;
  };
}

const BASE: Record<string, Strategy> = {
  EMAIL_ADDRESS: 'replace',
  PHONE_NUMBER: 'replace',
  PERSON: 'replace',
  LOCATION: 'replace',
  ORGANIZATION: 'replace',
  CREDIT_CARD: 'mask',
  IBAN_CODE: 'mask',
  US_SSN: 'mask',
  NATIONAL_ID: 'mask',
};

function template(
  input: Partial<ApplicationTemplate> &
    Pick<ApplicationTemplate, 'id' | 'name' | 'description' | 'appType'>,
): ApplicationTemplate {
  return {
    version: 1,
    strategies: { ...BASE },
    suggestedPolicyActions: {},
    enforcementMode: 'standard',
    retentionSeconds: 86_400,
    detectorRequirements: { nerBackends: [] },
    restorationRestrictions: { restoreEnabled: true },
    ...input,
  };
}

export const APPLICATION_TEMPLATES: ApplicationTemplate[] = [
  template({
    id: 'general-ai-assistant',
    name: 'General AI Assistant',
    description: 'Balanced defaults for a general-purpose assistant.',
    appType: 'general',
  }),
  template({
    id: 'customer-support',
    name: 'Customer Support',
    description:
      'Prioritises contact identifiers and keeps restoration for support replies.',
    appType: 'customer-support',
    strategies: { ...BASE, CREDIT_CARD: 'redact', API_KEY: 'redact' },
    suggestedPolicyActions: { CREDIT_CARD: 'redact', API_KEY: 'block' },
    retentionSeconds: 7 * 86_400,
  }),
  template({
    id: 'human-resources',
    name: 'Human Resources',
    description: 'Strict handling of candidate and employee data.',
    appType: 'hr',
    enforcementMode: 'strict',
    strategies: { ...BASE, PERSON: 'replace', US_SSN: 'redact' },
    suggestedPolicyActions: { US_SSN: 'block' },
    restorationRestrictions: { restoreEnabled: false },
  }),
  template({
    id: 'healthcare',
    name: 'Healthcare',
    description: 'Minimal retention and no automatic restoration.',
    appType: 'healthcare',
    enforcementMode: 'strict',
    retentionSeconds: 3600,
    restorationRestrictions: { restoreEnabled: false },
  }),
  template({
    id: 'financial-services',
    name: 'Financial Services',
    description: 'Stronger handling for account and payment identifiers.',
    appType: 'financial',
    enforcementMode: 'strict',
    strategies: { ...BASE, CREDIT_CARD: 'redact', IBAN_CODE: 'redact' },
    suggestedPolicyActions: { CREDIT_CARD: 'redact' },
    retentionSeconds: 30 * 86_400,
    restorationRestrictions: { restoreEnabled: false },
  }),
  template({
    id: 'legal-documents',
    name: 'Legal and Documents',
    description: 'Longer retention with restoration restricted to reviewers.',
    appType: 'legal',
    retentionSeconds: 90 * 86_400,
    restorationRestrictions: { restoreEnabled: false },
  }),
  template({
    id: 'developer-sandbox',
    name: 'Developer Sandbox',
    description:
      'Permissive defaults for local development with synthetic data.',
    appType: 'developer',
    enforcementMode: 'standard',
    retentionSeconds: 86_400,
  }),
  template({
    id: 'custom',
    name: 'Custom Application',
    description:
      'Start from the project defaults and configure everything manually.',
    appType: 'custom',
    strategies: {},
  }),
];

export function findTemplate(id: string): ApplicationTemplate | undefined {
  return APPLICATION_TEMPLATES.find((entry) => entry.id === id);
}
