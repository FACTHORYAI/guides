/**
 * The closed MDX pipeline: how a page of the documentation is compiled. The pinned guides commit is untrusted content, so
 * a page may hold Markdown and the few components of `scripts/docs/allowlist.json` with string-literal attributes, and
 * nothing else. Anything else fails the build, naming the file and line:
 *
 *   - ESM (`import`, `export`), expressions (`{…}`, in text, flow or an attribute's value), attribute spreads;
 *   - raw HTML, JSX fragments, any element that is not an allowed component (an intrinsic `<div>` is one), an attribute
 *     the component does not take, or one whose value is not a string that fits its rule;
 *   - a link that leaves the allowed places (the docs' own pages, this site's pages, https to the hosts of the allowlist);
 *     `mailto:`, `javascript:`, `data:`, `http:`, `//host` and everything else;
 *   - an image that is not `images/<path>` of the tree (verified by its bytes, `tree.mjs`), or a reference-style image;
 *   - a custom heading id (`## Title [#id]`), and any node type this list does not know.
 *
 * A second check runs on the compiled code itself (`recmaClosed`): a fixed set of node types, of identifiers and of calls.
 * The compiled function may then be run, as it can only build the allowed components with literal props.
 */
import { compile } from '@mdx-js/mdx';
import { remarkHeading, remarkStructure, rehypeCode, remarkGfm } from 'fumadocs-core/mdx-plugins';

import { ALLOWLIST, FORBIDDEN_TEXT, LIMITS, SEGMENT } from './limits.mjs';

const COMPONENTS = ALLOWLIST.components;
const NODE_TYPES = new Set([
  'root', 'paragraph', 'heading', 'thematicBreak', 'blockquote', 'list', 'listItem', 'table', 'tableRow', 'tableCell',
  'text', 'emphasis', 'strong', 'delete', 'inlineCode', 'code', 'break', 'link', 'image', 'definition', 'linkReference',
  'footnoteReference', 'footnoteDefinition', 'mdxJsxFlowElement', 'mdxJsxTextElement',
]);
const CUSTOM_HEADING_ID = /\s*\[#[^\]]+\]\s*$/;
const FRAGMENT = /^#[\p{L}\p{N}_-]{1,100}$/u;
const SITE_PATH = /^\/[A-Za-z0-9_\-/]*$/;
const NAMED = { '/documentation/': 'en', '/de/documentation/': 'de' };

const describe = (names) => names.map((name) => `<${name}>`).join(', ');

/**
 * Whether a link may stand, and where it leads. `ctx`: { lang, pageUrl, pageUrls: Set of the docs' own addresses,
 * sitePaths: Set of this site's served paths (English, with the closing slash; null where the site is not at hand: a link is then checked for its shape, and the site's own build checks it exists), hosts: the https hosts a page may link to }. Returns an error message or null.
 */
export function linkProblem(url, ctx) {
  if (typeof url !== 'string' || url === '') return 'a link has no address';
  if (url.length > 500 || /[\s\\\u0000-\u001f\u007f]/u.test(url)) return `the address "${url.slice(0, 60)}" has a space, a backslash or a control character`;
  if (url.startsWith('#')) return FRAGMENT.test(url) ? null : `the anchor "${url.slice(0, 60)}" is not a heading's id`;
  if (url.startsWith('//')) return `"${url}" is a protocol-relative address`;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)) {
    if (!url.startsWith('https://')) return `"${url.slice(0, 60)}" is not an https address (mailto:, javascript:, data:, http: and the rest are refused)`;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return `"${url.slice(0, 60)}" is not an address`;
    }
    if (parsed.username || parsed.password || parsed.port) return `"${url.slice(0, 60)}" has a login or a port`;
    if (!ctx.hosts.includes(parsed.hostname)) return `the host ${parsed.hostname} is not one the documentation may link to (${ctx.hosts.join(', ') || 'none'}; a host is added in the site's repository: scripts/docs/allowlist.json)`;
    if (parsed.hash && !FRAGMENT.test(parsed.hash)) return `the anchor "${parsed.hash.slice(0, 60)}" is not a heading's id`;
    return null;
  }
  const hashAt = url.indexOf('#');
  const fragment = hashAt >= 0 ? url.slice(hashAt) : '';
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  if (fragment && !FRAGMENT.test(fragment)) return `the anchor "${fragment.slice(0, 60)}" is not a heading's id`;
  if (beforeHash.includes('?')) return `"${url.slice(0, 60)}" has a query; only links to the allowed hosts may`;
  const german = ctx.lang === 'de';
  if (beforeHash.startsWith('/')) {
    if (!SITE_PATH.test(beforeHash)) return `"${beforeHash.slice(0, 60)}" is not an address of this site`;
    const inDe = beforeHash === '/de' || beforeHash.startsWith('/de/');
    if (german && !inDe) return `a German page links ${beforeHash}, which leaves /de/`;
    if (!german && inDe) return `an English page links ${beforeHash}`;
    const isDocs = Object.keys(NAMED).some((prefix) => beforeHash.startsWith(prefix) || beforeHash + '/' === prefix);
    if (isDocs) return ctx.pageUrls.has(beforeHash) ? null : `${beforeHash} is no page of the documentation (an address ends in a slash)`;
    const bare = beforeHash.replace(/^\/de(?=\/|$)/, '') || '/';
    if (!bare.endsWith('/')) return `${beforeHash} lacks the closing slash`;
    if (ctx.sitePaths === null || ctx.sitePaths.has(bare) || ALLOWLIST.sitePrefixes.some((prefix) => bare.startsWith(prefix))) return null;
    return `${beforeHash} is no page of this site (the site's pages, and the prefixes ${ALLOWLIST.sitePrefixes.join(', ')}, are allowed)`;
  }
  // a relative link: it must resolve, from this page's own address, to another page of the documentation
  if (beforeHash === '') return null;
  const resolved = new URL(beforeHash, `https://docs.invalid${ctx.pageUrl}`);
  return ctx.pageUrls.has(resolved.pathname) ? null : `${beforeHash} leads to ${resolved.pathname}, which is no page of the documentation`;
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
    if (FORBIDDEN_TEXT.test(value)) problems.push(`the attribute ${name} has a control character`);
    if (rule.enum && !rule.enum.includes(value)) problems.push(`${name} is one of ${rule.enum.join(', ')}`);
    if (rule.max && value.length > rule.max) problems.push(`${name} is over ${rule.max} characters`);
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) problems.push(`${name} "${value.slice(0, 40)}" is not of the form ${rule.pattern}`);
    if (rule.required && value.trim() === '') problems.push(`${name} is empty`);
  }
  for (const [name, rule] of Object.entries(spec.attributes)) if (rule.required && !seen.has(name)) problems.push(`<${element.name}> needs ${name}="…"`);
  return problems;
}

