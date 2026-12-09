/**
 * The thread a page is compiled in (`compile-tree.mjs`). A page is untrusted content: a page that makes the parser or the
 * highlighter spin must cost the build one page's time limit, not the build, so each page is compiled here and the thread is
 * ended (`worker.terminate()`) when the page takes longer than the limit. The thread imports only the pipeline; it reads no file.
 */
import { parentPort } from 'node:worker_threads';

import { compileDocsPage } from './mdx-closed.mjs';

parentPort.on('message', async ({ id, page, ctx }) => {
  try {
    const result = await compileDocsPage(page, ctx);
    parentPort.postMessage({ id, ok: true, result: { ...result, shots: [...result.shots] } });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, message: String(error?.message ?? error).slice(0, 20_000) });
  }
});
