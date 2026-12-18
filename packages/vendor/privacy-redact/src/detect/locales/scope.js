/**
 * Default scan scope and helpers to resolve region/language ids into packs.
 * Hindi is opt-in: hosts add 'hi' when documents are in Devanagari.
 */

export const DEFAULT_SCOPE = {
  regions: ['US', 'CA', 'GB', 'IN'],
  languages: ['en'],
};

/** Shipped Tesseract language codes always copied into public/vendor. */
export const SHIPPED_OCR_CODES = ['eng'];

/** Normalize a scope object; missing fields fall back to the default. */
export function normalizeScopeInput(scope) {
  if (scope == null)
    return {
      ...DEFAULT_SCOPE,
      regions: [...DEFAULT_SCOPE.regions],
      languages: [...DEFAULT_SCOPE.languages],
    };
  if (typeof scope !== 'object' || Array.isArray(scope)) {
    throw new TypeError(
      'createDetector(scope): scope must be an object with regions and languages',
    );
  }
  return {
    regions: scope.regions != null ? scope.regions : [...DEFAULT_SCOPE.regions],
    languages:
      scope.languages != null ? scope.languages : [...DEFAULT_SCOPE.languages],
  };
}