/**
 * The remark plugin. `options`: { problems: [], file: 'en/x.mdx', ctx, shots: Set of figures used } where each problem
 * is "file:line: message". It reports every violation it finds and changes nothing but image addresses.
 */
export function remarkClosed(options) {
  return (tree) => {
    const report = (node, message) => options.problems.push(`${options.file}:${node?.position?.start?.line ?? 1}: ${message}`);
    const visit = (node) => {
      if (!NODE_TYPES.has(node.type)) {
        const what = {
          mdxjsEsm: 'import and export are not allowed in a page',
          mdxFlowExpression: 'an expression {…} is not allowed in a page',
          mdxTextExpression: 'an expression {…} is not allowed in a page',
          html: 'raw HTML is not allowed in a page',
          imageReference: 'a reference-style image is not allowed; write ![alt](images/…) inline',
          yaml: 'front matter belongs at the top of the page only',
          toml: 'front matter belongs at the top of the page only',
        }[node.type];
        report(node, what ?? `"${node.type}" is not something a page may contain`);
        return;
      }
      if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
        const spec = node.name === null ? null : COMPONENTS[node.name];
        if (!Object.hasOwn(COMPONENTS, node.name ?? '')) {
          report(node, node.name === null ? 'a fragment <>…</> is not allowed' : `<${node.name}> is not allowed (a page may use ${describe(Object.keys(COMPONENTS))}; HTML elements are never allowed)`);
        } else {
          for (const message of attributeProblems(node, spec)) report(node, message);
          if (!spec.children && node.children.length > 0) report(node, `<${node.name}> takes no content: write it as <${node.name} … />`);
          if (node.name === 'Shot') {
            const figure = node.attributes.find((a) => a.name === 'figure')?.value;
            if (typeof figure === 'string') options.shots.add(figure);
          }
        }
      }
      if (node.type === 'heading') {
        const text = (node.children ?? []).map((child) => child.value ?? '').join('');
        if (CUSTOM_HEADING_ID.test(text)) report(node, 'a custom heading id [#…] is not allowed');
      }
      if (node.type === 'link' || node.type === 'definition') {
        const problem = linkProblem(node.url, options.ctx);
        if (problem) report(node, problem);
      }
      if (node.type === 'image') {
        const found = imageSource(node.url, options.ctx);
        if (found.problem) report(node, found.problem);
        else node.url = found.src;
        if (typeof node.alt !== 'string' || !node.alt.trim() || node.alt.length > 300) report(node, 'an image needs alt text of at most 300 characters');
      }
      if (node.type === 'code') {
        if (node.lang && !/^[A-Za-z0-9+#._-]{1,30}$/.test(node.lang)) report(node, 'the code block names a language that is not a language');
        if (node.meta && node.meta.length > 200) report(node, 'the code block has a long meta string');
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}

const ALLOWED_ESTREE = new Set([
  'Program', 'ExpressionStatement', 'Literal', 'ArrayExpression', 'ObjectExpression', 'Property', 'Identifier', 'CallExpression',
  'MemberExpression', 'FunctionDeclaration', 'BlockStatement', 'ReturnStatement', 'VariableDeclaration', 'VariableDeclarator',
  'ObjectPattern', 'AssignmentPattern', 'SpreadElement', 'IfStatement', 'ConditionalExpression', 'LogicalExpression',
  'BinaryExpression', 'UnaryExpression', 'ThrowStatement', 'NewExpression',
]);
/** The names the compiled code may refer to: the runtime's, MDX's own, and the allowed components. */
export const BOUND = ['arguments', '_Fragment', '_jsx', '_jsxs', '_components', '_createMdxContent', '_missingMdxReference', 'MDXContent', 'MDXLayout', 'props', 'Error', 'id', 'component', ...Object.keys(COMPONENTS)];
const CALLEES = new Set(['_jsx', '_jsxs', '_createMdxContent', '_missingMdxReference']);
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'dangerouslySetInnerHTML', 'ref', 'key']);

/** Problems in compiled code (an estree): any node, name, call or property outside the fixed sets. */
export function compiledProblems(program) {
  const problems = [];
  const bound = new Set(BOUND);
  const keyName = (node) => (node.type === 'Identifier' ? node.name : String(node.value));
  const walk = (node, parent, field) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parent, field);
      return;
    }
    if (typeof node.type !== 'string') return;
    if (!ALLOWED_ESTREE.has(node.type)) {
      problems.push(`the compiled page contains a ${node.type}`);
      return;
    }
    if (node.type === 'Literal' && (node.regex || node.bigint)) problems.push('the compiled page contains a regular expression or a bigint');
    if (node.type === 'Identifier') {
      const isKey = parent && ((parent.type === 'Property' && field === 'key' && !parent.computed) || (parent.type === 'MemberExpression' && field === 'property' && !parent.computed));
      if (isKey) {
        if (BAD_KEYS.has(node.name) || /^on[A-Z]/.test(node.name)) problems.push(`the compiled page uses the property ${node.name}`);
      } else if (!bound.has(node.name)) problems.push(`the compiled page refers to ${node.name}`);
    }
    if (node.type === 'Property' && node.computed) problems.push('the compiled page has a computed property');
    if (node.type === 'Property' && !node.computed && node.key && BAD_KEYS.has(keyName(node.key))) problems.push(`the compiled page uses the property ${keyName(node.key)}`);
    if (node.type === 'MemberExpression' && node.computed && !(node.object.type === 'Identifier' && node.object.name === 'arguments' && node.property.type === 'Literal' && node.property.value === 0)) problems.push('the compiled page has a computed member');
    if (node.type === 'CallExpression' && !(node.callee.type === 'Identifier' && CALLEES.has(node.callee.name))) problems.push('the compiled page calls something other than the JSX runtime');
    if (node.type === 'NewExpression' && !(node.callee.type === 'Identifier' && node.callee.name === 'Error')) problems.push('the compiled page makes something other than an Error');
    for (const [name, value] of Object.entries(node)) if (name !== 'loc' && name !== 'range' && name !== 'position' && name !== 'data') walk(value, node, name);
  };
  walk(program, null, null);
  return [...new Set(problems)];
}

