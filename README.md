# trust-queue

A review queue for flagged account activity that runs in the browser. A typed rules engine scores invented sign-ups, payments and messages, a reviewer works through the flagged ones from the keyboard, every decision goes into a hash-chained log that can be verified, and a second page reports how well the rules did against a class they never read. Half of what the queue flags is legitimate, and this file says so with the counts.

Live: https://wolfwdavid.github.io/trust-queue/

## What it is

- **A generator.** A seeded generator makes the same 600 events on every machine, using integer arithmetic only. Each event is a sign-up, a payment or a message with eight fields, and carries a hidden class, abusive or legitimate. All of it is invented; no real organisation's data is used.
- **Rules as data.** Eight rules, each one field, one comparison, one cut-off and one weight, validated against a schema before use. An event's score is the sum of the weights of the rules that fired. Events scoring at or above the threshold are flagged and listed highest first.
- **A review queue.** The current item shows its fields and which rules fired with what weight. A reviewer approves, blocks or skips it with the A, B and S keys or with buttons. A block needs a reason. The queue can be narrowed by event type and by decision status.
- **A decision log that can be checked.** Each entry carries a SHA-256 hash of its own content and of the hash of the entry before it. The page can verify the chain and names the first entry that fails. Undoing a decision adds a new entry that names the one it undoes; nothing is edited or removed. The log can be exported as JSON. A button labelled as a demonstration alters one entry in a copy of the log held by the page, so that verification can be seen to fail; a reset shows the real log again.
- **A rules page.** Precision, recall and false positives for the queue and for each rule on its own, the same numbers at every other threshold, and the full lists of the events the rules got wrong.
- **One typed service.** The pages reach all of this through a single in-memory service whose requests and responses are checked against schemas. It has no operation that edits or removes a log entry.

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

`pnpm test` runs the unit tests. `pnpm test:e2e` builds the site with the production base path and runs the browser tests against a preview of that build, in Chromium. The first time, install the browser with `pnpm exec playwright install chromium`.

To regenerate the results file after a change to the generator, the rules or the metric code (Git Bash): `UPDATE_RESULTS=1 pnpm test`. The file is never edited by hand.

## Results

What was measured: what the rules did, at the default threshold, compared with the hidden class of every event.

- Events: 600 invented events, 109 abusive and 491 legitimate
- Flagged at the default threshold of 40: 169 of 600
- Precision: 84 of 169 (50%)
- Recall: 84 of 109 (77%)
- False positives: 85 of 491 (17%)
- Missed: 25 of 109 abusive events scored below 40

Half of what the queue flags is legitimate. That is the result, and the rules were not adjusted to improve it.

Each rule on its own, as if it were the only rule:

| Rule | Precision | Recall | False positives |
| --- | --- | --- | --- |
| High-risk network address | 51 of 111 (46%) | 51 of 109 (47%) | 60 of 491 (12%) |
| Device shared by many accounts | 77 of 220 (35%) | 77 of 109 (71%) | 143 of 491 (29%) |
| Many attempts in the last hour | 64 of 146 (44%) | 64 of 109 (59%) | 82 of 491 (17%) |
| Email address first seen days ago | 32 of 73 (44%) | 32 of 109 (29%) | 41 of 491 (8%) |
| Address country differs from declared country | 53 of 147 (36%) | 53 of 109 (49%) | 94 of 491 (19%) |
| Payment of 500.00 or more | 13 of 41 (32%) | 13 of 109 (12%) | 28 of 491 (6%) |
| Three or more links in a message | 30 of 76 (39%) | 30 of 109 (28%) | 46 of 491 (9%) |
| Disposable email domain | 10 of 38 (26%) | 10 of 109 (9%) | 28 of 491 (6%) |

No single rule is right even half of the time it fires.

The counts come from `src/lib/data/results.json`. On every push a unit test compares that file with a fresh run, a browser test compares it with what the rules page shows, and another unit test compares the lines above with the file.

What each number means:

- **Flagged.** An event whose score is at or above the threshold. A rule fires on an event when the event meets the rule's condition.
- **Precision.** Of the events flagged (or, for one rule, of the events that rule fired on), how many are abusive.
- **Recall.** Of all abusive events in the set, how many were flagged (or fired on). The denominator is every abusive event, for every rule. A rule that reads a field only one event type has cannot fire on the other two types, so its recall is limited by that.
- **False positives.** Legitimate events flagged (or fired on), out of all legitimate events.

