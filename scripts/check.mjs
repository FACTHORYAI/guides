#!/usr/bin/env node
/**
 * The documentation's check. No dependencies. `node scripts/check.mjs [root]` (root defaults to the repository).
 * It runs here, before a merge, and again in facthory.com's gate on the pinned checkout, so a merge here cannot
 * break the site's build. Every problem names its file; the exit code is 1 when there is one.
 *
 * Layout it checks: <root>/{en,de}/**.mdx with a meta.json per folder, docs.config.yaml, screenshots.yaml, images/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const LANGS = ['en', 'de'];
const KEYS = new Set(['title', 'description', 'area', 'order', 'updated', 'flag', 'status', 'related']);
const problems = [];
const fail = (file, message) => problems.push(`${path.relative(ROOT, file) || '.'}: ${message}`);

// ---- the YAML subset (scalars, [lists], { maps }; one key per line, one level of indented entries under a key)
function splitTop(text) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
      current += ch;
    } else if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}
export function parseValue(raw) {
  const text = raw.trim();
  if (text.startsWith('[') && text.endsWith(']')) return splitTop(text.slice(1, -1)).map(parseValue);
  if (text.startsWith('{') && text.endsWith('}')) {
    const map = {};
    for (const part of splitTop(text.slice(1, -1))) {
      const at = part.indexOf(':');
      if (at < 0) throw new Error(`not a map entry: ${part}`);
      map[parseKey(part.slice(0, at))] = parseValue(part.slice(at + 1));
    }
    return map;
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.startsWith('"') ? JSON.parse(text) : text.slice(1, -1);
  }
  if (/^-?\d+$/.test(text)) return Number(text);
  return text;
}
const parseKey = (raw) => raw.trim().replace(/^["']|["']$/g, '');
export function parseLines(text) {
  const out = {};
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\s/.test(line)) throw new Error(`line ${index + 1}: unexpected indentation`);
    const at = line.search(/:(\s|$)/);
    if (at < 0) throw new Error(`line ${index + 1}: no "key: value"`);
    const key = parseKey(line.slice(0, at));
    if (key in out) throw new Error(`line ${index + 1}: ${key} twice`);
    const rest = line.slice(at + 1).trim();
    if (rest !== '') {
      out[key] = parseValue(rest);
      continue;
    }
    // one level of nesting: the indented lines that follow are the entries of a map
    const block = [];
    while (index + 1 < lines.length && (/^  \S/.test(lines[index + 1]) || !lines[index + 1].trim() || lines[index + 1].trim().startsWith('#'))) {
      index += 1;
      block.push(lines[index].replace(/^  /, ''));
    }
    out[key] = parseLines(block.join('\n'));
  }
  return out;
}
function readFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    fail(file, 'is missing');
    return null;
  }
}
function readYaml(file) {
  const text = readFile(file);
  if (text === null) return {};
  try {
    return parseLines(text);
  } catch (error) {
    fail(file, error.message);
    return {};
  }
}

// ---- files
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}
function frontMatter(file, text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    fail(file, 'has no front matter');
    return { data: {}, body: text };
  }
  try {
    return { data: parseLines(match[1]), body: text.slice(match[0].length) };
  } catch (error) {
    fail(file, `front matter: ${error.message}`);
    return { data: {}, body: text.slice(match[0].length) };
  }
}

const config = readYaml(path.join(ROOT, 'docs.config.yaml'));
const areas = config.areas ?? {};
const planned = new Set(config.planned ?? []);
const germanMissing = new Set(config.german_missing ?? []);
for (const [id, titles] of Object.entries(areas)) {
  for (const lang of LANGS) if (!titles?.[lang]) fail(path.join(ROOT, 'docs.config.yaml'), `area ${id} has no ${lang} title`);
}

/** path under the language folder, no extension -> { lang, file, data, body } */
const pages = { en: new Map(), de: new Map() };
for (const lang of LANGS) {
  const base = path.join(ROOT, lang);
  if (!fs.existsSync(base)) {
    fail(base, 'is missing');
    continue;
  }
  for (const file of walk(base)) {
    const rel = path.relative(base, file);
    if (rel.endsWith('meta.json')) continue;
    if (!rel.endsWith('.mdx')) {
      fail(file, 'is not an .mdx page or a meta.json');
      continue;
    }
    const key = rel.slice(0, -4);
    const text = readFile(file);
    if (text === null) continue;
    const { data, body } = frontMatter(file, text);
    pages[lang].set(key, { file, data, body });
  }
}

