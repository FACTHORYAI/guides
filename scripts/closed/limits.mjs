/**
 * What the documentation's source may be, as numbers and patterns. The pinned guides commit is untrusted content
 * (docs/ in guides: Markdown, images and two small data files): everything the build reads from it is held to these.
 * Used by `tree.mjs` (the tree), `mdx-closed.mjs` (a page) and `scripts/guides-fetch.mjs` (the archive; it carries a copy
 * of the archive's own numbers, kept equal by a test).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  /** One page, one data file, one image. */
  pageBytes: 200 * 1024,
  dataBytes: 64 * 1024,
  imageBytes: 2 * 1024 * 1024,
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
export const DOCS_BASE = '/documentation';
export const SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const FLAG = /^[a-z][a-z0-9-]{0,63}$/;
export const AREA = /^[a-z][a-z0-9-]{0,39}$/;
export const FIGURE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:en|de)\.(?:light|dark)\.webp$/;
export const IMAGE_FILE = /^[a-z0-9]+(?:[-.][a-z0-9]+)*\.(?:webp|png)$/;

/** Control characters other than tab, line feed and carriage return, and the bidirectional controls ("trojan source"). */
export const FORBIDDEN_TEXT = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069\\u2028\\u2029\\ufeff]', 'u');

/** The same for a file name, where tab, line feed and carriage return are refused too. */
export const FORBIDDEN_NAME = new RegExp('[\\u0000-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069\\u2028\\u2029\\ufeff]', 'u');
