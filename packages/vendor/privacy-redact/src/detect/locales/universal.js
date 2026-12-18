/**
 * Rules that do not depend on country or language. Always included in every scope.
 */
import { luhn } from './checksums.js';

/** Universal detectors: email, cards, IBAN, +phones, and secret prefixes. */
export const UNIVERSAL_RULES = [
  {
    type: 'email',
    re: /[A-Za-z0-9._%+\-]+[@＠¢©®¤][A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/g,
    confidence: 0.98,
  },
  {
    type: 'card',
    re: /(?<![\d])(?:\d[ \-]?){12,18}\d(?![\d])/g,
    validate(m) {
      const digits = m.replace(/\D/g, '');
      if (digits.length < 13 || digits.length > 19) return 0;
      if (luhn(digits)) return 0.97;
      if (/^\d{4}[ \-]\d{4}[ \-]\d{4}[ \-]\d{4}$/.test(m.trim())) return 0.75;
      if (/^\d{4}[ \-]\d{6}[ \-]\d{5}$/.test(m.trim())) return 0.75;
      return 0;
    },
  },
  {
    type: 'card',
    re: /(?:[*xX•●·]{4}[ \-]?){1,3}\d{4}\b/g,
    confidence: 0.8,
  },
  {
    type: 'phone',
    re: /(?<![\w@.\-\/])\+\d{1,3}[\s.\-]?(?:\(?\d{1,4}\)?[\s.\-]?){2,5}\d{2,4}(?![\d\-])/g,
    validate(m) {
      const n = m.replace(/\D/g, '').length;
      return n >= 8 && n <= 15 ? 0.85 : 0;
    },
  },
  {
    type: 'account',
    re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g,
    validate: (m) =>
      m.replace(/\s/g, '').length >= 15 && /\d/.test(m) ? 0.8 : 0,
  },
  {
    type: 'secret',
    re: /\b(?:sk-[A-Za-z0-9_\-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|pk_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9\-]{10,}|AIza[0-9A-Za-z_\-]{30,}|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})\b/g,
    confidence: 0.97,
  },
  {
    type: 'secret',
    re: /\b(?:sk|pk|rk)[_\- ](?:live|test)[_\- ][A-Za-z0-9]{16,}/g,
    confidence: 0.9,
  },
  {
    type: 'secret',
    re: /\b(?:password|passwd|pwd|passcode|secret|token|api[_\- ]?key)\s*[:=]\s*(\S{4,})/gi,
    group: 1,
    confidence: 0.85,
  },
];
