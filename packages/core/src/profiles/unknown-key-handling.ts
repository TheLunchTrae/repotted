/**
 * A file with a key Repotted doesn't know is refused, since a misspelled key
 * would otherwise stop managing what it was meant to set. The web app maps
 * this module to its own (packages/web/aliases.ts), which skips those keys:
 * plans warn about them, and the editor shows them and removes them on save.
 */
export const unknownKeyHandling: 'refused' | 'skipped' = 'refused';
