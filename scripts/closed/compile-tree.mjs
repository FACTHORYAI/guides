/**
 * Compiles every page of a checked tree (`readTree`, tree.mjs) with the closed pipeline (mdx-closed.mjs). Shared by the
 * site's build (`scripts/build-docs.mjs`) and by `scripts/docs/validate.mjs`, which a guides pull request can run, so a page
 * that would fail the site's build is red where it is written.
 */
import { LANGS } from './limits.mjs';
import { docsUrl } from './tree.mjs';
import { compileDocsPage } from './mdx-closed.mjs';

/** The addresses of every page of both languages. */
export function pageUrls(tree) {
  const urls = new Set();
  for (const lang of LANGS) for (const key of tree.pages[lang].keys()) urls.add(docsUrl(key === 'index' ? [] : key.split('/'), lang));
  return urls;
}

/**
 * `context`: { sitePaths: Set, hosts: string[] }. Returns { compiled: [{ lang, key, slug, url, page, result }], problems }.
 * A page that fails contributes its problems and no entry.
 */
export async function compileTree(tree, context) {
  const problems = [];
  const compiled = [];
  const urls = pageUrls(tree);
  for (const lang of LANGS) {
    for (const [key, page] of [...tree.pages[lang]].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const slug = key === 'index' ? [] : key.split('/');
      const url = docsUrl(slug, lang);
      let result;
      try {
        result = await compileDocsPage(page, { ...context, images: tree.images, pageUrls: urls, lang, pageUrl: url });
      } catch (error) {
        problems.push(error.message);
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
  }
  return { compiled, problems, urls };
}
