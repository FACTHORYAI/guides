/**
 * Reads the documentation's source tree (the pinned guides commit, unpacked into `site/.guides`) as DATA, and checks it.
 * Nothing in the tree is imported or run: the tree is Markdown pages, images, `meta.json` files and `docs.config.yaml`,
 * read as bytes and parsed here. Every problem names its file; `readTree` collects them all and `assertTree` throws them
 * together. What the tree may contain (names, sizes, front matter, images) is `limits.mjs`; what a page may contain is
 * `mdx-closed.mjs`. Guides keeps a check of its own for its own pull requests; this one is what protects the site.
 *
 * Only `en/`, `de/` (pages and meta.json), `images/` and `docs.config.yaml` are read. Any other top-level file (README,
 * scripts, workflows) is never opened.
 */
import fs from 'node:fs';
import path from 'node:path';

import sharp from 'sharp';

import { LIMITS, LANGS, SEGMENT, FLAG, AREA, FIGURE_FILE, IMAGE_FILE, FORBIDDEN_TEXT, FORBIDDEN_NAME, ALLOWLIST, DOCS_BASE } from './limits.mjs';
import { parseLines, splitFrontMatter } from './yaml-subset.mjs';

const FRONT_KEYS = new Set(['title', 'description', 'area', 'order', 'updated', 'flag', 'status', 'related']);
const META_KEYS = new Set(['title', 'pages']);
const CONFIG_KEYS = new Set(['site', 'areas', 'planned', 'german_missing']);
const MAGIC = { webp: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP', png: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) };

/** The address of a page: English has no prefix, German is `/de/`, and every address ends in a slash. */
export function docsUrl(slug, lang) {
  return `${lang === 'en' ? '' : `/${lang}`}${DOCS_BASE}${slug.length ? `/${slug.join('/')}` : ''}/`;
}

const isDate = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
};

/**
 * Every entry of a directory tree, never following a link: { rel, type, size }. Types other than file and directory are returned as such.
 * `.git` and `node_modules` at the ROOT of a working checkout are skipped (they are never in an archive, which is what the site builds
 * from); everything else is listed, in every folder.
 */
export function listEntries(root) {
  const out = [];
  const visit = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      // a working checkout (not an archive) has its own git folder and installed packages: neither is the documentation
      if (dir === root && (name === '.git' || name === 'node_modules')) continue;
      const full = path.join(dir, name);
      const stat = fs.lstatSync(full);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (stat.isDirectory()) {
        out.push({ rel, type: 'dir', size: 0 });
        visit(full);
      } else if (stat.isFile()) out.push({ rel, type: 'file', size: stat.size, mode: stat.mode });
      else out.push({ rel, type: stat.isSymbolicLink() ? 'symlink' : 'special', size: 0 });
    }
  };
  visit(root);
  return out;
}

/** Checks a front matter object against the fixed schema; returns problems as strings. */
export function frontMatterProblems(data, areas) {
  const problems = [];
  for (const key of Object.keys(data)) if (!FRONT_KEYS.has(key)) problems.push(`front matter key "${key}" is not one of ${[...FRONT_KEYS].join(', ')}`);
  const text = (key, max) => {
    if (typeof data[key] !== 'string' || !data[key].trim()) problems.push(`front matter needs ${key}`);
    else if (data[key].length > max) problems.push(`${key} is over ${max} characters`);
    else if (FORBIDDEN_TEXT.test(data[key])) problems.push(`${key} has a control character`);
  };
  text('title', LIMITS.title);
  text('description', LIMITS.description);
  if (typeof data.title === 'string' && /\.$/.test(data.title)) problems.push('title ends with a period');
  if (typeof data.description === 'string' && (data.description.match(/[.!?](\s|$)/g) ?? []).length > 1) problems.push('description is more than one sentence');
  if (typeof data.area !== 'string' || !AREA.test(data.area)) problems.push('front matter needs area (an area id)');
  else if (!areas[data.area]) problems.push(`area "${data.area}" is not in docs.config.yaml`);
  if (typeof data.updated !== 'string' || !isDate(data.updated)) problems.push('updated is a release date, YYYY-MM-DD');
  if (data.order !== undefined && (!Number.isInteger(data.order) || data.order < 0 || data.order > LIMITS.order)) problems.push(`order is a whole number from 0 to ${LIMITS.order}`);
  if ((data.flag === undefined) !== (data.status === undefined)) problems.push('flag and status go together');
  if (data.status !== undefined && !['preview', 'ga'].includes(data.status)) problems.push('status is preview or ga');
  if (data.flag !== undefined && (typeof data.flag !== 'string' || !FLAG.test(data.flag))) problems.push('flag is a release flag id');
  if (data.related !== undefined) {
    if (!Array.isArray(data.related) || data.related.length > 10 || data.related.some((key) => typeof key !== 'string' || !key.split('/').every((s) => SEGMENT.test(s)))) problems.push('related is a list of at most 10 page keys');
  }
  return problems;
}

