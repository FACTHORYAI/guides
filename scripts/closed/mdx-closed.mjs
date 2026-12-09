/**
 * The closed pipeline: how a page of the documentation is read. The pinned guides commit is untrusted content, so a page may
 * hold Markdown and the few components of `scripts/docs/allowlist.json` with string-literal attributes, and nothing else.
 * Anything else fails the build, naming the file and line:
 *
 *   - ESM (`import`, `export`), expressions (`{…}`, in text, flow or an attribute's value), attribute spreads;
 *   - raw HTML, JSX fragments, any element that is not an allowed component (an intrinsic `<div>` is one), an attribute
 *     the component does not take, or one whose value is not a string that fits its rule;
 *   - a link that leaves the allowed places (the docs' own pages, this site's pages, https to the hosts of the allowlist);
 *     `mailto:`, `javascript:`, `data:`, `http:`, `//host` and everything else; an anchor that is no heading of the page it names;
 *   - an image that is not `images/<path>` of the tree (verified by its bytes, `tree.mjs`), or a reference-style image;
 *   - a control or bidirectional character in any text, code, alt text or title, AFTER the Markdown is decoded (`&#x202E;`);
 *   - a custom heading id (`## Title [#id]`), footnotes and task lists, a code block that names a language the highlighter does
 *     not have or carries more than a title, Markdown nested deeper than 64 levels, and any node type this list does not know.
 *
 * A page is NOT compiled to code. The processor runs the Markdown and component plugins, the highlighter, and stops: the last
 * plugin takes the hast tree, writes a clean copy of it (only the allowed node keys) and ends the run, so no JavaScript is ever
 * made from a page and nothing is evaluated. The tree is checked by `hast-check.mjs` and rendered by `src/lib/docs/render.tsx`.
 */
import { compile } from '@mdx-js/mdx';
import { remarkHeading, remarkStructure, rehypeCode, remarkGfm } from 'fumadocs-core/mdx-plugins';
import { bundledLanguages } from 'shiki';

import { ALLOWLIST, FORBIDDEN_NAME, FORBIDDEN_TEXT, HEADING_PREFIX, LIMITS, PLAIN_LANGUAGES, SEGMENT } from './limits.mjs';
import { ruleProblem, sitePathProblem, textOf, treeProblems } from './hast-check.mjs';

