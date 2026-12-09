/**
 * The few patterns the documentation's build and its page renderer share. PURE (no file, no process): `src/lib/docs`
 * imports this file, and so does the Worker's bundle, so it must run anywhere. `limits.mjs` re-exports it.
 */

/** Control characters other than tab, line feed and carriage return, and the bidirectional controls ("trojan source"). */
export const FORBIDDEN_TEXT = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069\\u2028\\u2029\\ufeff]', 'u');

/** The same for a file name, where tab, line feed and carriage return are refused too. */
export const FORBIDDEN_NAME = new RegExp('[\\u0000-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069\\u2028\\u2029\\ufeff]', 'u');

/** Every heading id the build generates starts with this, so none can collide with an id of the page's own frame (`main`, `search`, `__next`). */
export const HEADING_PREFIX = 'doc-';

/** An anchor a link may name: a generated heading id, at most 100 characters. */
export const HEADING_ANCHOR = /^#doc-[\p{L}\p{N}_-]{1,96}$/u;
