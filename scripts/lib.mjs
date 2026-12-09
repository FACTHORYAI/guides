/**
 * The small YAML subset the documentation's files use (front matter, docs.config.yaml, screenshots.yaml), shared by the
 * check and by facthory.com's build: one `key: value` per line, one level of indented entries under a key, and values
 * that are plain or quoted scalars, [lists] or { maps }. Anything else is an error, never silently another value.
 */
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

/** Splits a page into its front matter (parsed) and body. Throws on a page without front matter. */
export function splitFrontMatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error('has no front matter');
  return { data: parseLines(match[1]), body: text.slice(match[0].length) };
}