const COMPONENTS = ALLOWLIST.components;
const NODE_TYPES = new Set([
  'root', 'paragraph', 'heading', 'thematicBreak', 'blockquote', 'list', 'listItem', 'table', 'tableRow', 'tableCell',
  'text', 'emphasis', 'strong', 'delete', 'inlineCode', 'code', 'break', 'link', 'image', 'definition', 'linkReference',
  'mdxJsxFlowElement', 'mdxJsxTextElement',
]);
const CONTAINERS = new Set(['blockquote', 'listItem', 'mdxJsxFlowElement', 'mdxJsxTextElement']);
const NOT_ALLOWED = {
  mdxjsEsm: 'import and export are not allowed in a page',
  mdxFlowExpression: 'an expression {…} is not allowed in a page',
  mdxTextExpression: 'an expression {…} is not allowed in a page',
  html: 'raw HTML is not allowed in a page',
  imageReference: 'a reference-style image is not allowed; write ![alt](images/…) inline',
  yaml: 'front matter belongs at the top of the page only',
  toml: 'front matter belongs at the top of the page only',
  footnoteReference: 'footnotes are not allowed in a page',
  footnoteDefinition: 'footnotes are not allowed in a page',
};
/** The anchor of a link as an author writes it: the heading's own words, `#some-heading`. The build adds the prefix. */
const FRAGMENT = /^#[\p{L}\p{N}_-]{1,92}$/u;
const SITE_PATH = /^\/[A-Za-z0-9_\-/]*$/;
const NAMED = { '/documentation/': 'en', '/de/documentation/': 'de' };
const CODE_TITLE = /^title="[^"\\\n\r]{1,120}"$/;
const LANGUAGE = /^[A-Za-z0-9+#._-]{1,30}$/;

const describe = (names) => names.map((name) => `<${name}>`).join(', ');

/**
 * Whether a link may stand, where it leads and what it becomes. `ctx`: { lang, pageUrl, pageUrls: Set of the docs' own
 * addresses, sitePaths: Set of this site's served paths (English, with the closing slash; null where the site is not at hand:
 * a link is then checked for its shape, and the site's own build checks it exists), hosts: the https hosts a page may link to }.
 * Returns { problem } or { href, docs }, `href` as the page will carry it (a relative link made absolute, an anchor of the
 * documentation given the heading prefix) and `docs` { path, id } for a link into the documentation with an anchor, else null.
 */
export function resolveLink(url, ctx) {
  const refuse = (problem) => ({ problem });
  if (typeof url !== 'string' || url === '') return refuse('a link has no address');
  if (url.length > 500 || /[\s\\]/u.test(url) || FORBIDDEN_NAME.test(url)) return refuse(`the address "${url.slice(0, 60)}" has a space, a backslash or a control or hidden character`);
  const anchor = (fragment) => ({ href: `#${HEADING_PREFIX}${fragment.slice(1)}`, docs: { path: ctx.pageUrl, id: `${HEADING_PREFIX}${fragment.slice(1)}` } });
  if (url.startsWith('#')) return FRAGMENT.test(url) ? anchor(url) : refuse(`the anchor "${url.slice(0, 60)}" is not a heading's id`);
  if (url.startsWith('//')) return refuse(`"${url}" is a protocol-relative address`);
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)) {
    if (!url.startsWith('https://')) return refuse(`"${url.slice(0, 60)}" is not an https address (mailto:, javascript:, data:, http: and the rest are refused)`);
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return refuse(`"${url.slice(0, 60)}" is not an address`);
    }
    if (parsed.username || parsed.password || parsed.port) return refuse(`"${url.slice(0, 60)}" has a login or a port`);
    if (!ctx.hosts.includes(parsed.hostname)) return refuse(`the host ${parsed.hostname} is not one the documentation may link to (${ctx.hosts.join(', ') || 'none'}; a host is added in the site's repository: scripts/docs/allowlist.json)`);
    if (parsed.hash && !/^#[\p{L}\p{N}_-]{1,100}$/u.test(parsed.hash)) return refuse(`the anchor "${parsed.hash.slice(0, 60)}" is not a heading's id`);
    return { href: url, docs: null };
  }
  const hashAt = url.indexOf('#');
  const fragment = hashAt >= 0 ? url.slice(hashAt) : '';
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  if (fragment && !FRAGMENT.test(fragment)) return refuse(`the anchor "${fragment.slice(0, 60)}" is not a heading's id`);
  if (beforeHash.includes('?')) return refuse(`"${url.slice(0, 60)}" has a query; only links to the allowed hosts may`);
  const german = ctx.lang === 'de';
  const docsTarget = (path) => {
    if (!ctx.pageUrls.has(path)) return refuse(`${path} is no page of the documentation (an address ends in a slash)`);
    return fragment ? { href: `${path}#${HEADING_PREFIX}${fragment.slice(1)}`, docs: { path, id: `${HEADING_PREFIX}${fragment.slice(1)}` } } : { href: path, docs: null };
  };
  if (beforeHash.startsWith('/')) {
    const inDe = beforeHash === '/de' || beforeHash.startsWith('/de/');
    if (german && !inDe) return refuse(`a German page links ${beforeHash}, which leaves /de/`);
    if (!german && inDe) return refuse(`an English page links ${beforeHash}`);
    if (Object.keys(NAMED).some((prefix) => beforeHash.startsWith(prefix) || beforeHash + '/' === prefix)) {
      if (!SITE_PATH.test(beforeHash)) return refuse(`"${beforeHash.slice(0, 60)}" is not an address of this site`);
      return docsTarget(beforeHash);
    }
    // the one rule for the site's own pages (hast-check.mjs), which the tree is held to again when it is read
    const problem = sitePathProblem(beforeHash, ctx.sitePaths);
    return problem ? refuse(problem) : { href: url, docs: null };
  }
  // a relative link: it must resolve, from this page's own address, to a page of the documentation
  if (beforeHash === '') return refuse('a link has no address');
  const resolved = new URL(beforeHash, `https://docs.invalid${ctx.pageUrl}`);
  if (!ctx.pageUrls.has(resolved.pathname)) return refuse(`${beforeHash} leads to ${resolved.pathname}, which is no page of the documentation`);
  return docsTarget(resolved.pathname);
}

