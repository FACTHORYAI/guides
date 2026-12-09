/**
 * The checked tree: how a documentation page is kept and read. The page is compiled at build time into a hast tree (Markdown's
 * own elements plus the few components of `allowlist.json`, nothing else), written as JSON, and RENDERED from that tree by
 * `src/lib/docs/render.tsx` with a fixed map of components. Nothing is compiled to code and nothing is evaluated: a page is data.
 *
 * This file is the positive list the tree is held to, twice: when the build writes it, and again when the page reads it, so a
 * `docs-bodies.json` that was changed after the build (or by anything between) is refused too. Only what is named here may
 * be in a tree:
 *
 *   - node types `root`, `element` and `text`, with exactly their own keys (no `data`, no `position`, no `children` on a text);
 *   - the element names of `ELEMENTS` (Markdown's) and the components of the allowlist, looked up as OWN keys;
 *   - the properties each element may carry, with the shape each value may have. There is no `dangerouslySetInnerHTML`, no
 *     `on…` handler, no `srcset`, no `icon`, no `ref` or `key`, and no `style` but the highlighter's colour variables;
 *   - addresses: a heading anchor of the page (`#doc-…`), a path of this site, or https to a host of the allowlist; images only
 *     from `/docs-images/`;
 *   - text without control or bidirectional characters, a fixed number of nodes, a fixed depth.
 *
 * PURE: no file and no process, so the Worker's bundle may carry it (it is imported by `src/lib/docs`). The pipeline that makes the
 * tree is `mdx-closed.mjs`.
 */
import allowlist from './allowlist.json' with { type: 'json' };
import { FORBIDDEN_TEXT, FORBIDDEN_NAME, HEADING_PREFIX, HEADING_ANCHOR } from './text-rules.mjs';

const COMPONENTS = allowlist.components;
export const MAX_NODES = 60_000;
export const MAX_DEPTH = 256;
export const MAX_TEXT = 20_000;

/** The class tokens the highlighter and the Markdown renderer write. A class is never an author's. */
export const CLASS_TOKENS = new Set([
  'shiki', 'shiki-themes', 'github-light', 'github-dark', 'line', 'highlighted', 'has-highlighted', 'diff', 'has-diff', 'add', 'remove',
  'focused', 'has-focused', 'highlighted-word', 'word-highlighted',
]);

const HEADING = ['id'];
/** Markdown's elements and the property names each may carry. */
export const ELEMENTS = {
  h1: HEADING, h2: HEADING, h3: HEADING, h4: HEADING, h5: HEADING, h6: HEADING,
  p: [], blockquote: [], ul: [], ol: ['start'], li: [], strong: [], em: [], del: [], br: [], hr: [],
  a: ['href', 'title'], img: ['src', 'alt', 'title'],
  pre: ['className', 'style', 'tabIndex', 'title'], code: [], span: ['className', 'style'],
  table: [], thead: [], tbody: [], tr: [], th: ['align'], td: ['align'],
};

