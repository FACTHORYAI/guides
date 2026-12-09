// The check refuses what it should: run with `node --test scripts/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = path.join(REPO, 'scripts/check.mjs');

function copy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guides-check-'));
  for (const item of ['en', 'de', 'images', 'docs.config.yaml', 'screenshots.yaml']) fs.cpSync(path.join(REPO, item), path.join(dir, item), { recursive: true });
  return dir;
}
function run(dir) {
  const result = spawnSync(process.execPath, [CHECK, dir], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout + result.stderr };
}
function edit(dir, file, change) {
  const full = path.join(dir, file);
  fs.writeFileSync(full, change(fs.readFileSync(full, 'utf8')));
}

test('the repository passes', () => {
  const result = run(REPO);
  assert.equal(result.status, 0, result.out);
});
test('a broken link, a German link out of /de/, a missing twin, a wrong area, an unknown key, a missing image', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => s.replace('/documentation/account/sign-in/', '/documentation/account/nope/'));
  edit(dir, 'de/getting-started.mdx', (s) => s.replace('/de/documentation/account/sign-up/', '/documentation/account/sign-up/'));
  fs.rmSync(path.join(dir, 'de/account/sign-up.mdx'));
  edit(dir, 'en/agent/page-awareness.mdx', (s) => s.replace('area: agent', 'area: account').replace('order: 10', 'order: 10\nowner: me'));
  edit(dir, 'en/workspace/calendar.mdx', (s) => `${s}\n<Shot figure="x" alt="An x" />\n`);
  const { status, out } = run(dir);
  assert.equal(status, 1);
  for (const wanted of ['which is no page', 'leaves /de/', 'no German twin', 'but the page is in the folder agent', 'key "owner"', 'x.en.light.webp is missing']) assert.match(out, new RegExp(wanted));
});
test('a flag without a status, a description of two sentences, and nesting the subset does not have', () => {
  const dir = copy();
  edit(dir, 'en/workspace/courses.mdx', (s) => s.replace('status: preview\n', ''));
  edit(dir, 'en/account/sign-in.mdx', (s) => s.replace(/description: ".*"/, 'description: "One. Two."'));
  edit(dir, 'docs.config.yaml', (s) => `${s}\nextra:\n    deep: 1\n`);
  const { status, out } = run(dir);
  assert.equal(status, 1);
  assert.match(out, /flag and status go together/);
  assert.match(out, /more than one sentence/);
});
