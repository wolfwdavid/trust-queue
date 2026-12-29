# trust-queue

A review queue for flagged account activity that runs in the browser. A typed rules engine scores 600 invented sign-ups, payments and messages against 8 rules and lists the ones scoring 40 or more, highest first, with the rule-by-rule reason for the top item. A reviewer approves, blocks (with a reason) or skips each item with the A, B and S keys or with buttons, and every decision is added to a log that only grows. Each log entry is chained to the one before it with SHA-256, so the log can be verified from the page, exported as JSON, and a decision is undone by adding a compensating entry, never by removing one. A labelled demonstration alters a copy of the log held by the page, not the log itself, to show verification failing. Decisions are held in memory and are gone on reload. A rules page shows measured precision, recall and false positives for the queue and for every rule, against a hidden class the generator gives each event and the rules never read. It was not checked with a screen reader or in browsers other than Chromium. All data is invented.

Live: https://wolfwdavid.github.io/trust-queue/

## Run it

Needs Node 24 and pnpm.

```bash
pnpm install
pnpm dev
pnpm lint
pnpm check
pnpm test
pnpm test:e2e   # set E2E_PORT if port 4173 is taken
```

`pnpm test` runs the unit tests. `pnpm test:e2e` builds the site with the production base path and runs the browser test against a preview of that build, in Chromium. The first time, install the browser with `pnpm exec playwright install chromium`.

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/trust-queue pnpm build`

## License

MIT. See `LICENSE`.
