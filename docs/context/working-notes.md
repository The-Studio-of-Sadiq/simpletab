# Working notes

Practical things learned while building. Read [AGENTS.md](../../AGENTS.md) first: its rules come before anything here.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | `@simpletab/core`: all tournament logic, operations, permissions, changelog, wire formats. Portable: no Node, React or Electron imports. |
| `packages/host` | Host backend: SQLite engine, sync with the ballots service, publishing, GitHub archive, live collaboration. `src/common/host-protocol.ts` is the contract with the screens. |
| `packages/tab-ui` | The screens (React inside Theia). `src/browser/components` are pure views; `views` are the Theia widgets; `actions` hold every action as a command; `workflow` holds page navigation, the round stepper logic and the wizard planner; `locales/{en,bn,TEMPLATE}` hold the strings. |
| `packages/cli` | The `simpletab` command-line tool for staff laptops and AI agents. |
| `packages/extensions` | The curated extension list and its loading rule. |
| `packages/app` | The Theia/Electron application: preferences, splash, preload screen, icons. |
| `tools/` | Port and check scripts, benchmarks, end-to-end tests. |

Sibling folders on the author's machine: `../simpletab-ballots`, `../simpletab-public`, `../simpletab-ref/tabbycat` (read-only reference), `../crabbytab` (the predecessor).

## Checks

```sh
npm test                 # everything (about 2,100 tests); takes several minutes
npx vitest run --project tab-ui    # one project: core, host, tab-ui, cli, extensions, e2e
npm run lint             # ESLint, then TypeScript for every package
npm run port-check       # core stays portable
npm run i18n:check       # every key exists in en, bn and TEMPLATE, and parses
npm run build -w @simpletab/tab-ui
npm run build -w packages/app
```

Checkpoints per milestone: `npm run bench`, `e2e:demo`, `e2e:collab`, `e2e:cli`, `e2e:commands`, `e2e:extensions`.

## Running and driving the app

- Start: `npm start -w packages/app`, or from `packages/app`: `npx theia start`.
- The app uses a native module (better-sqlite3). It must be built for Electron to run the app and for Node to run the tests: `npm run rebuild -w packages/app` before starting the app, `npm run rebuild:node -w packages/app` afterwards if tests then fail to load it.
- **Close the app before `npm run build -w packages/app`.** A running app holds files open and the build fails.
- To check a change in the real app, start it with `npx theia start --remote-debugging-port=9333` and drive it over the Chrome DevTools Protocol (evaluate script, capture screenshots). Desktop screenshots are unreliable on this machine.
- A demo tournament: command palette → "SimpleTab: Create a demo tournament".
- `npx theia start` returns (exit code 0) while the app keeps running. Check the debugging port before deciding the app has closed; starting it a second time only opens another window in the same app.
- To record a run: `Page.startScreencast` over the debugging port gives JPEG frames; the ffmpeg that Playwright installs (`%LOCALAPPDATA%\ms-playwright\ffmpeg-*`, VP9 only, piped input) turns them into a WebM. Wait for the loading screen to go before clicking after a reload.

## Building the Windows installer

`npm run dist:win -w packages/app` builds the app in production mode and writes `packages/app/dist/SimpleTab-Setup-<version>.exe` (git-ignored). It never publishes. The version comes from `packages/app/package.json`.

- `electron-builder.yml` leaves out `node_modules` except better-sqlite3. **Any new file or package the app reads at run time must be added to `files` there**, or it works from source and fails once installed.
- The installer is unsigned, so Windows SmartScreen is likely to warn. It installs per user, by default in `%LOCALAPPDATA%\Programs\SimpleTab`.
- `SIMPLETAB_SMOKE=1` works on the installed app too, and `--remote-debugging-port=9333` lets it be driven like the development build.
- The installed app and the development build share settings and saved credentials (`%APPDATA%\@simpletab\app`). Uninstalling leaves that folder and all tournament folders.
- Not built yet: automatic updates and the release workflow (design rows 35 and 42), and the CLI is not in the installer.