/** The problem with a link, or null (what `resolveLink` says, without where it leads). */
export function linkProblem(url, ctx) {
  return resolveLink(url, ctx).problem ?? null;
}

/** What a link shows: its text, the code in it, the alt text of an image in it. */
export function linkText(node) {
  if (node.type === 'text' || node.type === 'inlineCode') return String(node.value ?? '');
  if (node.type === 'image') return String(node.alt ?? '');
  return (node.children ?? []).map(linkText).join('');
}

/** A text that begins as an address: a scheme, `www.`, or a host name (`account.facthory.com`, `account.facthory.com/x`). */
const ADDRESS_TEXT = /^(?:https?:\/\/|www\.)|^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i;

/**
 * The problem with what a link says it is, or null. A link has text (a reader decides on it); a link whose text is itself an address or
 * a host name must lead to that same host and path (`[account.facthory.com](https://account.facthory.com/)` does,
 * `[account.facthory.com](https://other.example/)` does not: the words would be the lure). The query and the anchor are not compared.
 * `url` is the destination as the author wrote it; a destination on this site has no host to show, so a text that is an address does not
 * fit it.
 */
export function linkTextProblem(text, url) {
  const shown = text.trim();
  if (shown === '') return 'a link has no text (a reader decides on what a link says)';
  if (!ADDRESS_TEXT.test(shown)) return null;
  const word = shown.split(/\s+/)[0];
  if (word !== shown) return `the link text "${shown.slice(0, 60)}" begins as an address and says more; make the text the words or only the address it leads to`;
  let seen;
  let target;
  try {
    seen = new URL(/^https?:\/\//i.test(word) ? word : `https://${word}`);
    target = /^https:\/\//.test(url) ? new URL(url) : null;
  } catch {
    return `the link text "${shown.slice(0, 60)}" looks like an address and is not one`;
  }
  if (target === null) return `the link text "${shown.slice(0, 60)}" is an address, and the link leads to a page of the documentation or of this site: write words`;
  const path = (u) => u.pathname.replace(/\/+$/, '');
  if (seen.hostname.toLowerCase() !== target.hostname.toLowerCase() || path(seen) !== path(target)) {
    return `the link text "${shown.slice(0, 60)}" is an address, and the link leads to ${target.hostname}${target.pathname.slice(0, 40)}: an address as the text must be where it leads`;
  }
  return null;
}

/** An image of Markdown: `images/<folders>/<name>` of the tree, which the build verified. Returns { problem } or { src }. */
export function imageSource(url, ctx) {
  if (!/^images\/[a-z0-9][a-z0-9/._-]*$/.test(url) || url.includes('..') || url.includes('//')) return { problem: `the image "${url.slice(0, 60)}" must be a path under images/ of the documentation (no .., no address)` };
  const rel = url.slice('images/'.length);
  if (!ctx.images.has(rel)) return { problem: `the image ${url} is not a file of the documentation` };
  return { src: `/docs-images/${rel}` };
}

function attributeProblems(element, spec) {
  const problems = [];
  const seen = new Set();
  for (const attribute of element.attributes ?? []) {
    if (attribute.type !== 'mdxJsxAttribute') {
      problems.push('an attribute spread {…props} is not allowed');
      continue;
    }
    const { name, value } = attribute;
    if (seen.has(name)) problems.push(`the attribute ${name} is given twice`);
    seen.add(name);
    const rule = Object.hasOwn(spec.attributes, name) ? spec.attributes[name] : null;
    if (!rule) {
      problems.push(`<${element.name}> takes no attribute "${name}" (it takes ${Object.keys(spec.attributes).join(', ') || 'none'})`);
      continue;
    }
    if (typeof value !== 'string') {
      problems.push(`the attribute ${name} must be a string in quotes, not ${value === null ? 'a bare attribute' : 'an expression'}`);
      continue;
    }
    const problem = ruleProblem(name, rule, value);
    if (problem) problems.push(problem);
  }
  for (const [name, rule] of Object.entries(spec.attributes)) if (rule.required && !seen.has(name)) problems.push(`<${element.name}> needs ${name}="…"`);
  return problems;
}

/** Thrown to end a run that is already known to have failed; its problems are in the list. */
class Stop extends Error {}
/** Thrown by the last plugin once it has the tree: nothing after it (the conversion to code) runs. */
class Done extends Error {}

/**
 * Lines that open more than `LIMITS.nesting` quotes or list items at once (`> > > …`, `- - - …`), as "line: message". Looked for in
 * the text before it is parsed, because the parser itself runs out of stack on a few thousand of them. One pass, each step moves on.
 */
export function nestingProblems(body, firstLine, file) {
  const problems = [];
  const lines = body.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    let depth = 0;
    let at = 0;
    while (at < line.length && depth <= LIMITS.nesting) {
      while (line[at] === ' ' || line[at] === '\t') at += 1;
      const rest = line.slice(at, at + 12);
      const marker = rest[0] === '>' ? 1 : /^[-*+](\s|$)/.test(rest) ? 1 : /^\d{1,9}[.)](\s|$)/.exec(rest)?.[0].length ?? 0;
      if (!marker) break;
      depth += 1;
      at += marker;
    }
    if (depth > LIMITS.nesting) problems.push(`${file}:${firstLine + index}: Markdown is nested deeper than ${LIMITS.nesting} levels`);
  }
  return problems;
}

