/**
 * Resource limits for untrusted documents.
 *
 * Parsing a PDF or decoding a huge image happens in the browser, but an
 * oversized file can still freeze the tab or exhaust memory (decompression
 * bombs, absurd page dimensions). These pure helpers keep the policy in one
 * testable place.
 */

export const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_PDF_PAGES = 60;
export const MAX_SIDE = 9000;
export const MAX_PIXELS = 40_000_000; // ~40 MP per rendered page

export function assertFileSize(bytes, max = MAX_FILE_BYTES) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw new Error('Invalid file size.');
  }
  if (bytes > max) {
    throw new Error(
      `File is too large (${(bytes / 1_048_576).toFixed(1)} MB). The limit is ${Math.floor(max / 1_048_576)} MB.`,
    );
  }
}

/**
 * Clamp the render scale so a page stays within the side and pixel budgets.
 * Normal A4/Letter pages keep the requested scale.
 */
export function fitScale(
  { width, height },
  requestedScale,
  { maxSide = MAX_SIDE, maxPixels = MAX_PIXELS } = {},
) {
  if (!(width > 0) || !(height > 0) || !(requestedScale > 0)) {
    throw new Error('Invalid page dimensions.');
  }
  let scale = requestedScale;
  const longest = Math.max(width, height) * scale;
  if (longest > maxSide) scale *= maxSide / longest;
  const pixels = width * height * scale * scale;
  if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
  return scale;
}