function recmaClosed(options) {
  return (tree) => {
    // the authored page's own problems come first; the compiled code is checked when the page itself passed
    if (options.problems.length > 0) return;
    for (const message of compiledProblems(tree)) options.problems.push(`${options.file}: ${message}`);
  };
}

/** `slug` function of the headings (the id GitHub would give: lower case, letters, digits and hyphens, `-1` for a repeat). */
export function slugger() {
  const seen = new WeakMap();
  return (root, _heading, text) => {
    const used = seen.get(root) ?? new Map();
    seen.set(root, used);
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') || 'section';
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
}

/**
 * Compiles one page. `page`: { rel, body, bodyStartLine }; `ctx`: { lang, pageUrl, pageUrls, sitePaths, images }. Returns
 * { code, toc, structuredData, shots } or throws an Error whose message lists every problem of the page.
 */
export async function compileDocsPage(page, ctx) {
  const problems = [];
  const options = { problems, file: page.rel, ctx, shots: new Set() };
  // The body is compiled under blank lines for the front matter, so that a position is the line in the file.
  const source = `${'\n'.repeat(page.bodyStartLine - 1)}${page.body}`;
  let compiled;
  try {
    compiled = await compile({ path: page.rel, value: source }, {
      outputFormat: 'function-body',
      development: false,
      remarkPlugins: [remarkGfm, [remarkClosed, options], [remarkHeading, { slug: slugger() }], remarkStructure],
      rehypePlugins: [[rehypeCode, { themes: { light: 'github-light', dark: 'github-dark' } }]],
      recmaPlugins: [[recmaClosed, options]],
    });
  } catch (error) {
    const place = error?.line ? `${page.rel}:${error.line}:${error.column}` : page.rel;
    problems.push(`${place}: ${String(error?.reason ?? error?.message ?? error).split('\n')[0]}`);
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return { code: String(compiled), toc: compiled.data.toc ?? [], structuredData: compiled.data.structuredData, shots: options.shots };
}

export { LIMITS, SEGMENT };