/** A heading ends in `[#id]`: found by looking at the end of its text, never by a pattern that can backtrack. */
export function endsWithCustomId(text) {
  const end = text.trimEnd();
  if (!end.endsWith(']')) return false;
  const open = end.lastIndexOf('[#');
  if (open < 0 || end.length - open < 4) return false;
  return !end.slice(open + 1, -1).includes(']');
}

/**
 * The remark plugin. `options`: { problems: [], file: 'en/x.mdx', ctx, shots: Set of figures used, links: [] } where each
 * problem is "file:line: message". It reports every violation it finds and changes nothing but addresses (images, links).
 */
export function remarkClosed(options) {
  return (tree) => {
    const report = (node, message) => options.problems.push(`${options.file}:${node?.position?.start?.line ?? 1}: ${message}`);
    const text = (node, what, value) => {
      if (typeof value === 'string' && FORBIDDEN_TEXT.test(value)) report(node, `${what} has a control or bidirectional character (checked after the Markdown is decoded)`);
    };
    // the destinations of reference-style links, as the author wrote them (the text of `[a][r]` is held to `[r]: url`)
    const definitions = new Map();
    const collect = (node) => {
      if (node.type === 'definition' && typeof node.identifier === 'string' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
      for (const child of node.children ?? []) collect(child);
    };
    collect(tree);
    // `depth` counts the containers a node is inside (quotes, list items, components), as the text prescan does
    const visit = (node, depth) => {
      if (depth > LIMITS.nesting) {
        report(node, `Markdown is nested deeper than ${LIMITS.nesting} levels`);
        throw new Stop();
      }
      if (!NODE_TYPES.has(node.type)) {
        report(node, NOT_ALLOWED[node.type] ?? `"${node.type}" is not something a page may contain`);
        return;
      }
      if (node.type === 'text' || node.type === 'inlineCode') text(node, 'the text', node.value);
      if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
        const spec = node.name === null ? null : COMPONENTS[node.name];
        if (!Object.hasOwn(COMPONENTS, node.name ?? '')) {
          report(node, node.name === null ? 'a fragment <>…</> is not allowed' : `<${String(node.name).slice(0, 40)}> is not allowed (a page may use ${describe(Object.keys(COMPONENTS))}; HTML elements are never allowed)`);
        } else {
          for (const message of attributeProblems(node, spec)) report(node, message);
          if (!spec.children && node.children.length > 0) report(node, `<${node.name}> takes no content: write it as <${node.name} … />`);
          if (node.name === 'Shot') {
            const figure = node.attributes.find((a) => a.name === 'figure')?.value;
            if (typeof figure === 'string') options.shots.add(figure);
          }
        }
      }
      if (node.type === 'listItem' && node.checked !== null && node.checked !== undefined) report(node, 'a task list [ ] is not allowed in a page');
      if (node.type === 'heading') {
        const heading = (node.children ?? []).map((child) => child.value ?? '').join('');
        if (endsWithCustomId(heading)) report(node, 'a custom heading id [#…] is not allowed');
      }
      if (node.type === 'link' || node.type === 'linkReference') {
        const written = node.type === 'link' ? node.url : definitions.get(node.identifier);
        const problem = linkTextProblem(linkText(node), written ?? '');
        if (problem) report(node, problem);
      }
      if (node.type === 'link' || node.type === 'definition') {
        const found = resolveLink(node.url, options.ctx);
        if (found.problem) report(node, found.problem);
        else {
          node.url = found.href;
          if (found.docs) options.links.push({ line: node.position?.start?.line ?? 1, ...found.docs });
        }
        text(node, 'a link title', node.title);
      }
      if (node.type === 'image') {
        const found = imageSource(node.url, options.ctx);
        if (found.problem) report(node, found.problem);
        else node.url = found.src;
        if (typeof node.alt !== 'string' || !node.alt.trim() || node.alt.length > 300) report(node, 'an image needs alt text of at most 300 characters');
        text(node, 'the alt text', node.alt);
        text(node, 'an image title', node.title);
      }
      if (node.type === 'code') {
        text(node, 'the code', node.value);
        if (node.lang) {
          if (!LANGUAGE.test(node.lang)) report(node, 'the code block names a language that is not a language');
          else if (!PLAIN_LANGUAGES.includes(node.lang) && !Object.hasOwn(bundledLanguages, node.lang)) report(node, `the code block names the language "${node.lang}", which the highlighter does not have (use text for none)`);
        }
        if (node.meta && !CODE_TITLE.test(node.meta)) report(node, 'a code block may carry a title="…" and nothing else after its language');
        text(node, 'the code block title', node.meta);
      }
      const inner = depth + (CONTAINERS.has(node.type) ? 1 : 0);
      for (const child of node.children ?? []) visit(child, inner);
    };
    visit(tree, 0);
    // what the page has said wrong is all that is reported: the later plugins (the highlighter, a language it lacks) do not run on it
    if (options.problems.length > 0) throw new Stop();
  };
}

