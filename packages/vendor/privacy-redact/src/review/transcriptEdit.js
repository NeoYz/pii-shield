/**
 * Resolve the redacted transcript a person may have edited by hand.
 * When the auto-masked reading changes (boxes toggled), the edit is dropped
 * so leftover fixes do not hide a stale masking pass.
 */
export function resolveTranscriptEdit(computed, edit, base) {
  const stale = edit != null && base != null && computed !== base;
  const nextEdit = stale ? null : edit;
  return {
    text: nextEdit != null ? nextEdit : computed,
    edit: nextEdit,
    base: computed,
  };
}
