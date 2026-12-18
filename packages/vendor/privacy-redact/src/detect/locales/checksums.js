/**
 * Checksums and PAN shape helpers shared by region packs and the public patterns API.
 */

/** Luhn checksum – used to tell real card numbers from random digit runs. */
export function luhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return digits.length > 0 && sum % 10 === 0;
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** Verhoeff checksum - used to tell real Aadhaar numbers from random 12-digit runs. */
export function verhoeff(digits) {
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    const n = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (n < 0 || n > 9) return false;
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][n]];
  }
  return digits.length > 0 && c === 0;
}

export const PAN_DIGIT_TO_LETTER = {
  0: 'O',
  1: 'I',
  2: 'Z',
  5: 'S',
  6: 'G',
  8: 'B',
};
export const PAN_LETTER_TO_DIGIT = {
  O: '0',
  D: '0',
  I: '1',
  L: '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
};
export const PAN_TRAILING_NOISE = '|])!/\\';
export const PAN_HOLDER_TYPES = 'PCHFATBLJG';

/**
 * True if a 10-char value is a PAN once common OCR look-alike swaps are undone.
 * `minExact` is how many characters must already be the right kind without any repair.
 */
export function looksLikePan(value, minExact = 0) {
  if (value.length !== 10) return false;
  let exact = 0;
  for (let i = 0; i < 10; i++) {
    const c = value[i];
    const wantLetter = i < 5 || i === 9;
    if (wantLetter ? c >= 'A' && c <= 'Z' : c >= '0' && c <= '9') {
      exact++;
      continue;
    }
    const repaired = wantLetter
      ? PAN_DIGIT_TO_LETTER[c]
      : PAN_LETTER_TO_DIGIT[c];
    if (!repaired && !(i === 9 && PAN_TRAILING_NOISE.includes(c))) return false;
  }
  return exact >= minExact;
}