function configProblems(config) {
  const problems = [];
  for (const key of Object.keys(config)) if (!CONFIG_KEYS.has(key)) problems.push(`key "${key}" is not one of ${[...CONFIG_KEYS].join(', ')}`);
  if (config.site !== DOCS_BASE) problems.push(`site is ${DOCS_BASE}`);
  const areas = config.areas ?? {};
  if (typeof areas !== 'object' || Array.isArray(areas) || Object.keys(areas).length === 0 || Object.keys(areas).length > LIMITS.areas) problems.push('areas is a map of area ids');
  else {
    for (const [id, titles] of Object.entries(areas)) {
      if (!AREA.test(id)) problems.push(`area id "${id}" is lower case letters, digits and hyphens`);
      if (typeof titles !== 'object' || Array.isArray(titles)) problems.push(`area ${id} is { en: …, de: … }`);
      else {
        for (const key of Object.keys(titles)) if (!LANGS.includes(key)) problems.push(`area ${id} has the language "${key}"`);
        for (const lang of LANGS) if (typeof titles[lang] !== 'string' || !titles[lang] || titles[lang].length > 60 || FORBIDDEN_TEXT.test(titles[lang])) problems.push(`area ${id} needs a title in ${lang} of at most 60 characters`);
      }
    }
  }
  for (const key of ['planned', 'german_missing']) {
    const list = config[key] ?? [];
    if (!Array.isArray(list) || list.length > LIMITS.listItems || list.some((item) => typeof item !== 'string')) problems.push(`${key} is a list`);
  }
  for (const id of config.planned ?? []) if (!(config.areas ?? {})[id]) problems.push(`planned names the area ${id}, which is not one`);
  return problems;
}

async function checkImage(file, rel, expected) {
  const bytes = fs.readFileSync(file);
  if (bytes.length > LIMITS.imageBytes) return { problem: `is ${bytes.length} bytes, over the ${LIMITS.imageBytes} an image may have` };
  if (!MAGIC[expected]?.(bytes)) return { problem: `is not a real ${expected} image (its bytes say otherwise)` };
  try {
    const meta = await sharp(bytes, { limitInputPixels: LIMITS.imagePixels, failOn: 'error' }).metadata();
    if (meta.format !== expected) return { problem: `is ${meta.format}, not ${expected}` };
    if (!meta.width || !meta.height) return { problem: 'has no size' };
    if (meta.width > LIMITS.imageSide || meta.height > LIMITS.imageSide || meta.width * meta.height > LIMITS.imagePixels) return { problem: `is ${meta.width}x${meta.height} pixels, over the limit` };
    return { width: meta.width, height: meta.height, bytes: bytes.length, type: expected };
  } catch (error) {
    return { problem: `cannot be read as an image: ${String(error.message).slice(0, 80)}` };
  }
}

/**
 * The tree as data: { config, pages: { en: Map(key -> { file, rel, data, body, bodyStartLine }), de }, metas: { en: Map(dir -> meta), de },
 * images: Map('area/page/figure.en.light.webp' -> { width, height, bytes, type }), problems: string[] }.
 */
