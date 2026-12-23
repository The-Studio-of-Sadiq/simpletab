# Decision log

What was decided, by whom, and why. The author is Golam Kuadir Khan Prince. Decisions marked **Author** are binding: do not reopen them without being asked. The full reasoning is in [concepts_brief.md](../designs/concepts_brief.md) and [simpletab.md](../designs/simpletab.md); section numbers below refer to `simpletab.md`.

## Product and principles

| Decision | By | Why |
|---|---|---|
| SimpleTab is a new product that succeeds CrabbyTab. CrabbyTab and Tabbycat are reference material. | Author | CrabbyTab (Next.js + Firebase) paid for its cloud-first design in Firestore reads, merge bugs and rules written twice. |
| The host laptop is the only source of truth. The host's decision always wins. | Author | No merging, no conflicts; tabbing works with no internet. |
| Zero running cost, forever. Never pay for a service. | Author | Tournaments in Bangladesh cannot carry hosting bills. |
| Every online feature is optional and must never block tabbing (amendment 3, section 1.1). | Author | The private ballot portal failing must not stop a tournament. Offline is the default; each add-on has its own switch. |
| Reuse CrabbyTab's tested logic and its tests; where CrabbyTab already answers a product question, follow it. | Author | The logic is proven. The port keeps the tests' assertions unchanged. |
| Formats: British Parliamentary and two-team (Australs, WSDC, Asian and other two-team presets). | Author | |
| Windows first. English and Bangla, fully translatable, with a template for more languages. | Author | |
| AGPL-3.0-or-later for all three repositories. Install and update from GitHub. | Author | |
| Tabbycat (AGPL, third party) is a reference only; its code is not copied. | Author | A read-only clone sits next to this repository for comparison (`tabbycat-diff` tests). |

## Shape of the system

| Decision | By | Why |
|---|---|---|
| Three separate repositories: `simpletab` (desktop + shared logic), `simpletab-ballots` (one shared online service the author runs), `simpletab-public` (static results site). | Author | Alternative M (one monorepo) was rejected. |
| Desktop shell: Eclipse Theia (pinned 1.77.0) on Electron, with git panel, terminal, file explorer, command palette and extensions. | Author | Alternatives C (fork VS Code) and D (custom Electron shell) rejected. |
| Shell features in this order: git panel, live collaboration, terminal, file explorer, command palette, then extensions and AI. | Author | This became milestones M2, M5–M9. |
| State is an operation log in SQLite; state is the replay of the log. Undo is an inverse operation. A hash-chained changelog (v2) records every change. | Design | Alternative Q (plain state with audit rows) rejected: no reproducible history. |
| Ballots, feedback and registration travel over the internet by HTTPS, never the venue network. | Author | Alternatives F and G rejected. |
| Online service: Cloudflare Workers + D1 + R2; Cloudflare Pages for each tournament's live site. | Design, accepted | Fits free tiers (section 13). Alternatives H, I, P rejected. Redis dropped for version 1. |
| Capacity target: 3 WUDC-size tournaments, or 15 of 100 teams, per day on the shared service. | Author (review pick A) | The first target did not fit the free plan. |
| Online data is never deleted. Closed tournaments move from D1 to R2. | Author | Alternative K rejected. Amendment 5 splits the R2 archive into small parts to fit the 10 ms CPU limit. |
| Private links: a lookup id plus a 128-bit secret in the URL fragment; one **encrypted round bundle** per round on the tournament's own CDN. | Author (2026-11-23) | The simpler "server looks it up" portal (Alternative U) was offered and rejected: the author chose to keep encrypted bundles. |
| Each tournament has its own service key, approved by the author. | Author | |
| No credential recovery bundle for promotion. | Author | Alternative L rejected. |
| Credentials live only in electron-main's secure storage. They never enter SQLite, handover files, the changelog, logs, extensions, or any RPC that returns them. | Design | Rule 5 in AGENTS.md. |
| Open registration first; invite-only later. | Author | Milestone M10. |

## Collaboration and roles

| Decision | By | Why |
|---|---|---|
| Several tab directors must be able to work at once. Roles are permission sets (RBAC). | Author | |
| Staff laptops join with an 8-digit code and six matching words, over the local network, with mutual TLS (amendment 7, section 4.1). | Design | Each side pins the other's certificate; the host approves each join. CPace/SPAKE2 pairing (Alternative R) was rejected: the JavaScript libraries are stale and unaudited. |
| Each device sees only its role's projection. Only tab-director laptops hold a full copy and can be promoted to host. | Design | Equity must never receive feedback, and so on. |
| Host failure: export to a file and import elsewhere, or promote a connected tab-director laptop. Offline promotion uses the host-number rule; the old host goes read-only and exports its divergent operations. | Author (review pick C) | Alternative T (Raft quorum) rejected. |
| Merge-based collaboration (CRDT) is not used. | Design | Alternative E. |

