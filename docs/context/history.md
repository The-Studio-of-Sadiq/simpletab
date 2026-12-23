# History

A condensed record of the working sessions between the author and Claude that produced SimpleTab. Commit hashes are on `main` of this repository unless another repository is named. Parts of the code were written by other AI coding agents under Claude's direction; Claude reviewed every piece before it was committed.

## Before SimpleTab (2026-11-17)

Work on CrabbyTab (Next.js + Firebase) to cut Firestore reads: the tournament list read the whole collection on every page load, and cloud tournaments were fully re-read on every open. These costs are the "why" behind SimpleTab's design; see section 1 of [concepts_brief.md](../designs/concepts_brief.md).

## Design (2026-11-18 to 2026-11-23): no code

- 11-18: brainstorm with EGM, concepts brief, Goldfish review, first design draft. See [egm.md](egm.md).
- 11-19: four-stage design review; revision 2 (glossary, free-tier budget, appendices A–F, pinned libraries, milestones).
- 11-21: re-review; **revision 3 approved by the author**.
- 11-23: amendments 1–4 (GitHub archive, ballot deadlines, online features optional, QR-only and bubble-sheet ballots). The author then said to start coding.

## Build

| Milestone | Dates | What was built | Key commits |
|---|---|---|---|
| **M0** core | 11-23 to 11-24 | 201 modules and 124 test files ported from CrabbyTab into `packages/core` with unchanged assertions; changelog v2 with canonical JSON; crypto for links, keys and QR; round bundles; wire formats; permissions, roles and projections; the operation engine and 75 operations; determinism fixtures; `tabbycat-diff`; CI. | 8e42dc9, 0a63f40, be356ac, 59420be, b44acc4, 1add041 |
| **M1** host app | 11-24 | Host backend on SQLite (snapshots, integrity replay, handover, worker threads); Theia 1.77 shell built with esbuild; all tab screens; credentials page, projector window, status panel; benchmark and scripted demo. WUDC-size bench: draw 0.7 s, allocation 1.2 s, break 0.4 s. | 451f2a2, 38c7268, 4ce7eb5, 81f9e65, fd63de6, c7f20d3, f511255, dbe0a5b, 3fd1aec |
| **M2** git panel | 11-24 | VS Code's built-in Git in Theia's plugin host; the tournament folder opens as the workspace. | 0c74d14 |
| **M3** online ballots | 11-24 | New repository `simpletab-ballots`: Worker, D1 schema, phone web app, permits, inbox, R2 archive, free-tier budget test. Host sync, private links. | de08dbf, 5ba5e69; ballots repo c6b5a96, 62902a1, b3f725a |
| **M4** publishing | 11-25 | New repository `simpletab-public` (released v0.1.0, pinned by hash in the app); Cloudflare Pages upload through the API; permanent GitHub archive with CSV and DebateXML exports. | c2ee71b, 0eabb24, f01c613, ae37559, d79d9c9 |
| **M5** live collaboration | 11-25 | Device pairing and secure connections; live data, edits and presence; tab-director copies, succession, promotion; assistant mode with a webcam QR scanner; 15-device checkpoint (p95 451 ms). | 5aad8da, 5124fcb, d94b416, b530591, 8595624 |
| Brand | 11-25 | Logo, icons, splash, design system stylesheet, Inter fonts, README banner. | a0bb208, 2b4d2c1 |
| **M6** terminal, CLI, AI | 11-25 | AI devices propose changes (Proposals page); the `simpletab` CLI; terminal with a warning on the host; `e2e:cli`. Guide: [cli-and-ai.md](../cli-and-ai.md). | f5be189, c3f1dd6, d8467cb, 3b773ff |
| **M7** file explorer | 11-25 | Explorer with a guard that protects the tournament's own files; developer mode. | d7511ff, f261913 |
| **M8** commands | 11-25 to 11-26 | Every page action is a command (115 actions), reachable from the palette. Guide: [command-palette.md](../command-palette.md). | 6a61238, 5daa9bf, 0ee8a39, 2b82447, 67a7b33 |
| **M9** extensions | 11-26 | Curated extension list, loading rule, Extensions page, restart. | f8bd236, 0b5a7a6, a53cff8, c228fd6 |
| Polish | 12-09 | No Workspace Trust prompt; branded reload screen. | 61f44f4 |
| **Amendment 8** guided workflow | 12-09 | Grouped menu with a round stepper; pages link to the next step; "Complete round" on Results; Settings and Online pages; releases in one place; the eight-step new-tournament wizard. | 7d5bb2c, eddf2f0, f077297 |
| Leftovers | 12-13 | All 751 remaining Bangla strings translated (machine-drafted, placeholder-checked); Status shows connected staff devices; small label fixes. | e05ea63 |
| Recorded full run | 12-14 | A 16-team BP tournament driven through the running app's screens from the wizard to the final tab (3 prelims, top-8 break, semifinals, grand final); the full replay check passed. Recorded as a 6-minute video. No code changed. Found three small UI issues (see working notes). | none |
| **v0.1.0-alpha.1** | 12-14 | First release: a GitHub pre-release with the source and the recorded run's video as a release asset. No installer. | tag on 5363e2d |
| Fixes after the alpha | 12-14 | The three issues from the recorded run: the tournament folder now opens when the "Tournament created" panel is left through the menu, Setup resets afterwards, and elimination ballot summaries no longer show "(0)". Checked in the running app. | 6c25a32 |
| Windows installer | 12-23 | `npm run dist:win` builds an unsigned NSIS installer (0.1.0-alpha.2). The packaging config had left out better-sqlite3, the git plugins and the public-site files. Installed, driven through a full tournament and uninstalled on the development laptop. Published as the pre-release v0.1.0-alpha.2. | 110c059 |
| Online run-through and AI connector | 12-23 | Both known issues fixed. `simpletab mcp` added. The online service run locally with the real app and a phone-sized browser. Fixed: a forgeable admin header; the tournament key sent to an unregistered default domain; a reissued key locking the host out; one refused check-in blocking every later ballot; the phone page failing on its second visit and never updating; the D1 storage warning always reading 0; Bangla on phones still "TODO"; no way to close a tournament online. Added: admin page, key request, close button. AI may also propose changes to teams, participants, motions, rooms and settings; the Proposals page shows before and after. | the commit "Fix the online service end to end and add an AI connector" |

Check records for each milestone are in [docs/checks](../checks).

## Lessons that changed how the work is done

- **Fakes hide what the platform does.** The phone page broke on every second visit because Cloudflare redirects `/index.html`; the tests' fake cache never did. Run the real page in a real browser against `wrangler dev`.
- **Try it in the running app.** Passing tests and a clean build did not catch: a page that rendered blank, a toast on every menu click, and a window reload that could drop the wizard's saves. Each was found only by driving the built app.
- **A delegate's "all checks pass" is a claim, not a result.** Rerun the checks. Twice a delegate reported lint as green with a type error still in a test.
- **Never loosen a test to make it pass.** When a reference value disagrees, find out which side is wrong.
- **Under heavy machine load the host and e2e tests can time out.** Rerun the failing file alone before treating it as a regression.
- **Opening a folder in Theia reloads the window.** Anything that must be saved has to be saved first.

## Where the full records are

The complete session logs are not in this repository, because it is public and the logs contain private details. On the author's machine they are in `~/.claude/session-archives/` (`INDEX.md` lists them; files named `…_crabbytab_c74561fd…` and `…_crabbytab_83ff1efb…` cover SimpleTab, each with a `-summaries.md` beside it).
