# Facthory documentation (source)

The pages of [facthory.com/documentation](https://facthory.com/documentation/), in English and German. The website builds them from this repository at a commit it pins (`content/guides.lock` in FACTHORYAI/facthory.com); a merge here reaches the site when that pin moves.

- **Reports:** every page has a "Report an issue" link at its foot that opens an issue here with the page and release filled in. You can also open one with the *Report a problem on a documentation page* form.
- Engineering runbooks live in private repositories and are not published here.

## Layout

```
en/  de/            the same relative paths in both languages (a page without a twin fails the check)
  index.mdx  getting-started.mdx  meta.json
  <area>/<page>.mdx  <area>/meta.json
images/<area>/<page>/<figure>.<lang>.<light|dark>.webp
docs.config.yaml    the areas, their titles in both languages, planned areas, pages without a German twin
screenshots.yaml    which walk shot of the product shows which figure (read by the data plane's release job)
scripts/check.mjs   the check
scripts/closed/     the validator, a copy of the site's (see "The rules a page keeps")
```

A page starts with front matter:

```yaml
title: "Create mode"                 # sentence case, no final period, at most 120 characters
description: "One sentence."         # search results and the page's meta description, at most 200 characters
area: app-builder                    # equals the folder (a page in the root has area start)
order: 20                            # optional, a whole number
updated: 2026-12-09                  # the release the page last changed for (YYYY-MM-DD)
flag: apps                           # optional: the release flag the feature is behind ...
status: preview                      # ... and its stage here (preview or ga); they go together
```

The body is Markdown with a few components: `<Callout>`, `<Steps>` and `<Step>`, tables, code, and `<Shot figure="card" alt="…" />` for a screenshot (both languages, light and dark files under `images/`, alt text in the page's language). Links to other pages are absolute and end in a slash: `/documentation/account/sign-up/` in English, `/de/documentation/account/sign-up/` in German.

## The rules a page keeps

This repository is content, and facthory.com treats it as **untrusted content**: its build reads Markdown, images and two small data files as bytes and never runs anything from here. What it accepts is closed, and `npm run check` applies the same rules, so a page the site would refuse is red here first.

- **Files.** Page and folder names are lower-case words joined by hyphens (`create-mode.mdx`), at most three folders deep; only `index.mdx` at the root of a language. Only `en/` and `de/` (`.mdx` pages and `meta.json`), `images/` and `docs.config.yaml` are read. No symlinks and no executable files, anywhere. A page is at most 48 KiB, the pages of a language together 2 MiB, a data file 64 KiB, an image 2 MiB, the images together 24 MiB. No `.gitattributes` anywhere (it changes what the archive holds, so the site could not pin what a reviewer reads). No control characters in a page, and no bidirectional controls; they are looked for again after the Markdown is decoded, so `&#x202E;` is refused too. Markdown nests at most 64 levels deep (quotes, list items, components).
- **Front matter** has exactly the keys above (`related`, a list of at most ten page keys, is the one more); an unknown key is refused. `meta.json` has `title` and `pages` only; `docs.config.yaml` has `site`, `areas`, `planned` and `german_missing` only. Values are plain or quoted text, whole numbers and `[lists]` or `{maps}`; no YAML anchors, tags or block text.
- **Components.** `<Callout type="info|warn|warning|error|success|idea" title="…">`, `<Steps>`, `<Step>` and `<Shot figure="…" alt="…" caption="…" />` (no content), and nothing else: no HTML elements (`<div>`, `<br>`, `<script>`, `<iframe>`, comments), no fragments. Attributes are quoted strings, never `{expressions}` or `{...spreads}`, and only the ones listed. No `import` or `export`, no `{expression}` anywhere in the text (write a literal brace in a code span or as `\{`). No custom heading ids (`## Title [#id]`), no footnotes and no task lists (`- [ ]`). A code block names no language or one of the highlighter's (`ts`, `sh`, `json`, `text`, …) and carries at most a `title="…"`.
- **Links** are: a page of the documentation (absolute, with the closing slash, in the page's language, and the page must exist; or relative, resolving to one); a page of facthory.com as an absolute path with the closing slash (`/pricing/`, `/de/pricing/` from a German page; never a full `https://facthory.com/…` address); `#anchors` (write a heading's own words, `[see this](#where-to-start)`: the site gives every heading an id with a prefix and rewrites the link; the anchor must be a heading of the page it names, and the check says when it is not); and `https://` to the hosts of `scripts/closed/hosts.json` (today `account.facthory.com`). Everything else is refused: `mailto:`, `http:`, `javascript:`, any other host, `//host`. A host is added in the site's repository (`site/scripts/docs/allowlist.json` and its public build values) and here.
- **Images** are `images/<area>/<page>/<figure>.<lang>.<light|dark>.webp` for `<Shot>` (both themes, both languages), or `![alt](images/<folders>/<name>.webp|png)` in the text, always with alt text. Type is checked by the file's bytes, not its name: webp or png only (no SVG), at most 6000 px a side and 16 million pixels.

## Check

```bash
npm ci                            # the three packages the validator needs, pinned to the site's versions
npm run check                     # the tree, every page, the manifest
npm test
```

It runs on every pull request (`.github/workflows/check.yml`). **`scripts/closed/` is a copy of `site/scripts/docs/` in FACTHORYAI/facthory.com and must stay byte-for-byte the same**: facthory.com's docs build compares the copy at the pinned commit with its own, file by file, and fails when they differ (or when `package.json` pins other versions, or `hosts.json` other hosts). The order of a change to the rules is: here first (commit the new `scripts/closed/`, merge it), then in the site's repository the same change to `site/scripts/docs/` together with the pin to the new commit of this repository, so the site's build never sees two copies that differ. Never change one copy alone. Nothing here is evaluated by the site: a page is kept as a checked tree of data and rendered with a fixed set of components. One difference remains by nature: a link to a page of the site is checked for its shape here and for its existence in the site's build.
