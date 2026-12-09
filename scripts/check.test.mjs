// The check refuses what it should: run with `npm test`.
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
const refuses = (dir, ...wanted) => {
  const { status, out } = run(dir);
  assert.equal(status, 1, out);
  for (const text of wanted) assert.match(out, new RegExp(text), out);
};

test('the repository passes', () => {
  const result = run(REPO);
  assert.equal(result.status, 0, result.out);
});

test('a missing twin, a wrong area, an unknown key: the tree is refused before any page is compiled', () => {
  const dir = copy();
  fs.rmSync(path.join(dir, 'de/account/sign-up.mdx'));
  edit(dir, 'en/agent/page-awareness.mdx', (s) => s.replace('area: agent', 'area: account').replace('order: 10', 'order: 10\nowner: me'));
  refuses(dir, 'no German twin', 'but the page is in the folder agent', 'key "owner"');
});

test('a broken link, a German link out of /de/, a missing image', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => s.replace('/documentation/account/sign-in/', '/documentation/account/nope/'));
  edit(dir, 'de/getting-started.mdx', (s) => s.replace('/de/documentation/account/sign-up/', '/documentation/account/sign-up/'));
  edit(dir, 'en/workspace/calendar.mdx', (s) => `${s}\n<Shot figure="x" alt="An x" />\n`);
  refuses(dir, 'is no page of the documentation', 'leaves /de/', 'x.en.light.webp is missing');
});

test('a flag without a status, a description of two sentences, and nesting the subset does not have', () => {
  const dir = copy();
  edit(dir, 'en/workspace/courses.mdx', (s) => s.replace('status: preview\n', ''));
  edit(dir, 'en/account/sign-in.mdx', (s) => s.replace(/description: ".*"/, 'description: "One. Two."'));
  edit(dir, 'docs.config.yaml', (s) => `${s}\nextra:\n    deep: 1\n`);
  refuses(dir, 'flag and status go together', 'more than one sentence');
});

test('what the site\'s build refuses: code, expressions, raw HTML, other components, links and images outside the allowed places', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\nimport x from 'y'\n\n{1 + 1}\n\n<div>x</div>\n\n<Card>x</Card>\n\n[a](javascript:alert(1)) [b](https://evil.example/) [c](mailto:someone@example.com)\n\n![d](https://account.facthory.com/x.png)\n`);
  refuses(dir, 'import and export are not allowed', 'an expression', '<div> is not allowed', '<Card> is not allowed', 'not an https address', 'evil.example is not one the documentation may link to', 'must be a path under images/');
});

test('an image that is not an image, a name the documentation does not allow, an executable file', () => {
  const dir = copy();
  const folder = path.join(dir, 'images/app-builder/overview');
  fs.writeFileSync(path.join(folder, 'fake.en.light.webp'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(path.join(folder, 'drawing.svg'), '<svg/>');
  fs.writeFileSync(path.join(dir, 'en/Bad Name.mdx'), 'x');
  fs.writeFileSync(path.join(dir, 'en/run.mdx'), 'x', { mode: 0o755 });
  refuses(dir, 'is not a real webp image', 'drawing.svg: is not an image name', 'is not a page name', 'is executable');
});

test('the manifest: a figure of a page that does not exist, a look that is none, a crop that is not pixels, no alt text', () => {
  const dir = copy();
  edit(dir, 'screenshots.yaml', (s) => `${s}\nnope/page#x: { walk: a, artifact: b, shot: c, looks: [fr-light], crop: { x: 1, y: 2, w: 3 }, alt: { en: "An x" } }\n`);
  refuses(dir, 'the page nope/page does not exist', 'each en-light, en-dark, de-light or de-dark', 'crop is { x, y, w, h }', 'needs an alt text in de');
});

test('a .gitattributes anywhere is refused: the archive would not be the commit a reviewer reads', () => {
  const dir = copy();
  fs.writeFileSync(path.join(dir, 'en/.gitattributes'), '* export-ignore\n');
  refuses(dir, 'en/.gitattributes: is a .gitattributes file');
});

test('a hidden character written as an entity, an anchor that is no heading, a code language that does not exist', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\nSome &#x202E; text, \n\n\`\`\`constructor\nx\n\`\`\`\n`);
  refuses(dir, 'control or bidirectional character', 'names the language "constructor"');
});

test('an anchor that is no heading of the page it names', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\nA [broken anchor](#nowhere).\n`);
  refuses(dir, 'links to #nowhere, which is no heading of /documentation/getting-started/');
});

test('Markdown nested past 64 levels is refused with its line, before it is parsed', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\n${'> '.repeat(70)}deep\n`);
  refuses(dir, 'en/getting-started.mdx:\\d+: Markdown is nested deeper than 64 levels');
});

test('a footnote, a task list and a code block with more than a title', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\nNote[^1].\n\n[^1]: a note\n\n- [ ] a task\n\n\`\`\`ts tab="x"\nlet a;\n\`\`\`\n`);
  refuses(dir, 'footnotes are not allowed', 'task list', 'may carry a title');
});

test('a .gitattributes in any letter case, a `$Format:`, and a character a reader cannot see are refused', () => {
  const dir = copy();
  fs.writeFileSync(path.join(dir, 'images/.GitAttributes'), '* export-subst\n');
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\nshown $Format:%B$ here.\n`);
  refuses(dir, 'images/.GitAttributes: is a .gitattributes file', 'getting-started.mdx: contains \\$Format:');
  const literal = copy();
  edit(literal, 'en/getting-started.mdx', (s) => `${s}\nzero\u200bwidth here.\n`);
  refuses(literal, 'has a control character, a bidirectional control or a character a reader cannot see');
  const second = copy();
  edit(second, 'en/getting-started.mdx', (s) => `${s}\nzero&#x200B;width and a&#x200D;joiner and a tag &#xE0041; character and a soft&#xAD;hyphen.\n`);
  refuses(second, 'control or bidirectional character');
});

test('a link with no text, a link whose text is an address that is not where it leads, a site link to an endpoint, and two headings that would get the same id', () => {
  const dir = copy();
  edit(dir, 'en/getting-started.mdx', (s) => `${s}\n[](/pricing/) [account.facthory.com](https://evil.example/) [www.facthory.com](/pricing/) [x](/api/logout/)\n\n## Same\n\n## Same\n\n## Same-1\n`);
  refuses(dir, 'a link has no text', 'is an address, and the link leads to evil.example|host evil.example is not one', 'write words', 'is under /api/');
});