const SITE_PATH = /^\/[A-Za-z0-9_\-/]*$/;
const FRAGMENT = /^#[\p{L}\p{N}_-]{1,100}$/u;
const IMAGE_SRC = /^\/docs-images\/[a-z0-9][a-z0-9/._-]*$/;
const DOCS_PATH = /^(\/de)?\/documentation\//;
const STYLE_NAME = /^--shiki-(light|dark)(-bg|-font-style|-font-weight|-text-decoration)?$/;
const STYLE_VALUE = /^(#[0-9a-fA-F]{3,8}|italic|normal|bold|bolder|lighter|[1-9]00|underline|line-through|none|inherit)$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Why a path of this site may not stand in a page, or null: THE ONE RULE for a link to the site's own pages, used when a page is
 * compiled (`mdx-closed.mjs`) and again when its tree is read (`src/lib/docs/bodies.ts`). The path has no query and no anchor, ends in
 * a slash, and names a page of the site (`sitePaths`: the site's served paths, English, with the closing slash) or lies under one
 * of the prefixes of the allowlist (the model pages). It never names the site's endpoints, whatever the lists say (`sitePathsRefused`:
 * `/api/`, `/media/`, `/_next/`, `/cdn-cgi/`, in either language). `sitePaths` null is "not known here": the shape and the refused
 * prefixes only (the guides repository's copy cannot know the site's routes; the site's build and the read check do).
 */
export function sitePathProblem(path, sitePaths = null) {
  if (typeof path !== 'string' || !SITE_PATH.test(path)) return `"${String(path).slice(0, 60)}" is not a path of this site`;
  const bare = path.replace(/^\/de(?=\/|$)/, '') || '/';
  const refused = allowlist.sitePathsRefused.find((prefix) => `${bare}/`.startsWith(prefix));
  if (refused) return `${path.slice(0, 60)} is under ${refused}, which is no page of the site (a page never links to its endpoints)`;
  if (!path.endsWith('/')) return `${path.slice(0, 60)} lacks the closing slash`;
  if (sitePaths === null || sitePaths.has(bare) || allowlist.sitePrefixes.some((prefix) => bare.startsWith(prefix))) return null;
  return `${path.slice(0, 60)} is no page of this site (the site's pages, and the prefixes ${allowlist.sitePrefixes.join(', ')}, are allowed)`;
}

/**
 * Why an address may not stand in a page, or null. `hosts`: the https hosts a page may link to. `places`: { sitePaths, docsPaths }, each
 * a Set or null (null: only the shape is checked): the site's pages, and the addresses of the documentation's own pages.
 */
export function hrefProblem(href, hosts, { sitePaths = null, docsPaths = null } = {}) {
  if (typeof href !== 'string' || href === '') return 'an address that is empty';
  if (href.length > 500 || /[\s\\]/u.test(href) || FORBIDDEN_NAME.test(href)) return `the address "${href.slice(0, 60)}" is too long or has a space, a backslash or a control or hidden character`;
  if (href.startsWith('#')) return HEADING_ANCHOR.test(href) ? null : `the anchor "${href.slice(0, 60)}" is not the id of a heading of the page`;
  if (href.startsWith('//')) return `"${href.slice(0, 60)}" is a protocol-relative address`;
  if (href.startsWith('/')) {
    const at = href.indexOf('#');
    const path = at >= 0 ? href.slice(0, at) : href;
    const fragment = at >= 0 ? href.slice(at) : '';
    if (DOCS_PATH.test(path)) {
      if (!SITE_PATH.test(path) || !path.endsWith('/')) return `"${path.slice(0, 60)}" is not an address of a documentation page`;
      if (docsPaths !== null && !docsPaths.has(path)) return `${path.slice(0, 60)} is no page of the documentation`;
    } else {
      const problem = sitePathProblem(path, sitePaths);
      if (problem) return problem;
    }
    if (fragment && !(DOCS_PATH.test(path) ? HEADING_ANCHOR : FRAGMENT).test(fragment)) return `the anchor "${fragment.slice(0, 60)}" is not an anchor the address may carry`;
    return null;
  }
  if (!href.startsWith('https://')) return `"${href.slice(0, 60)}" is not an https address, a path of this site or an anchor`;
  let url;
  try {
    url = new URL(href);
  } catch {
    return `"${href.slice(0, 60)}" is not an address`;
  }
  if (url.username || url.password || url.port) return `"${href.slice(0, 60)}" has a login or a port`;
  if (!hosts.includes(url.hostname)) return `the host ${url.hostname} is not one the documentation may link to`;
  if (url.hash && !FRAGMENT.test(url.hash)) return `the anchor "${url.hash.slice(0, 60)}" is not an anchor the address may carry`;
  return null;
}

/** A string value against a rule of the allowlist ({ enum, max, pattern, required }): the problem, or null. Used for component attributes. */
export function ruleProblem(name, rule, value) {
  if (typeof value !== 'string') return `${name} must be a string`;
  if (FORBIDDEN_TEXT.test(value)) return `${name} has a control character`;
  if (rule.enum && !rule.enum.includes(value)) return `${name} is one of ${rule.enum.join(', ')}`;
  if (rule.max && value.length > rule.max) return `${name} is over ${rule.max} characters`;
  if (rule.pattern && !new RegExp(rule.pattern).test(value)) return `${name} "${value.slice(0, 40)}" is not of the form ${rule.pattern}`;
  if (rule.required && value.trim() === '') return `${name} is empty`;
  return null;
}

function styleProblem(value) {
  if (typeof value !== 'string' || value.length > 400) return 'a style that is not a short string';
  for (const declaration of value.split(';')) {
    if (declaration === '') continue;
    const colon = declaration.indexOf(':');
    if (colon < 0) return 'a style that is not name:value';
    const name = declaration.slice(0, colon).trim();
    if (!STYLE_NAME.test(name) || !STYLE_VALUE.test(declaration.slice(colon + 1).trim())) return `the style "${declaration.slice(0, 40)}", which is not one of the highlighter's colour variables`;
  }
  return null;
}

function classProblem(value) {
  const tokens = Array.isArray(value) ? value : typeof value === 'string' ? value.split(' ') : null;
  if (tokens === null || tokens.length > 8) return 'a class that is not a short list';
  for (const token of tokens) if (typeof token !== 'string' || !CLASS_TOKENS.has(token)) return `the class "${String(token).slice(0, 40)}", which is not one the renderer writes`;
  return null;
}

/** The problem with a property of a Markdown element, or null. */
function propertyProblem(tag, name, value, hosts, places) {
  switch (name) {
    case 'id':
      return typeof value === 'string' && value.startsWith(HEADING_PREFIX) && HEADING_ANCHOR.test(`#${value}`) ? null : `the id "${String(value).slice(0, 60)}" is not a generated heading id (${HEADING_PREFIX}…)`;
    case 'start':
      return Number.isInteger(value) && value >= 0 && value <= 999_999 ? null : 'a list start that is not a whole number';
    case 'href':
      return hrefProblem(value, hosts, places);
    case 'src':
      return typeof value === 'string' && value.length <= 300 && IMAGE_SRC.test(value) && !value.includes('..') && !value.includes('//') ? null : `the image source "${String(value).slice(0, 60)}" is not a file under /docs-images/`;
    case 'alt':
    case 'title': {
      const max = name === 'alt' ? 300 : 200;
      if (typeof value !== 'string' || value.length > max) return `${name} is not a string of at most ${max} characters`;
      return FORBIDDEN_TEXT.test(value) ? `${name} has a control or bidirectional character` : null;
    }
    case 'className':
      return classProblem(value);
    case 'style':
      return styleProblem(value);
    case 'tabIndex':
      return value === 0 || value === '0' ? null : 'a tab index that is not 0';
    case 'align':
      return ['left', 'right', 'center'].includes(value) ? null : 'an alignment that is not left, right or center';
    default:
      return `the property ${name} is not allowed on <${tag}>`;
  }
}

/**
 * Every problem of a tree (`{ type: 'root', children }`), as strings, or [] when it passes. `options.sitePaths` and `docsPaths`: the
 * site's pages and the documentation's own (Sets; null where they are not known). `options.hosts`: the https hosts a
 * page may link to. It never throws on what a hostile file holds.
 */
export function treeProblems(tree, /** @type {{ hosts?: string[], sitePaths?: Set<string> | null, docsPaths?: Set<string> | null }} */ { hosts = /** @type {string[]} */ ([]), sitePaths = null, docsPaths = null } = {}) {
  const places = { sitePaths, docsPaths };
  const problems = [];
  let nodes = 0;
  let text = 0;
  const add = (path, message) => {
    if (problems.length < 50) problems.push(`${path || 'the page'}: ${message}`);
  };
  if (!isObject(tree) || tree.type !== 'root' || Object.keys(tree).some((key) => key !== 'type' && key !== 'children') || !Array.isArray(tree.children)) {
    return ['the page is not a tree of { type: "root", children }'];
  }
  const visit = (node, path, depth) => {
    nodes += 1;
    if (nodes > MAX_NODES) {
      if (nodes === MAX_NODES + 1) add(path, `the tree has more than ${MAX_NODES} nodes`);
      return;
    }
    if (depth > MAX_DEPTH) {
      if (depth === MAX_DEPTH + 1) add(path, `the tree is nested deeper than ${MAX_DEPTH}`);
      return;
    }
    if (!isObject(node)) return add(path, 'a node that is not an object');
    if (node.type === 'text') {
      if (Object.keys(node).some((key) => key !== 'type' && key !== 'value') || typeof node.value !== 'string') return add(path, 'a text node with something else than its value');
      text += node.value.length;
      if (FORBIDDEN_TEXT.test(node.value)) add(path, 'text with a control or bidirectional character');
      return;
    }
    if (node.type !== 'element') return add(path, `a node of type "${String(node.type).slice(0, 30)}" (only element and text are allowed)`);
    if (Object.keys(node).some((key) => key !== 'type' && key !== 'tagName' && key !== 'properties' && key !== 'children')) return add(path, 'an element with a key other than tagName, properties and children');
    const tag = node.tagName;
    if (typeof tag !== 'string') return add(path, 'an element without a name');
    const here = `${path}<${tag.slice(0, 30)}>`;
    const markdown = Object.hasOwn(ELEMENTS, tag);
    const component = !markdown && Object.hasOwn(COMPONENTS, tag);
    if (!markdown && !component) return add(here, `<${tag.slice(0, 30)}> is not an element a page may hold`);
    if (!isObject(node.properties)) return add(here, 'an element without its properties');
    for (const [name, value] of Object.entries(node.properties)) {
      if (markdown) {
        if (!Object.hasOwn(Object.fromEntries(ELEMENTS[tag].map((key) => [key, true])), name)) add(here, `the property ${name.slice(0, 30)} is not allowed on <${tag}>`);
        else {
          const problem = propertyProblem(tag, name, value, hosts, places);
          if (problem) add(here, problem);
        }
      } else if (!Object.hasOwn(COMPONENTS[tag].attributes, name)) add(here, `<${tag}> takes no property ${name.slice(0, 30)}`);
      else {
        const problem = ruleProblem(name, COMPONENTS[tag].attributes[name], value);
        if (problem) add(here, problem);
      }
    }
    if (component) {
      for (const [name, rule] of Object.entries(COMPONENTS[tag].attributes)) if (rule.required && !Object.hasOwn(node.properties, name)) add(here, `<${tag}> needs ${name}`);
    }
    if (!Array.isArray(node.children)) return add(here, 'an element without its children');
    if (node.children.length > 0 && ((markdown && ['br', 'hr', 'img'].includes(tag)) || (component && !COMPONENTS[tag].children))) add(here, `<${tag}> has no content`);
    for (const child of node.children) visit(child, `${here} > `, depth + 1);
  };
  for (const child of tree.children) visit(child, '', 1);
  if (text > 4 * 1024 * 1024) add('', 'the page holds more than 4 MiB of text');
  return problems;
}

/** A node's text, all of it (for the table of contents and the search). */
export function textOf(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return String(node.value ?? '');
  return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
}