export async function readTree(root) {
  const problems = [];
  const fail = (rel, message) => problems.push(`${rel || '.'}: ${message}`);
  const entries = listEntries(root);
  let total = 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.type === 'symlink' || entry.type === 'special') fail(entry.rel, `is a ${entry.type}; only files and folders are allowed`);
    if (entry.type === 'file') {
      count += 1;
      total += entry.size;
      if (entry.mode & 0o111) fail(entry.rel, 'is executable; nothing in the tree is');
    }
    // a `.gitattributes` can make the archive GitHub serves differ from the files its commit shows (export-ignore, export-subst)
    if (entry.rel.split('/').pop().toLowerCase() === '.gitattributes') fail(entry.rel, 'is a .gitattributes file; the tree has none, so that the archive is the commit a reviewer reads');
    if (entry.rel.length > LIMITS.pathLength || FORBIDDEN_NAME.test(entry.rel) || entry.rel.includes('\\')) fail(entry.rel.slice(0, 60), 'has a name that is too long or has a character that names may not');
  }
  if (count > LIMITS.files) fail('', `has ${count} files, over ${LIMITS.files}`);
  if (total > LIMITS.totalBytes) fail('', `is ${total} bytes, over ${LIMITS.totalBytes}`);

  const readText = (rel, max) => {
    const file = path.join(root, rel);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch {
      fail(rel, 'is missing');
      return null;
    }
    if (!stat.isFile()) return null;
    if (stat.size > max) {
      fail(rel, `is ${stat.size} bytes, over ${max}`);
      return null;
    }
    const buffer = fs.readFileSync(file);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      fail(rel, 'is not UTF-8');
      return null;
    }
    if (FORBIDDEN_TEXT.test(text)) {
      fail(rel, 'has a control character, a bidirectional control or a character a reader cannot see, which a page may not');
      return null;
    }
    // what `git archive` replaces when a .gitattributes says export-subst: a page that holds it may not be the commit a reviewer reads
    if (text.includes('$Format:')) {
      fail(rel, 'contains $Format:, which `git archive` replaces with commit data (export-subst); the file is not the committed text');
      return null;
    }
    return text;
  };

  // docs.config.yaml
  let config = {};
  const configText = readText('docs.config.yaml', LIMITS.dataBytes);
  if (configText !== null) {
    try {
      config = parseLines(configText.replace(/^#.*$/gm, ''));
      for (const message of configProblems(config)) fail('docs.config.yaml', message);
    } catch (error) {
      fail('docs.config.yaml', error.message);
    }
  }
  const areas = config.areas ?? {};
  const planned = new Set(config.planned ?? []);
  const germanMissing = new Set(config.german_missing ?? []);

  const pages = { en: new Map(), de: new Map() };
  const metas = { en: new Map(), de: new Map() };
  for (const lang of LANGS) {
    const langEntries = entries.filter((entry) => entry.rel === lang || entry.rel.startsWith(`${lang}/`));
    if (!langEntries.some((entry) => entry.rel === lang && entry.type === 'dir')) {
      fail(lang, 'is missing');
      continue;
    }
    for (const entry of langEntries) {
      const rel = entry.rel.slice(lang.length + 1);
      if (!rel) continue;
      if (entry.type === 'dir') {
        const parts = rel.split('/');
        if (parts.length > LIMITS.depth - 1 || !parts.every((part) => SEGMENT.test(part))) fail(entry.rel, 'is not a folder name the documentation allows (lower case letters, digits and hyphens, at most 2 folders deep)');
        continue;
      }
      if (entry.type !== 'file') continue;
      const parts = rel.split('/');
      const name = parts.pop();
      if (parts.length > LIMITS.depth - 1 || !parts.every((part) => SEGMENT.test(part))) {
        fail(entry.rel, 'is in a folder the documentation does not allow');
        continue;
      }
      if (name === 'meta.json') {
        const text = readText(entry.rel, LIMITS.dataBytes);
        if (text === null) continue;
        let meta;
        try {
          meta = JSON.parse(text);
        } catch (error) {
          fail(entry.rel, `is not JSON: ${error.message}`);
          continue;
        }
        const dir = parts.join('/');
        const problem = metaProblem(meta);
        if (problem) fail(entry.rel, problem);
        else metas[lang].set(dir, { title: meta.title, pages: meta.pages ?? ['...'] });
        continue;
      }
      const stem = name.endsWith('.mdx') ? name.slice(0, -4) : null;
      if (stem === null || !SEGMENT.test(stem) || (stem === 'index' && parts.length > 0)) {
        fail(entry.rel, 'is not a page name the documentation allows (<lower-case-name>.mdx, or meta.json)');
        continue;
      }
      const key = [...parts, stem].join('/');
      const text = readText(entry.rel, LIMITS.pageBytes);
      if (text === null) continue;
      let split;
      try {
        split = splitFrontMatter(text);
      } catch (error) {
        fail(entry.rel, `front matter: ${error.message}`);
        continue;
      }
      for (const message of frontMatterProblems(split.data, areas)) fail(entry.rel, message);
      const folder = key.includes('/') ? key.split('/')[0] : 'start';
      if (typeof split.data.area === 'string' && split.data.area !== folder) fail(entry.rel, `area "${split.data.area}" but the page is in ${key.includes('/') ? `the folder ${folder}` : 'the root (area start)'}`);
      pages[lang].set(key, { rel: entry.rel, data: split.data, body: split.body, text, bodyStartLine: split.bodyStartLine });
    }
    if (pages[lang].size > LIMITS.pagesPerLanguage) fail(lang, `has more than ${LIMITS.pagesPerLanguage} pages`);
    const pageBytes = [...pages[lang].values()].reduce((sum, page) => sum + Buffer.byteLength(page.text), 0);
    if (pageBytes > LIMITS.pageBytesPerLanguage) fail(lang, `holds ${pageBytes} bytes of pages, over the ${LIMITS.pageBytesPerLanguage} a language may have`);
  }

  // twins
  for (const [key, page] of pages.en) if (!pages.de.has(key) && !germanMissing.has(key)) fail(page.rel, `has no German twin (de/${key}.mdx); list it in german_missing only for a reason`);
  for (const [key, page] of pages.de) if (!pages.en.has(key)) fail(page.rel, 'has no English twin');
  for (const key of germanMissing) if (!pages.en.has(key) || pages.de.has(key)) fail('docs.config.yaml', `german_missing names ${key}, which is not an English page without a German one`);

  // meta.json lists, areas
  for (const lang of LANGS) {
    for (const [dir, meta] of metas[lang]) {
      const where = `${lang}/${dir ? `${dir}/` : ''}meta.json`;
      const present = new Set();
      const prefix = `${lang}/${dir ? `${dir}/` : ''}`;
      for (const entry of entries) {
        if (!entry.rel.startsWith(prefix)) continue;
        const rest = entry.rel.slice(prefix.length);
        if (!rest || rest.includes('/')) continue;
        if (entry.type === 'dir') present.add(rest);
        else if (rest.endsWith('.mdx')) present.add(rest.slice(0, -4));
      }
      for (const name of meta.pages) {
        if (name === '...') continue;
        const isPage = pages[lang].has([...(dir ? [dir] : []), name].join('/'));
        const isFolder = metas[lang].has([...(dir ? [dir] : []), name].join('/'));
        if (!isPage && !isFolder) fail(where, `names ${name}, which is neither a page nor a folder with a meta.json`);
      }
      if (!meta.pages.includes('...')) {
        for (const name of present) if (!meta.pages.includes(name)) fail(where, `does not list ${name}`);
      }
    }
    for (const area of Object.keys(areas)) {
      if (area !== 'start' && !entries.some((entry) => entry.rel === `${lang}/${area}` && entry.type === 'dir') && !planned.has(area)) fail(lang, `area ${area} has no folder and is not planned`);
    }
  }

  // images
  const images = new Map();
  let imageBytes = 0;
  for (const entry of entries) {
    if (!entry.rel.startsWith('images/') || entry.type !== 'file') continue;
    const rel = entry.rel.slice('images/'.length);
    if (rel === '.gitkeep') continue;
    const parts = rel.split('/');
    const name = parts.pop();
    const ext = name.split('.').pop();
    if (parts.length < 1 || parts.length > LIMITS.depth || !parts.every((part) => SEGMENT.test(part)) || !IMAGE_FILE.test(name) || !ALLOWLIST.imageTypes.includes(ext)) {
      fail(entry.rel, `is not an image name the documentation allows (folders of lower case words, then <name>.${ALLOWLIST.imageTypes.join('|')})`);
      continue;
    }
    const checked = await checkImage(path.join(root, entry.rel), rel, ext);
    if (checked.problem) fail(entry.rel, checked.problem);
    else {
      images.set(rel, checked);
      imageBytes += checked.bytes;
    }
  }
  if (imageBytes > LIMITS.imageBytesTotal) fail('images', `hold ${imageBytes} bytes, over the ${LIMITS.imageBytesTotal} the images may have together`);
  for (const entry of entries) if (entry.type === 'dir' && entry.rel.startsWith('images/')) {
    const parts = entry.rel.slice('images/'.length).split('/');
    if (parts.length > LIMITS.depth || !parts.every((part) => SEGMENT.test(part))) fail(entry.rel, 'is not a folder name the documentation allows');
  }

  return { config, areas, planned, germanMissing, pages, metas, images, problems };
}

function metaProblem(meta) {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return 'is an object';
  for (const key of Object.keys(meta)) if (!META_KEYS.has(key)) return `key "${key}" is not one of ${[...META_KEYS].join(', ')}`;
  if (typeof meta.title !== 'string' || !meta.title || meta.title.length > 80) return 'needs a title of at most 80 characters';
  // checked on the decoded text: JSON writes U+202E as \u202e, which the file's own bytes do not show
  if (FORBIDDEN_TEXT.test(meta.title)) return 'has a title with a control or bidirectional character';
  if (meta.pages !== undefined) {
    if (!Array.isArray(meta.pages) || meta.pages.length > LIMITS.listItems) return 'pages is a list';
    for (const name of meta.pages) if (name !== '...' && (typeof name !== 'string' || !SEGMENT.test(name))) return `pages names "${String(name).slice(0, 40)}", which is not a page or folder name (or ...)`;
  }
  return null;
}

export class TreeError extends Error {
  constructor(problems) {
    super(`the documentation source has ${problems.length} problem(s):\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    this.problems = problems;
  }
}

export function assertNoProblems(problems) {
  if (problems.length > 0) throw new TreeError(problems);
}
