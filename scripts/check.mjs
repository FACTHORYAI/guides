#!/usr/bin/env node
/**
 * The documentation's check: `node scripts/check.mjs [root]` (root defaults to the repository).
 *
 * It runs the SAME validator as facthory.com's build (`scripts/closed/`, a copy of `site/scripts/docs/` in the site's
 * repository, which the site's build compares with this one byte for byte): the tree's names, sizes, front matter, `meta.json`
 * and `docs.config.yaml`, every image by its bytes, and every page compiled with the closed rules (no code, expressions, raw
 * HTML, no component but Callout, Steps, Step and Shot, no link or image outside the allowed places). A page that would fail the
 * site's build fails here, naming its file and line.
 *
 * What the site does not read and this check does: `screenshots.yaml`, the manifest the product's release job reads.
 *
 * Differences from the site's check, which has the site at hand: a link to a page of the site (`/pricing/`) is checked for its
 * shape and not for the page's existence; the site's build checks that when the pin moves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { validate } from './closed/validate.mjs';
import { parseValue } from './closed/yaml-subset.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] ?? path.join(HERE, '..'));
const hosts = JSON.parse(fs.readFileSync(path.join(HERE, 'closed', 'hosts.json'), 'utf8')).hosts;
const problems = [];

let count = null;
try {
  count = await validate(ROOT, { hosts });
} catch (error) {
  problems.push(String(error.message).replace(/^the documentation source has \d+ problem\(s\):\n/, ''));
}

// the manifest: which walk shot of the product shows which figure of which page (read by the data plane's release job)
const manifestFile = path.join(ROOT, 'screenshots.yaml');
const fail = (id, message) => problems.push(`  screenshots.yaml: ${id}: ${message}`);
const LOOKS = /^(en|de)-(light|dark)$/;
if (!fs.existsSync(manifestFile)) problems.push('  screenshots.yaml: is missing');
else {
  const seen = new Set();
  for (const line of fs.readFileSync(manifestFile, 'utf8').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const at = line.indexOf(': ');
    const id = at < 0 ? line : line.slice(0, at);
    if (seen.has(id)) fail(id, 'twice');
    seen.add(id);
    let row;
    try {
      if (at < 0) throw new Error('no "id: { … }"');
      row = parseValue(line.slice(at + 2));
    } catch (error) {
      fail(id, error.message);
      continue;
    }
    const [page, figure] = id.split('#');
    if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(page ?? '') || !figure || !/^[a-z0-9-]+$/.test(figure)) fail(id, 'the id is <page>#<figure>');
    else if (!fs.existsSync(path.join(ROOT, 'en', `${page}.mdx`))) fail(id, `the page ${page} does not exist`);
    if (typeof row !== 'object' || Array.isArray(row)) {
      fail(id, 'is { walk, artifact, shot, looks, alt }');
      continue;
    }
    for (const key of ['walk', 'artifact', 'shot']) if (typeof row[key] !== 'string' || !row[key]) fail(id, `needs ${key}`);
    if (!Array.isArray(row.looks) || row.looks.length === 0 || row.looks.some((look) => !LOOKS.test(look))) fail(id, 'needs looks, each en-light, en-dark, de-light or de-dark');
    for (const lang of ['en', 'de']) if (!row.alt?.[lang]) fail(id, `needs an alt text in ${lang}`);
    if (row.crop !== undefined && !['x', 'y', 'w', 'h'].every((key) => Number.isInteger(row.crop?.[key]) && row.crop[key] >= 0)) fail(id, 'crop is { x, y, w, h } in whole pixels');
    if (row.width !== undefined && !Number.isInteger(row.width)) fail(id, 'width is a whole number');
  }
}

if (problems.length > 0) {
  console.error(`problem(s):\n${problems.map((p) => (p.startsWith('  ') ? p : `  ${p.replace(/\n/g, '\n  ')}`)).join('\n')}`);
  process.exit(1);
}
console.log(`guides: ok (${count} pages)`);