## Later additions (amendments)

| # | Date | What |
|---|---|---|
| 1 | 2026-11-23 | Permanent archive on GitHub Pages in the tournament's own public repository (section 10.1). Public material only; never force-pushed. |
| 2 | 2026-11-23 | Per-round ballot deadline (section 8.1). The service's clock decides. Late host entry needs `results.enter_late`. |
| 3 | 2026-11-23 | Every online feature optional and non-blocking (section 1.1). |
| 4 | 2026-11-23 | 1000-team benchmark level; QR-only ballot collection (8.2); bubble-sheet OMR ballots (8.3, milestone M11). |
| 5 | 2026-11-24 | R2 archive in small parts; inbox `scanned` position; larger default request share. |
| 6 | 2026-11-25 | Upload to Cloudflare Pages through its API instead of a bundled Wrangler. |
| 7 | 2026-11-25 | The collaboration wire protocol and how staff devices run (section 4.1). |
| 8 | 2026-12-09 | Guided workflow (section 11.1): grouped menu with round steps, linked pages, one Settings page, one Online page, releases in one place, the new-tournament wizard. Asked for because "the software doesn't feel procedural; lots of the settings are disconnected". |

## Desktop app decisions made while building

| Decision | By | Date |
|---|---|---|
| The git panel is VS Code's built-in Git extension in Theia's plugin host (`@theia/git` is deprecated). | Author (review pick B) | 2026-11-19 |
| The code editor is hidden unless **developer mode** is on (a per-laptop preference, `simpletab.developerMode`). Explorer, terminal and git panel stay. | Author | 2026-11-25 |
| AI agents work through the `simpletab` CLI from a staff laptop. Everything an AI does is a **proposal** that a person accepts or rejects. The app warns when a terminal is opened on the host. | Author | 2026-11-25 |
| Extensions come only from SimpleTab's curated list, checked by SHA-256. On a host laptop they load only in developer mode; staff devices may load them. No SimpleTab extension API. | Author | 2026-11-26 |
| Saved copies of the curated extensions for the checkpoint are fetched, not committed (`npm run fetch:extensions`). | Author chose saved copies; Claude kept them out of git (12.5 MB, one GPL file) | 2026-11-26 |
| Brand: the logo (blue slab, violet hexagon, violet rhombus), Inter, navy dark and light themes, tagline "Organize. Tabulate. Preserve." ([docs/brand](../brand/README.md)). | Author supplied the design system | 2026-11-25 |
| No Workspace Trust dialog. The loading and reload screens show only SimpleTab's branding, never Electron's or Theia's. | Author | 2026-12-09 |
| Creating a tournament saves every wizard choice **before** opening its folder, because opening a folder reloads the window. | Claude (bug found in the running app) | 2026-12-09 |
| The first release is an **alpha**, published as a GitHub pre-release. Demo videos are attached to the release as assets, not committed to the repository. | Author (Claude chose the tag name `v0.1.0-alpha.1`) | 2026-12-14 |
| AI apps connect through an MCP server in the CLI (`simpletab mcp`). It pairs with the AI role only, and every change is a proposal. | Author asked for the connector; Claude kept it to the existing proposal rule | 2026-12-23 |
| The projector follows the draw's release, not the public website setting. | Claude, on the author's request to fix it | 2026-12-23 |
| An online entry the rules refuse is set aside on the host with its reason, and the next entries continue. Temporary failures still stop the pull. | Claude (one refused check-in blocked every later ballot) | 2026-12-23 |
| Amendment 9 (design section 7.2) is approved: the online service corrections and the AI connector. | Author | 2026-12-23 |
| AI agents may also propose changes to teams, participants, motions, rooms and settings. | Author | 2026-12-23 |
| Still closed to AI: roles and permissions, adjudicator scores, recalculating stored ballots, check-ins, conflicts, rounds, links, devices. The host keeps fields the AI cannot see when it edits a whole record. | Claude (security and data loss) | 2026-12-23 |
| There is no default ballot service address; the host types it. | Claude (the key was being sent to an unregistered domain) | 2026-12-23 |

## Open questions (waiting for the author)

- Which tournament, and what date, will SimpleTab first be used for? This sets the cut line for the first release.
- Who is the second admin of the shared ballots service?
- Is "4 cores, 8 GB RAM, Windows 11" the minimum host laptop?
- Publishing `@simpletab/core` to npm (needs the author's npm account). Until then `simpletab-ballots` depends on it by file path.
