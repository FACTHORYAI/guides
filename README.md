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
scripts/check.mjs   the check; node scripts/check.mjs
```

A page starts with front matter:

```yaml
title: "Create mode"                 # sentence case, no final period
description: "One sentence."         # search results and the page's meta description
area: app-builder                    # equals the folder (a page in the root has area start)
order: 20                            # optional
updated: 2026-12-09                  # the release the page last changed for (YYYY-MM-DD)
flag: apps                           # optional: the release flag the feature is behind ...
status: preview                      # ... and its stage here (preview or ga); they go together
```

The body is Markdown with a few components: `<Callout>`, `<Steps>` and `<Step>`, tables, code, and `<Shot figure="card" alt="…" />` for a screenshot (both languages, light and dark files under `images/`, alt text in the page's language). Links to other pages are absolute and end in a slash: `/documentation/account/sign-up/` in English, `/de/documentation/account/sign-up/` in German.

## Check

```bash
node scripts/check.mjs            # front matter, twins, meta.json, links, images, the manifest
node --test scripts/check.test.mjs
```

The same script runs on every pull request (`.github/workflows/check.yml`) and in facthory.com's gate on the pinned commit.
