/**
 * The site's own reader for the small YAML subset the documentation's data files use (front matter and
 * `docs.config.yaml`): one `key: value` per line, one level of indented entries under a key, and values that are plain
 * or double- or single-quoted scalars, [lists] or { maps }. Anything else is an error, never silently another value.
 *
 * It is written here, and not taken from the guides repository, because the pinned commit is untrusted content: nothing
 * from that tree is imported or run. Every result is made of strings, integers, arrays and objects without a prototype.
 */
import { LIMITS } from './limits.mjs';

const KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class YamlError extends Error {}

function splitTop(text) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let escaped = false;
  let current = '';
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (quote === '"' && escaped) escaped = false;
      else if (quote === '"' && ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
      if (depth < 0) throw new YamlError(`unbalanced ${ch}`);
      current += ch;
    } else if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (quote || depth !== 0) throw new YamlError('unbalanced quote or bracket');
  if (current.trim()) parts.push(current);
  return parts;
}

function key(raw) {
  const text = raw.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!KEY.test(text)) throw new YamlError(`"${text.slice(0, 40)}" is not a key (letters, digits, - and _)`);
  return text;
}

export function parseValue(raw, nesting = 0) {
  const text = raw.trim();
  if (text.length > LIMITS.yamlValue * 4) throw new YamlError('a value is too long');
  if (nesting > LIMITS.yamlNesting) throw new YamlError('values nest too deep');
  if (text.startsWith('[') && text.endsWith(']')) {
    const items = splitTop(text.slice(1, -1));
    if (items.length > LIMITS.listItems) throw new YamlError('a list is too long');
    return items.map((item) => parseValue(item, nesting + 1));
  }
  if (text.startsWith('{') && text.endsWith('}')) {
    const map = Object.create(null);
    const items = splitTop(text.slice(1, -1));
    if (items.length > LIMITS.listItems) throw new YamlError('a map is too long');
    for (const part of items) {
      const at = part.indexOf(':');
      if (at < 0) throw new YamlError(`not a map entry: ${part.slice(0, 40)}`);
      const name = key(part.slice(0, at));
      if (name in map) throw new YamlError(`${name} twice`);
      map[name] = parseValue(part.slice(at + 1), nesting + 1);
    }
    return map;
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new YamlError(`not a quoted string: ${text.slice(0, 40)}`);
    }
    if (typeof value !== 'string') throw new YamlError('not a string');
    return value;
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1);
  if (/^[[{"'&*!|>%@`]/.test(text)) throw new YamlError(`"${text.slice(0, 20)}" is YAML beyond the subset (anchors, tags, block scalars, unbalanced quotes)`);
  if (/^-?\d{1,9}$/.test(text)) return Number(text);
  return text;
}

/** The mapping of a block of lines; `nesting` is how many levels deep the block is. */
export function parseLines(text, nesting = 0) {
  const out = Object.create(null);
  const lines = text.split('\n');
  if (lines.length > LIMITS.yamlLines) throw new YamlError(`more than ${LIMITS.yamlLines} lines`);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\s/.test(line)) throw new YamlError(`line ${index + 1}: unexpected indentation`);
    const at = line.search(/:(\s|$)/);
    if (at < 0) throw new YamlError(`line ${index + 1}: no "key: value"`);
    let name;
    try {
      name = key(line.slice(0, at));
    } catch (error) {
      throw new YamlError(`line ${index + 1}: ${error.message}`);
    }
    if (name in out) throw new YamlError(`line ${index + 1}: ${name} twice`);
    const rest = line.slice(at + 1).trim();
    try {
      if (rest !== '') {
        out[name] = parseValue(rest);
        continue;
      }
    } catch (error) {
      throw new YamlError(`line ${index + 1}: ${error.message}`);
    }
    if (nesting >= 1) throw new YamlError(`line ${index + 1}: ${name} nests deeper than one level`);
    const block = [];
    while (index + 1 < lines.length && (/^  \S/.test(lines[index + 1]) || !lines[index + 1].trim() || lines[index + 1].trim().startsWith('#'))) {
      index += 1;
      block.push(lines[index].replace(/^  /, ''));
    }
    out[name] = parseLines(block.join('\n'), nesting + 1);
  }
  return out;
}

/** Splits a page into its front matter (parsed) and body. */
export function splitFrontMatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new YamlError('has no front matter');
  return { data: parseLines(match[1]), body: text.slice(match[0].length), bodyStartLine: match[0].split('\n').length };
}
