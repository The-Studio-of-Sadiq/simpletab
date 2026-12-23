# Start here: SimpleTab in one page

For a person or an AI assistant picking this project up with no memory of earlier work. Last updated 2026-12-23.

## What SimpleTab is

Offline-first debate tabulation for British Parliamentary and two-team formats. One **host laptop** holds the tournament in SQLite and decides every change; it keeps tabbing with no internet. Online ballots, the public results site and the permanent archive are optional add-ons that fit free tiers. It succeeds CrabbyTab (Next.js + Firebase) and reuses its tested logic. Author: Golam Kuadir Khan Prince. Licence: AGPL-3.0-or-later. Languages: English and Bangla.

Three repositories, all under github.com/The-Studio-of-Sadiq:

| Repository | What | State |
|---|---|---|
| `simpletab` (this one) | The desktop app (Theia 1.77 + Electron + React 19) and the shared logic `@simpletab/core` | M0–M9 and amendment 8 built |
| `simpletab-ballots` | The shared online service (Cloudflare Workers, D1, R2) and the phone web app | Built through M4; never deployed to a real account |
| `simpletab-public` | The static results site | v0.1.0 released and pinned by hash in the app |

Progress is also tracked on the organisation's GitHub Project 9 (one card per milestone).

## Read in this order

1. [AGENTS.md](../../AGENTS.md): the rules for changing this repository.
2. This page.
3. [decisions.md](decisions.md): what was decided, by whom, and why. Author decisions are binding.
4. [egm.md](egm.md): the Elephant-Goldfish Model, the method (a Google plugin) used to design SimpleTab, and how design changes are made.
5. [simpletab.md](../designs/simpletab.md): the approved design (about 1,600 lines; read the sections you need). Its Status line lists every amendment.
6. [working-notes.md](working-notes.md): how to build, check and drive the app, and what bites.
7. [history.md](history.md): what was built when, with commits.
8. [feature-parity.md](feature-parity.md): what SimpleTab has, lacks and leaves out on purpose, compared with Tabbycat and CrabbyTab (2026-12-14; mostly unverified leads).

## Where things stand

| Milestone | State |
|---|---|
| M0 core, M1 host app, M3 online ballots, M4 publishing, M5 live collaboration, M6 terminal/CLI/AI, M8 commands, M9 extensions | Done |
| M2 git panel, M7 file explorer | Built; the author's manual sign-off is pending ([M2.md](../checks/M2.md), [M7.md](../checks/M7.md)) |
| Amendment 8, guided workflow (section 11.1) | Done, 2026-12-09 |
| **M10 open registration** | Not started. Next in the plan. |
| **M11 bubble-sheet (OMR) ballots** | Not started |

With the fixes of 2026-12-14: 267 test files, 2,123 tests pass (1 skipped); lint, the translation check and both builds pass.

**First release:** [v0.1.0-alpha.1](https://github.com/The-Studio-of-Sadiq/simpletab/releases/tag/v0.1.0-alpha.1), a GitHub pre-release on 2026-12-14 at commit 5363e2d. It has the source and a demo video only: no installer, and the `package.json` versions are still 0.0.0.

On 2026-12-14 a complete 16-team BP tournament (wizard, CSV import, three rounds, break, semifinals, grand final, final tab, full integrity check) was driven through the screens of the running app on one laptop, with made-up data. The recording is attached to the release. The three small issues it found were fixed the same day, after the alpha tag ([working-notes.md](working-notes.md#known-issues)).

**Second release:** [v0.1.0-alpha.2](https://github.com/The-Studio-of-Sadiq/simpletab/releases/tag/v0.1.0-alpha.2), a pre-release on 2026-12-23 with the first Windows installer (143 MB, unsigned). It was tested on the development laptop: install, a full 16-team tournament in the installed app, projector, terminal, git plugin, uninstall. How to build it, and two issues the test found, are in [working-notes.md](working-notes.md#building-the-windows-installer).

**After alpha.2 (2026-12-23, amendment 9, approved the same day):** both issues above are fixed; an MCP connector (`simpletab mcp`) lets AI apps such as Kilo Code read the tournament and propose changes; the online service was run end to end locally for the first time, which found and fixed several serious faults ([history.md](history.md)). All unit and end-to-end suites pass (2,147 unit tests, 1 skipped). Nothing was deployed to a real Cloudflare account.

The largest gap is not code: **nothing has been tried with real accounts, two real laptops, or a real tournament.** The list is in [working-notes.md](working-notes.md#not-yet-tried-for-real).

## How the app is organised for the user (amendment 8)

The menu follows the order of a tournament:

- **Prepare:** Setup (the new-tournament wizard, or a summary of the open one), Settings (every rule in one place), Online (the optional add-ons), Participants.
- **Round:** a stepper for the selected round: Check-in → Draw → Allocation → Release draw → Motions → Results → Complete round. Each page links to the next step and says what it is waiting for.
- **After the rounds:** Standings, Break, Releases (the one place where anything is made public), Feedback.
- **Tools:** Devices, Proposals, Assistant, Projector, Links, Changelog, Credentials, Status. (Extensions opens from the command palette.)

## How to work with the author

- Plain, short reports. Say what was checked and what was not.
- Do not commit, push or open pull requests unless asked. Do not create public repositories or publish packages without asking.
- A change to something the design describes is an **amendment**: write it into `simpletab.md` and get approval before coding (see [egm.md](egm.md)).
- After changing a screen, look at it in the running app, not only in tests.
- Ask when a choice could affect tournament correctness, fairness, data loss or security.

## Likely next steps

1. Deploy `simpletab-ballots` to the author's Cloudflare account (`docs/deploy.md` there; needs `npx wrangler login` by the author), then a new alpha with these fixes.
2. Try the alpha for real: two laptops, a Cloudflare account, a GitHub archive repository, a rehearsal tournament. Try the Windows installer on a second machine.
3. M10 open registration (`simpletab-ballots` and the host).
4. Publish `@simpletab/core` to npm so `simpletab-ballots` stops depending on it by file path.
5. Apply the brand to the public site and the phone web app.
6. Run an EGM drift report of the design against the code.
7. M11 bubble-sheet ballots.
