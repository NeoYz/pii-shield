declare module 'privacy-redact' {
  export interface Finding {
    type: string;
    start: number;
    end: number;
    confidence: number;
  }

  export interface FindingSummary {
    type: string;
    label: string;
    count: number;
  }

  export function findSensitive(text: string, types?: string[]): Finding[];
  export function redactDocument(
    text: string,
    types?: string[],
  ): { text: string; findings: FindingSummary[] };
  export const TEXT_TYPES: string[];
  export const CATEGORIES: Record<
    string,
    { label: string; icon: string; regions: string[] }
  >;
}

declare module 'privacy-redact/react' {
  import { ComponentType } from 'react';

  export interface RedactResult {
    file: Blob;
    filename: string;
    findings: Array<{ type: string; label: string; count: number }>;
    clean: boolean;
    truncated: boolean;
    transcript: string;
  }

  export const PrivacyRedactReview: ComponentType<{
    file?: File;
    style?: 'blur' | 'pixelate' | 'blackout';
    strength?: number;
    languages?: string[];
    regions?: string[];
    actions?: string[];
    onResult?: (result: RedactResult) => void;
  }>;
}

declare module 'privacy-redact/vite' {
  import { Plugin } from 'vite';
  export function privacyRedact(options?: Record<string, unknown>): Plugin;
}
