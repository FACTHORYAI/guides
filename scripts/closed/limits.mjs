/**
 * What the documentation's source may be, as numbers and patterns. The pinned guides commit is untrusted content
 * (docs/ in guides: Markdown, images and two small data files): everything the build reads from it is held to these.
 * Used by `tree.mjs` (the tree), `mdx-closed.mjs` (a page) and `scripts/guides-fetch.mjs` (the archive; it carries a copy
 * of the archive's own numbers, kept equal by a test).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export { FORBIDDEN_TEXT, FORBIDDEN_NAME, FORBIDDEN_TEXT_CLASS, FORBIDDEN_NAME_CLASS, HEADING_PREFIX } from './text-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The allowlist of what a page may contain (components, their attributes, link hosts, route prefixes, image types). */
export const ALLOWLIST = JSON.parse(fs.readFileSync(path.join(HERE, 'allowlist.json'), 'utf8'));

/**
 * The hosts a page may link to over https: the allowlist's own, and the host of each public build variable it names
 * (`hostsFromEnv`: the account portal, which the site names once, in wrangler.jsonc, and never in a file).
 */
export function allowedHosts(env) {
  const hosts = [...ALLOWLIST.hosts];
  for (const name of ALLOWLIST.hostsFromEnv ?? []) {
    const value = env[name];
    if (typeof value !== 'string' || !value) throw new Error(`the documentation's link hosts need ${name} (the public build values of wrangler.jsonc)`);
    hosts.push(new URL(value).hostname);
  }
  return hosts;
}

export const LIMITS = {
  /** Files in the tree, and bytes in all of them. */
  files: 2000,
  totalBytes: 96 * 1024 * 1024,
  /** One page (the largest of the 18 pages in each language today is 9.6 KiB), one data file, one image. */
  pageBytes: 48 * 1024,
  dataBytes: 64 * 1024,
  imageBytes: 2 * 1024 * 1024,
  /** All the pages of one language together, all the images together, and the search index (both languages). */
  pageBytesPerLanguage: 2 * 1024 * 1024,
  imageBytesTotal: 24 * 1024 * 1024,
  searchIndexBytes: 1024 * 1024,
  /** What compiling one page may take, and how deeply Markdown may nest (quotes in quotes, lists in lists). */
  compileMs: 10_000,
  /** All the pages together: the build stops at the first page that times out and when this is spent. */
  compileTotalMs: 120_000,
  nesting: 64,
  /** What the compiled tree of one page may hold: nodes, and the text of its nodes together. */
  treeNodes: 60_000,
  /** An image's size in pixels: each side and all of them. */
  imageSide: 6000,
  imagePixels: 16_000_000,
  /** Path length and directory depth below a language folder or `images/`. */
  pathLength: 160,
  depth: 3,
  /** Front matter and the rest. */
  title: 120,
  description: 200,
  order: 9999,
  yamlLines: 400,
  yamlValue: 300,
  yamlNesting: 3,
  listItems: 100,
  areas: 40,
  pagesPerLanguage: 600,
};

export const LANGS = ['en', 'de'];
/** Code blocks may name no language, one of these, or a language of the highlighter's own table (an own key, never `constructor`). */
export const PLAIN_LANGUAGES = ['text', 'txt', 'plain', 'plaintext', 'ansi'];
export const DOCS_BASE = '/documentation';
export const SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const FLAG = /^[a-z][a-z0-9-]{0,63}$/;
export const AREA = /^[a-z][a-z0-9-]{0,39}$/;
export const FIGURE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:en|de)\.(?:light|dark)\.webp$/;
export const IMAGE_FILE = /^[a-z0-9]+(?:[-.][a-z0-9]+)*\.(?:webp|png)$/;
