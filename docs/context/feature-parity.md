# Feature parity with Tabbycat and CrabbyTab

Written 2026-12-14, against SimpleTab at `cc9bf72`, Tabbycat 2.12.1 (the reference checkout) and the CrabbyTab repository.

**Short answer:** no, SimpleTab does not cover everything in either. The tabbing logic is nearly complete. Most gaps are in what surrounds it: email, printing, registration, screens for several settings, imports and exports.

## How this was made, and how far to trust it

Two read-only audits compared each older app's features with SimpleTab's three repositories (`simpletab`, `simpletab-ballots`, `simpletab-public`). They matched names and import paths; they did not run the apps. Only a few findings were checked again by hand:

- `nodemailer` is referenced nowhere in `packages/`, and `packages/host/src/node/email/` does not exist.
- `UnsupportedFormatError` appears nowhere in `packages/`.
- The handover export and import code is in `packages/host/src/node/handover/`, and nothing in `packages/tab-ui` calls it by name.

Treat every other row as a lead to confirm before acting on it. "No screen" means no screen was found; many such settings can still be changed with `simpletab op settings.update` ([cli-and-ai.md](../cli-and-ai.md)).

Status words: **Has**, **Partial**, **Missing**, **No screen** (logic exists in core or the host, nothing shows it), **Excluded** (left out on purpose, see the last section).

## What is covered

| Area | Status | Notes |
|---|---|---|
| Draws: power-paired, random, round-robin, manual, BP and partial elimination | Has | The screens offer no per-round draw type. |
| Pre-allocated sides | Has | |
| Adjudicator allocation: Hungarian, conflicts, history, preformed panels | Has | |
| Ballots: per-adjudicator, declared winners, forfeits, iron-person, replies, score criteria, speech ranks, vetoes | Has | |
| Double entry (review or blind), discarded versions, paper intake | Has | |
| Team and speaker standings metrics | Has | All of Tabbycat's except the team metric `elim_progress`. |
| Break rules: standard, AIDA 1996, AIDA 2016 Easters, AIDA 2016 Australs, AIDA 2019 Australs | Has | |
| Results compared with Tabbycat | Has | Three fixtures in [tools/tabbycat-diff](../../tools/tabbycat-diff/README.md): standings, breaks and allocation agree; draw differences are classified. |
| Check-in (manual, bulk, self check-in on the phone) | Has | |
| Feedback entry, review, confirm and ignore | Has | |
| Motions, info slides, projector | Has | |
| Private links and QR slips; private pages for adjudicators, teams and speakers | Has | Pages are in `simpletab-ballots`. |
| Public site: draw, results, tabs, break, bracket, motions and motion statistics, participants, institutions, sides, diversity, records | Has | In `simpletab-public`. |
| Changelog and public verification | Has | |
| Roles and permissions | Has | Paired devices with roles, in place of user accounts. |
| Tournament list, create, demo | Has | |
| Format presets within BP and two-team (Australs, UADC, WSDC, Canadian, Easters, Joynt, APDA, Karl Popper) | Has | `packages/core/src/lib/setup/presets.ts` |

## Gaps, most significant first

| # | Feature | In | Status | Notes |
|---|---|---|---|---|
| 1 | Email: sending private links, notifications, history and retry | Both | Missing | SMTP credentials are stored. The sender in design row 24 (`packages/host/src/node/email/smtp.ts`, M1) was not built. |
| 2 | Printed ballots, feedback forms, scoresheets | Both | Missing | Bubble-sheet ballots are M11, not started. Printing today is QR link slips only. |
| 3 | Registration: form, service route, review screen | Both | No screen | Review logic is in `packages/core/src/lib/registration`. M10, not started. |
| 4 | Editors for feedback questions, score criteria, venue categories and constraints, speaker categories, code-name modes | Both | No screen | Preferences exist; command-line only. |
| 5 | Custom role editor; "breaking adjudicator" flag; deleting a round | CrabbyTab | No screen | The operations exist (`roles.update`, `round.delete`). |
| 6 | CSV import beyond institutions, teams and adjudicators | Both | Partial | CrabbyTab imported 12 kinds, including venues, conflicts, motions and venue constraints. |
| 7 | Standalone CSV and DebateXML export | Both | Partial | Produced only inside the GitHub archive (`packages/host/src/node/publish/archive-build.ts`). |
| 8 | DebateXML import | Both | Missing | An importer exists only in the Tabbycat comparison harness. |
| 9 | Backup to and restore from a file | CrabbyTab | No screen | Handover export and import are in the host; only device promotion uses them. |
| 10 | Schedule (admin page, public page, calendar file) | Both | No screen | `packages/core/src/lib/schedule` |
| 11 | Public ballot and feedback forms without a private link | Both | No screen | `packages/core/src/lib/publicForms.ts`; the ballot service has no route for them. |
| 12 | Feedback overview per adjudicator, score view, duplicates screen | Both | No screen | Scores are computed in `packages/core/src/lib/feedback/scores.ts`. |
| 13 | Allocation by drag-and-drop, highlights, sharding | Tabbycat | Partial | Moves and swaps are by clicking. Sharding is in core, unused. |
| 14 | Debate importance | Tabbycat | Partial | Set only for preformed panels or by command line. |
| 15 | Check-in barcode scanning | Tabbycat | No screen | A Code 39 encoder exists; nothing uses it. |
| 16 | Postponed debates | Tabbycat | Missing | The field exists; no operation sets it. |
| 17 | Motion statistics and analytics inside the app | Both | Partial | Public site only. |
| 18 | Public check-in page | Both | Missing | |
| 19 | Cross-tournament motion bank | CrabbyTab | Missing | The design does not mention it. |
| 20 | Languages | Both | Partial | English and Bangla; both older apps have about 25. |
| 21 | `elim_progress` team metric | Tabbycat | Missing | |

Core modules that no non-test file imports, found in passing: `lib/checkins/` (`code39.ts`, `history.ts`), `lib/passcode.ts`, `lib/printOptions.ts`, `lib/privateBallot.ts`.

## Left out on purpose

These are in the approved design ([simpletab.md](../designs/simpletab.md), Non-Goals and Appendix F), so they are not gaps:

- Formats other than BP and two-team, including Public Speaking with several teams in a room.
- User accounts, logins and invitations: replaced by paired devices with roles.
- The REST API and API tokens: replaced by the command-line tool and extensions.
- CrabbyTab's cloud sync and offline mirror.
- SMS, push notifications and native mobile apps.
- Importing CrabbyTab backups.
- Rehearsal mode, and CrabbyTab's theme and SEO modules.
- Participant ballots over the venue's local network.
- Invite-only registration (listed under Future Improvements).

Tabbycat's divisions are not counted: Tabbycat removed them in 2.4.

## Design and code disagree

- The design (Appendix F) says team counts other than two and four throw `UnsupportedFormatError`. No such error exists. `settings.update` refuses the `poly` format (`packages/core/src/ops/setup/settings.ts`) and the wizard does not offer it; whether every other path refuses it was not checked.
- Design row 24 (email through `nodemailer`, M1) was not built, and nothing records that it was deferred.

AGENTS.md says to raise such differences before changing either side.

## Not determined

- Whether the public site's diversity page matches Tabbycat's breakdown.
- How the phone app handles each ballot type.
- Whether code names, venue constraints and adjudicator requirements work end to end without a screen.
- Whether imports through barrel files hide uses of the "unused" core modules.