/**
 * `slug` function of the headings: lower case words, letters, digits and hyphens, always with the prefix. A repeat gets `-1`,
 * `-2`…: the counter goes on until the id is one that was not issued, and every id issued is recorded, so `# a`, `# a`, `# a-1`
 * give `doc-a`, `doc-a-1`, `doc-a-1-1` and never the same id twice (the second is not taken twice, and a heading that spells `a-1`
 * itself finds `doc-a-1` taken).
 */
export function slugger() {
  const seen = new WeakMap();
  return (root, _heading, text) => {
    const state = seen.get(root) ?? { issued: new Set(), next: new Map() };
    seen.set(root, state);
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').slice(0, 80) || 'section';
    let count = state.next.get(base) ?? 0;
    let id = count === 0 ? base : `${base}-${count}`;
    while (state.issued.has(id)) {
      count += 1;
      id = `${base}-${count}`;
    }
    state.next.set(base, count + 1);
    state.issued.add(id);
    return `${HEADING_PREFIX}${id}`;
  };
}

/** A property name of the highlighter's or Markdown's hast, as the tree spells it (`className`, `tabIndex`). */
function cleanProperties(properties) {
  const out = {};
  for (const [name, value] of Object.entries(properties ?? {})) {
    if (name === 'class' || name === 'className') out.className = typeof value === 'string' ? value.split(' ').filter(Boolean) : value;
    else if (name === 'tabindex' || name === 'tabIndex') out.tabIndex = value === '0' ? 0 : value;
    else out[name] = value;
  }
  return out;
}

