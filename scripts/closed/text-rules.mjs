/**
 * The few patterns the documentation's build and its page renderer share. PURE (no file, no process): `src/lib/docs`
 * imports this file, and so does the Worker's bundle, so it must run anywhere. `limits.mjs` re-exports it.
 */

/**
 * What a text of the documentation may not contain, because a reader cannot see it (or it changes how the text reads): every
 * bidirectional control (`Bidi_Control`: the marks, the embeddings, the overrides and the isolates), every control character
 * (`Cc`, C0 and C1) except tab, line feed and carriage return, the soft hyphen, the Mongolian vowel separator, the zero-width
 * characters and the direction marks (U+200B to U+200F: this refuses the zero-width joiner U+200D too, which no page of the
 * pinned tree uses; an emoji sequence that needs one is written as the emoji it is), the line and paragraph separators, the word
 * joiner and the invisible operators (U+2060 to U+2064), the byte order mark, the variation selectors of text (U+FE00 to U+FE0E;
 * U+FE0F, the emoji presentation selector, stays), and the tag characters (U+E0000 to U+E007F, which hide a message in plain text).
 */
const HIDDEN = '\\p{Bidi_Control}\\u00ad\\u180e\\u200b-\\u200f\\u2028\\u2029\\u2060-\\u2064\\ufeff\\ufe00-\\ufe0e\\u{e0000}-\\u{e007f}';
/** The class body of the characters a text may not hold; the others' sources use it (the pin body's `UNSAFE`). */
export const FORBIDDEN_TEXT_CLASS = `\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f${HIDDEN}`;
export const FORBIDDEN_TEXT = new RegExp(`[${FORBIDDEN_TEXT_CLASS}]`, 'u');

/** The same for a file name, where tab, line feed and carriage return are refused too (every control character). */
export const FORBIDDEN_NAME_CLASS = `\\u0000-\\u001f\\u007f-\\u009f${HIDDEN}`;
export const FORBIDDEN_NAME = new RegExp(`[${FORBIDDEN_NAME_CLASS}]`, 'u');

/** Every heading id the build generates starts with this, so none can collide with an id of the page's own frame (`main`, `search`, `__next`). */
export const HEADING_PREFIX = 'doc-';

/** An anchor a link may name: a generated heading id, at most 100 characters. */
export const HEADING_ANCHOR = /^#doc-[\p{L}\p{N}_-]{1,96}$/u;
