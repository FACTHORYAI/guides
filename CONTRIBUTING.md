# Contributing

Reports are welcome as issues: use the *Report a problem on a documentation page* form, or the "Report an issue" link at the foot of any page, which fills in the page and the release. Say what you read and what you found in the product instead.

The pages are written and kept current by Facthory, together with each release of the product, so this repository does not take outside pull requests. Do not put secrets or customer data in an issue.

## For the people who write the pages

Run `npm ci && npm run check` before a pull request: it is the validator facthory.com's build runs, so what it passes the site accepts. The rules a page keeps are in the README ("The rules a page keeps"). `scripts/closed/` is a copy of the site's validator and is changed only together with the site's repository.