## Known issues

The two found on 2026-12-23 in the installed app are fixed in the source (after `v0.1.0-alpha.2`, so that installer still has them): the app now reopens the tournament with its folder, and the projector shows a draw once it is released, whatever the public website setting says.

Open:

- **The AI connector and CLI are not in the installer.** They run from a copy of the repository, with Node.
- **Phone pages made before this fix keep offering check-in** until the host next changes something and republishes.

Also worth knowing: after quitting, recent changes can still sit in `<slug>.simpletab.db-wal`. Copy the whole tournament folder, never the `.db` file alone.

The three found on 2026-12-14 while driving a full tournament through the screens were fixed the same day, after the `v0.1.0-alpha.1` tag (so the alpha still has them):

- Leaving the wizard's "Tournament created" panel through the menu, instead of its two buttons, never opened the tournament's folder (stale window title, explorer and git panel) and left Setup stuck on that panel. Now the wizard reports that it finished (`onCreated`), `PageNavigator.markTournamentWorkspaceOwed()` makes the next page opened (other than Setup) open the folder first, and the Setup page resets once it is hidden.
- Elimination-round ballot summaries on the Results board showed "(0)" after each rank. Totals are now left out for debates that do not use speaker scores.

A remembered page (`simpletab.pendingPage` in session storage) is now ignored when it is more than 60 seconds old, so a folder that was already open cannot cause a jump to that page on a later reload.

## Things that bite

- **Opening a tournament folder reloads the window.** `TournamentStore.createTournament(params, { openWorkspace: false })` defers it; `PageNavigator.openTournamentThenPage(page)` opens the folder and remembers the page for the reloaded window.
- **`executeAction` with no arguments takes the palette path** and shows a "Done: …" notification. Page buttons pass arguments (even `{}`) to run directly.
- **Theia theme variables** are overridden on `body`, not `:root` (`style/simpletab-brand.css`). The tab-ui build copies that stylesheet and the fonts; new static assets must be added to `packages/tab-ui/scripts/build.mjs`.
- **The loading screen** is `packages/app/resources/preload.html`, set through `theia.generator.config.preloadTemplate`. Default preferences (Workspace Trust off, hidden files) are in `packages/app/package.json` under `theia.frontend.config.preferences`.
- **Never run `tsc` by hand inside `packages/core/src`**; compiled files there break the port check (they are git-ignored for that reason).
- **Dependency injection cycles:** `TournamentStore → WorkspaceService → FileService`. The file guard takes a lazy context to avoid one.
- **Credentials:** only electron-main touches tokens. Do not add a method that returns a secret to any service the browser side can call.
- **Draws must stay deterministic.** `npm run determinism` compares draw hashes; update them only when a change is intended (`determinism:update`).
- **New UI strings** go into `en`, `bn` (real Bangla) and `TEMPLATE` (empty string). Messages use ICU syntax; placeholders must match across languages.

## Not yet tried for real

Everything below passes automated tests only. None has been run with real accounts or hardware:

- Cloudflare Pages publishing and the shared ballots service on a real Cloudflare account, including Cloudflare Access on `/admin`. On 2026-12-23 the whole flow ran against a **local** Worker (`npx wrangler dev`) with the real app and a phone-sized browser: key request, approval, reissue, submissions, close, archive.
- The GitHub archive against a real tournament repository.
- Two real laptops pairing over a venue network; promotion after a real host failure.
- The webcam QR scanner on real hardware.
- An AI agent on a real staff laptop, or the MCP connector inside Kilo Code itself (on 2026-12-23 an MCP SDK client was paired with the running app on one laptop, and its proposals were accepted on the Proposals page).
- The Windows installer on a second machine. It was built, installed, driven and uninstalled on the development laptop only (2026-12-23).

Waiting for the author: sign-off of [M2.md](../checks/M2.md) and [M7.md](../checks/M7.md); a native speaker's read of the Bangla strings; the final curated extension list.
