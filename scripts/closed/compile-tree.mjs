/**
 * Compiles every page of a checked tree (`readTree`, tree.mjs) with the closed pipeline (mdx-closed.mjs). Shared by the
 * site's build (`scripts/build-docs.mjs`) and by `scripts/docs/validate.mjs`, which a guides pull request can run, so a page
 * that would fail the site's build is red where it is written.
 *
 * Each page is compiled in a worker thread with a time limit (`LIMITS.compileMs`): a page that takes longer is that page's
 * problem, named, and the thread is ended. The whole tree has a budget too (`LIMITS.compileTotalMs`, 120 s): `compileTree` stops
 * at the FIRST page that times out (a tree of pages made to spin would otherwise cost the limit once for each of them) and when
 * the budget is spent (checked before each page, so it is overrun by at most one page's time), and returns the problems found so far, saying which pages it did not compile.
 */
import { Worker } from 'node:worker_threads';

import { LANGS, LIMITS } from './limits.mjs';
import { docsUrl } from './tree.mjs';

/** The addresses of every page of both languages. */
export function pageUrls(tree) {
  const urls = new Set();
  for (const lang of LANGS) for (const key of tree.pages[lang].keys()) urls.add(docsUrl(key === 'index' ? [] : key.split('/'), lang));
  return urls;
}

/** A page that took longer than its time (a crash of the thread is an ordinary Error). */
export class CompileTimeout extends Error {}

/**
 * A compiler that runs each page in a worker thread. `compile(page, ctx, { timeoutMs })` resolves to the page's result or rejects
 * with an Error naming the page. `close()` ends the thread. One page at a time.
 */
export function pageCompiler({ timeoutMs = LIMITS.compileMs } = {}) {
  let worker = null;
  let next = 0;
  const stop = async () => {
    const old = worker;
    worker = null;
    if (old) await old.terminate();
  };
  return {
    async compile(page, ctx, { timeoutMs: limit = timeoutMs } = {}) {
      worker ??= new Worker(new URL('./compile-worker.mjs', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 1024, stackSizeMb: 4 } });
      const current = worker;
      const id = (next += 1);
      const clone = { ...ctx, images: new Set(ctx.images.keys?.() ?? ctx.images) };
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new CompileTimeout(`${page.rel}: compiling the page took more than ${limit / 1000} s and was stopped (a page that makes the Markdown parser or the highlighter spin is refused)`)), limit);
          const done = (fn) => (value) => {
            clearTimeout(timer);
            current.off('message', onMessage);
            current.off('error', onError);
            fn(value);
          };
          const onMessage = (message) => {
            if (message.id !== id) return;
            if (message.ok) done(resolve)({ ...message.result, shots: new Set(message.result.shots) });
            else done(reject)(new Error(message.message));
          };
          const onError = (error) => done(reject)(new Error(`${page.rel}: the compiler stopped (${String(error?.message ?? error).split('\n')[0].slice(0, 120)})`));
          current.on('message', onMessage);
          current.on('error', onError);
          current.postMessage({ id, page: { rel: page.rel, body: page.body, bodyStartLine: page.bodyStartLine }, ctx: clone });
        });
      } catch (error) {
        // a thread that timed out or died is not reused
        await stop();
        throw error;
      }
    },
    close: stop,
  };
}

/**
 * `context`: { sitePaths: Set, hosts: string[] }. Returns { compiled: [{ lang, key, slug, url, page, result }], problems, urls }.
 * A page that fails contributes its problems and no entry.
 */
export async function compileTree(tree, context, { timeoutMs = LIMITS.compileMs, totalMs = LIMITS.compileTotalMs } = {}) {
  const problems = [];
  const compiled = [];
  const urls = pageUrls(tree);
  const compiler = pageCompiler({ timeoutMs });
  const started = Date.now();
  const every = LANGS.flatMap((lang) => [...tree.pages[lang]].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, page]) => ({ lang, key, page })));
  let left = every.length;
  try {
    for (const { lang, key, page } of every) {
      const remaining = totalMs - (Date.now() - started);
      if (remaining <= 0) {
        problems.push(`the build stopped compiling at ${page.rel}: it has spent the ${totalMs / 1000} s it gives all the pages together; ${left} page${left === 1 ? ' was' : 's were'} not compiled`);
        break;
      }
      left -= 1;
      const slug = key === 'index' ? [] : key.split('/');
      const url = docsUrl(slug, lang);
      let result;
      try {
        result = await compiler.compile(page, { ...context, images: tree.images, pageUrls: urls, lang, pageUrl: url }, { timeoutMs });
      } catch (error) {
        problems.push(error.message);
        if (error instanceof CompileTimeout) {
          problems.push(`the build stopped compiling at ${page.rel}, the first page that took too long; ${left} page${left === 1 ? ' was' : 's were'} not compiled`);
          break;
        }
        continue;
      }
      // a figure needs its two files, `images/<area>/<page>/<figure>.<lang>.<light|dark>.webp`
      const stem = key.split('/').pop();
      for (const figure of result.shots) {
        for (const theme of ['light', 'dark']) {
          const file = `${page.data.area}/${stem}/${figure}.${lang}.${theme}.webp`;
          if (!tree.images.has(file)) problems.push(`${page.rel}: figure ${figure}: images/${file} is missing`);
        }
      }
      compiled.push({ lang, key, slug, url, page, result });
    }
  } finally {
    await compiler.close();
  }
  // an anchor must be the id of a heading of the page it names
  const ids = new Map(compiled.map(({ url, result }) => [url, new Set(result.toc.map((item) => item.url.slice(1)))]));
  for (const { page, result } of compiled) {
    for (const link of result.links) {
      const known = ids.get(link.path);
      if (known && !known.has(link.id)) problems.push(`${page.rel}:${link.line}: links to #${link.id.replace(/^doc-/, '')}, which is no heading of ${link.path}`);
    }
  }
  return { compiled, problems, urls };
}
