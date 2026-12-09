#!/usr/bin/env node
/**
 * Checks a documentation tree the way the site's build does, without building anything: the tree's names, sizes, front
 * matter, data files and images (tree.mjs), then every page compiled with the closed pipeline (mdx-closed.mjs).
 *
 *   node scripts/closed/validate.mjs <the documentation folder> --hosts <host,host> [--site-paths <a JS or JSON list>]
 *
 * This file and its neighbours are kept IDENTICAL in two places: `site/scripts/docs/` in facthory.com's repository and
 * `scripts/closed/` in the guides repository, whose pull requests run it. facthory.com's docs build compares the copy in the
 * pinned guides commit with its own (`scripts/docs-closed-copy.mjs`, by hash, reading the files as data) and fails when they
 * differ, so a page the site would refuse is red in guides first and the two cannot drift apart.
 *
 * `--hosts` names the https hosts a page may link to (the site takes them from its public build values, guides from
 * `scripts/closed/hosts.json`, which the site compares as well). Without `--site-paths`, a link to a page of the site is checked
 * for its shape and not for the page's existence (guides cannot know the site's routes; the site's build does). Exits 1 on a
 * problem, naming each file and line.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readTree, assertNoProblems } from './tree.mjs';
import { compileTree } from './compile-tree.mjs';

/** The list `export default [...]` of the site's generated paths, or a JSON array, read as text and never run. */
export function readSitePaths(file) {
  const text = fs.readFileSync(file, 'utf8');
  return new Set(JSON.parse(text.slice(text.indexOf('[')).replace(/;\s*$/, '')));
}

/** Throws every problem; returns the number of pages. `options`: { hosts: string[], sitePaths: Set | null }. */
export async function validate(root, { hosts, sitePaths = null }) {
  const tree = await readTree(path.resolve(root));
  assertNoProblems(tree.problems);
  const { compiled, problems } = await compileTree(tree, { sitePaths, hosts });
  assertNoProblems(problems);
  return compiled.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const at = args.indexOf(flag);
    return at >= 0 ? args.splice(at, 2)[1] : undefined;
  };
  const hosts = take('--hosts');
  const sitePaths = take('--site-paths');
  if (args.length !== 1 || hosts === undefined) {
    console.error('usage: validate.mjs <the documentation folder> --hosts <host,host> [--site-paths <file>]');
    process.exit(2);
  }
  validate(args[0], { hosts: hosts.split(',').filter(Boolean), sitePaths: sitePaths ? readSitePaths(sitePaths) : null }).then(
    (count) => console.log(`docs: ok (${count} pages)`),
    (error) => {
      console.error(error.message);
      process.exit(1);
    }
  );
}