/**
 * A fresh copy of the hast with the allowed keys only: a nested root is flattened (the highlighter wraps its block in one), an
 * MDX element becomes an element of the same name with its string attributes as properties, `data` and `position` are dropped,
 * and any other node type is reported.
 */
export function cleanTree(root, report) {
  const children = [];
  const copy = (node, into) => {
    if (node.type === 'text') into.push({ type: 'text', value: node.value });
    else if (node.type === 'root') for (const child of node.children) copy(child, into);
    else if (node.type === 'element') {
      const out = { type: 'element', tagName: node.tagName, properties: cleanProperties(node.properties), children: [] };
      for (const child of node.children ?? []) copy(child, out.children);
      into.push(out);
    } else if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      const properties = {};
      for (const attribute of node.attributes ?? []) if (attribute.type === 'mdxJsxAttribute' && typeof attribute.value === 'string') properties[attribute.name] = attribute.value;
      const out = { type: 'element', tagName: node.name, properties, children: [] };
      for (const child of node.children ?? []) copy(child, out.children);
      into.push(out);
    } else report(`a "${node.type}" node in the page`);
  };
  for (const child of root.children) copy(child, children);
  return { type: 'root', children };
}

/**
 * Compiles one page. `page`: { rel, body, bodyStartLine }; `ctx`: { lang, pageUrl, pageUrls, sitePaths, images, hosts }. Returns
 * { tree, toc, structuredData, shots, links } or throws an Error whose message lists every problem of the page. `tree` is the
 * hast tree, checked (`hast-check.mjs`); `toc` the table of contents; `links` the anchors the page links to, to be checked
 * against the headings of the pages they name (`compile-tree.mjs`).
 */
export async function compileDocsPage(page, ctx) {
  const problems = [];
  const options = { problems, file: page.rel, ctx, shots: new Set(), links: [] };
  const captured = { tree: null, data: null };
  problems.push(...nestingProblems(page.body, page.bodyStartLine, page.rel));
  if (problems.length > 0) throw new Error(problems.join('\n'));
  // The body is compiled under blank lines for the front matter, so that a position is the line in the file.
  const source = `${'\n'.repeat(page.bodyStartLine - 1)}${page.body}`;
  const finish = () => (root, file) => {
    // the authored page's own problems come first; the tree is made, and checked, when the page itself passed
    if (problems.length === 0) {
      captured.tree = cleanTree(root, (message) => problems.push(`${page.rel}: ${message}`));
      captured.data = file.data;
    }
    throw new Done();
  };
  try {
    await compile({ path: page.rel, value: source }, {
      outputFormat: 'function-body',
      development: false,
      remarkPlugins: [remarkGfm, [remarkClosed, options], [remarkHeading, { slug: slugger(), customId: false }], remarkStructure],
      // the highlighter's colours only: no file icon (raw SVG text), no tabs, no notation comments (they add markup)
      rehypePlugins: [[rehypeCode, { themes: { light: 'github-light', dark: 'github-dark' }, transformers: [], icon: false, tab: false }], finish],
    });
  } catch (error) {
    if (!(error instanceof Done) && !(error instanceof Stop)) {
      const place = error?.line ? `${page.rel}:${error.line}:${error.column}` : page.rel;
      problems.push(`${place}: ${String(error?.reason ?? error?.message ?? error).split('\n')[0].slice(0, 300)}`);
    }
  }
  if (problems.length === 0 && captured.tree === null) problems.push(`${page.rel}: the page produced no tree`);
  if (problems.length === 0) for (const message of treeProblems(captured.tree, { hosts: ctx.hosts, sitePaths: ctx.sitePaths, docsPaths: ctx.pageUrls })) problems.push(`${page.rel}: ${message}`);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return { tree: captured.tree, toc: captured.data.toc ?? [], structuredData: captured.data.structuredData, shots: options.shots, links: options.links };
}

export { LIMITS, SEGMENT, textOf };