for (const lang of LANGS) {
  for (const [key, { file, data }] of pages[lang]) {
    for (const k of Object.keys(data)) if (!KEYS.has(k)) fail(file, `front matter key "${k}" is not one of ${[...KEYS].join(', ')}`);
    for (const k of ['title', 'description', 'area', 'updated']) if (typeof data[k] !== 'string' || !data[k]) fail(file, `front matter needs ${k}`);
    if (typeof data.title === 'string' && /\.$/.test(data.title)) fail(file, 'title ends with a period');
    if (typeof data.description === 'string') {
      if (data.description.length > 200) fail(file, 'description is over 200 characters');
      if ((data.description.match(/[.!?](\s|$)/g) ?? []).length > 1) fail(file, 'description is more than one sentence');
    }
    if (data.order !== undefined && typeof data.order !== 'number') fail(file, 'order is a number');
    if (typeof data.updated === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(data.updated)) fail(file, 'updated is a release date, YYYY-MM-DD');
    if (data.area && !areas[data.area]) fail(file, `area "${data.area}" is not in docs.config.yaml`);
    const folder = key.includes('/') ? key.split('/')[0] : 'start';
    if (data.area && data.area !== folder) fail(file, `area "${data.area}" but the page is in ${key.includes('/') ? `the folder ${folder}` : 'the root (area start)'}`);
    if ((data.flag === undefined) !== (data.status === undefined)) fail(file, 'flag and status go together');
    if (data.status !== undefined && !['preview', 'ga'].includes(data.status)) fail(file, 'status is preview or ga');
    if (data.flag !== undefined && !/^[a-z][a-z0-9-]{0,63}$/.test(data.flag)) fail(file, 'flag is a release flag id');
  }
}

// twins
for (const [key, { file }] of pages.en) if (!pages.de.has(key) && !germanMissing.has(key)) fail(file, 'has no German twin (de/' + key + '.mdx); list it in german_missing only for a reason');
for (const [key, { file }] of pages.de) if (!pages.en.has(key)) fail(file, 'has no English twin');
for (const key of germanMissing) if (!pages.en.has(key) || pages.de.has(key)) fail(path.join(ROOT, 'docs.config.yaml'), `german_missing names ${key}, which is not an English page without a German one`);

// meta.json
for (const lang of LANGS) {
  const base = path.join(ROOT, lang);
  for (const file of walk(base).filter((f) => f.endsWith('meta.json'))) {
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      fail(file, `is not JSON: ${error.message}`);
      continue;
    }
    if (typeof meta.title !== 'string' || !meta.title) fail(file, 'needs a title');
    const dir = path.dirname(file);
    for (const entry of meta.pages ?? []) {
      if (!fs.existsSync(path.join(dir, `${entry}.mdx`)) && !fs.existsSync(path.join(dir, entry, 'meta.json'))) fail(file, `names ${entry}, which is neither a page nor a folder with a meta.json`);
    }
    const listed = new Set(meta.pages ?? []);
    for (const item of fs.readdirSync(dir)) {
      const stem = item.endsWith('.mdx') ? item.slice(0, -4) : item;
      if (item !== 'meta.json' && !listed.has(stem) && !(meta.pages ?? []).includes('...')) fail(file, `does not list ${item}`);
    }
  }
  for (const area of Object.keys(areas)) {
    if (!fs.existsSync(path.join(base, area)) && !planned.has(area) && area !== 'start') fail(base, `area ${area} has no folder and is not planned`);
  }
}

// links, images
const IMAGE = (area, page, figure, lang, theme) => path.join(ROOT, 'images', area, page, `${figure}.${lang}.${theme}.webp`);
for (const lang of LANGS) {
  for (const [key, { file, body, data }] of pages[lang]) {
    const prose = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const match of prose.matchAll(/\]\((\/[^)\s]*)\)/g)) {
      const link = match[1].split('#')[0];
      if (lang === 'de' && !link.startsWith('/de/')) fail(file, `German page links ${link}, which leaves /de/`);
      if (lang === 'en' && link.startsWith('/de/')) fail(file, `English page links ${link}`);
      const own = link.replace(/^\/de(?=\/)/, '');
      if (own.startsWith('/documentation/')) {
        const target = own.slice('/documentation/'.length).replace(/\/$/, '');
        if (target && !pages[lang].has(target) && !pages[lang].has(`${target}/index`)) fail(file, `links ${link}, which is no page`);
        if (!link.endsWith('/')) fail(file, `links ${link} without the closing slash`);
      }
    }
    for (const match of prose.matchAll(/<Shot\b([^>]*)\/?>/g)) {
      const figure = match[1].match(/figure="([^"]+)"/)?.[1];
      if (!figure) fail(file, '<Shot> needs figure="…"');
      if (!/alt="[^"]+"/.test(match[1])) fail(file, `<Shot figure="${figure}"> needs alt text in the page's language`);
      if (figure) for (const theme of ['light', 'dark']) if (!fs.existsSync(IMAGE(data.area, key.split('/').pop(), figure, lang, theme))) fail(file, `figure ${figure}: images/${data.area}/${key.split('/').pop()}/${figure}.${lang}.${theme}.webp is missing`);
    }
  }
}

// the manifest
const manifestFile = path.join(ROOT, 'screenshots.yaml');
for (const [id, row] of Object.entries(readYaml(manifestFile))) {
  const [page, figure] = id.split('#');
  if (!figure || !pages.en.has(page)) fail(manifestFile, `${id}: the page ${page} does not exist`);
  for (const k of ['walk', 'artifact', 'shot']) if (typeof row?.[k] !== 'string') fail(manifestFile, `${id}: needs ${k}`);
  if (!Array.isArray(row?.looks) || row.looks.length === 0) fail(manifestFile, `${id}: needs looks`);
  for (const lang of LANGS) if (!row?.alt?.[lang]) fail(manifestFile, `${id}: needs an alt text in ${lang}`);
}

if (problems.length > 0) {
  console.error(`${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`guides: ok (${pages.en.size} English pages, ${pages.de.size} German pages)`);