Every number is a count over its denominator; the percentage beside it is rounded.

## What the rules get wrong

The rules miss some abusive events and flag many legitimate ones. Both happen by construction, because the generator is built so that no set of cut-offs can separate the two classes:

- About one abusive event in seven is generated to look clean, and about one legitimate event in twelve is generated to look suspicious.
- Even an event generated to look suspicious takes each field from the suspicious side only some of the time, and a clean-looking event takes a suspicious value a few times in a hundred.
- The values on the two sides overlap around every cut-off. The network risk score, for example, runs from 60 to 99 on the suspicious side and from 0 to 77 on the clean side, and its rule fires at 70.

How many of the errors come from each of these causes was not measured.

Both lists, every missed abusive event and every flagged legitimate event with its type and score, are at https://wolfwdavid.github.io/trust-queue/rules

The rules, the weights and the threshold were fixed before the first measurement and were not changed after it.

## What these numbers do not show

- The data is invented, and the same person wrote the generator and the rules. The numbers describe this generator. They say nothing about real abuse or about how these rules would do on real traffic.
- These are rules, not a model. Nothing is learned from the data.
- There is one reviewer, no accounts and no second opinion. A decision records what was pressed, not who pressed it or whether it was right.
- Everything is held in memory and is gone on reload. Nothing is stored and nothing is sent anywhere.
- The hash chain shows a change made to the log within a session or to an exported file. It cannot prove anything about the page's own code, and it cannot tell a log that was rebuilt from the start with new hashes from an honest one.
- The tamper control alters a copy on the page, never the log the service keeps.
- The threshold slider on the rules page is a what-if over numbers already measured. The published results are at the default threshold only, and the queue always uses the default.

## Accessibility

What is checked, and how:

- Contrast of text, links, borders and the focus outline in a light and a dark theme, against WCAG 2.2 AA (4.5 to 1 for text, 3 to 1 for borders and the focus outline). A unit test computes the ratios from the colour tokens, and a browser test computes them from both rendered pages in both themes and checks that every colour it measured is one of the tokens. The theme follows the system setting.
- One `main`, one navigation, one `h1` per page, heading levels that do not skip, a name for every control and a visible label for every field, each in a browser test.
- Every table has a caption, column headers and a row header on each row.
- Focus order follows the page from top to bottom and every stop shows a focus outline. A table too wide for the screen scrolls inside its own named box, which takes keyboard focus.
- No sideways page scroll at 320 pixels, and controls at least 24 pixels tall.
- One status region reports every outcome. After a decision or an undo, focus moves to the heading of the current item.
- State is written in words beside any other cue: the current row reads "(current)", every row reads its status, and the altered copy is marked by a sentence.
- The single-key shortcuts act only while focus is inside the queue, and never while focus is in the reason field or a filter. Every shortcut also has a button.

## How it is built

`src/lib/core` holds the generator, the rules engine, the metric code and the service, in plain TypeScript with no framework code. `src/lib/data` holds the rule set and the committed results file. `src/lib/ui` and `src/routes` are a SvelteKit site prerendered to static files and served by GitHub Pages; there is no server.

Lint rules keep the boundaries: pages reach the logic only through the service; only the metric code reads the hidden classes, so the rules and the queue cannot learn them; the logic has no clock, no randomness beyond the seeded generator and no storage. The hash function is passed into the service, which has no cryptography of its own. A content security policy limits connections to the page's own origin.

Lint, type check, unit tests and browser tests run on every push, and the site is deployed only when they pass.

## Not checked

- No screen reader was used. How the status messages, the slider's value text and the table headers are spoken was never heard.
- No automated accessibility scanner was used. The checks above are hand-written assertions.
- Browsers other than Chromium, and real devices at 320 pixels; the reflow test uses a resized desktop browser.
- The contrast of the slider's track and thumb, which the browser draws.
- The colour of a visited link on the rendered page: a browser reports the unvisited colour to scripts, so the visited colour is checked from the tokens only.
- A drag of the slider with a mouse. The pointer test sets the slider's value.
- The row shown when an error list is empty, because neither list is empty.
- The deployed site in CI. The browser tests run against a preview of the same build, locally and in CI; the deployed pages are checked separately after a deploy.

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/trust-queue pnpm build`

## License

MIT. See `LICENSE`.
