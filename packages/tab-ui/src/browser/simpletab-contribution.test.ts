import type { DeviceModeStatus, HostStatus } from "@simpletab/host/lib/common/host-protocol";
import { describe, expect, it, vi } from "vitest";
import { EXTENSIONS_LOADED_ERROR_PREFIX } from "./actions/extensions-actions";
import { t } from "./i18n";
import type { TournamentStoreSnapshot } from "./store/tournament-store";

vi.mock("@theia/core/lib/browser", () => ({
  AbstractViewContribution: class {},
  StatusBar: class {},
  StatusBarAlignment: { LEFT: 0, RIGHT: 1 },
  ViewContainer: class {},
}));
vi.mock("@theia/core/lib/common/message-service", () => ({
  MessageService: class {},
}));
vi.mock("./simpletab-status-widget", () => ({
  SimpleTabStatusWidget: { ID: "simpletab-status-widget" },
}));
vi.mock("./views/simpletab-nav-widget", () => ({
  SIMPLETAB_OPEN_ALLOCATION_COMMAND: "a",
  SIMPLETAB_OPEN_ASSISTANT_COMMAND: "b",
  SIMPLETAB_OPEN_BREAK_COMMAND: "c",
  SIMPLETAB_OPEN_CHANGELOG_COMMAND: "d",
  SIMPLETAB_OPEN_CHECKIN_COMMAND: "e",
  SIMPLETAB_OPEN_CREDENTIALS_COMMAND: "f",
  SIMPLETAB_OPEN_DEVICES_COMMAND: "g",
  SIMPLETAB_OPEN_DRAW_COMMAND: "h",
  SIMPLETAB_OPEN_EXTENSIONS_COMMAND: "i",
  SIMPLETAB_OPEN_FEEDBACK_COMMAND: "j",
  SIMPLETAB_OPEN_LINKS_COMMAND: "k",
  SIMPLETAB_OPEN_MOTIONS_COMMAND: "l",
  SIMPLETAB_OPEN_PARTICIPANTS_COMMAND: "m",
  SIMPLETAB_OPEN_PROJECTOR_CONTROL_COMMAND: "n",
  SIMPLETAB_OPEN_PROPOSALS_COMMAND: "o",
  SIMPLETAB_OPEN_RELEASES_COMMAND: "p",
  SIMPLETAB_OPEN_RESULTS_COMMAND: "q",
  SIMPLETAB_OPEN_SETUP_COMMAND: "r",
  SIMPLETAB_OPEN_STANDINGS_COMMAND: "s",
  SIMPLETAB_OPEN_STATUS_COMMAND: "t",
}));
vi.mock("./views/allocation-widget", () => ({ AllocationWidget: { ID: "1" } }));
vi.mock("./views/break-widget", () => ({ BreakWidget: { ID: "2" } }));
vi.mock("./views/changelog-widget", () => ({ ChangelogWidget: { ID: "3" } }));
vi.mock("./views/checkin-widget", () => ({ CheckinWidget: { ID: "4" } }));
vi.mock("./views/credentials-widget", () => ({ CredentialsWidget: { ID: "5" } }));
vi.mock("./views/draw-widget", () => ({ DrawWidget: { ID: "6" } }));
vi.mock("./views/extensions-widget", () => ({ ExtensionsWidget: { ID: "7" } }));
vi.mock("./views/feedback-widget", () => ({ FeedbackWidget: { ID: "8" } }));
vi.mock("./views/links-widget", () => ({ LinksWidget: { ID: "9" } }));
vi.mock("./views/motions-widget", () => ({ MotionsWidget: { ID: "10" } }));
vi.mock("./views/online-widget", () => ({ OnlineWidget: { ID: "11" } }));
vi.mock("./views/participants-widget", () => ({ ParticipantsWidget: { ID: "12" } }));
vi.mock("./views/projector-widget", () => ({ ProjectorControlWidget: { ID: "13" } }));
vi.mock("./views/releases-widget", () => ({ ReleasesWidget: { ID: "14" } }));
vi.mock("./views/proposals-widget", () => ({ ProposalsWidget: { ID: "15" } }));
vi.mock("./views/devices-widget", () => ({ DevicesWidget: { ID: "16" } }));
vi.mock("./views/assistant-widget", () => ({ AssistantWidget: { ID: "17" } }));
vi.mock("./views/results-widget", () => ({ ResultsWidget: { ID: "18" } }));
vi.mock("./views/settings-widget", () => ({ SettingsWidget: { ID: "19" } }));
vi.mock("./views/setup-widget", () => ({ SetupWidget: { ID: "20" } }));
vi.mock("./views/standings-widget", () => ({ StandingsWidget: { ID: "21" } }));
vi.mock("./workspace-tournament", () => ({
  WorkspaceTournamentFinder: class {},
}));

const { SimpleTabContribution } = await import("./simpletab-contribution");

const device: DeviceModeStatus = {
  connection: "connected",
  deviceId: "dev-1",
  hostAddress: "192.168.1.10:47820",
  deviceName: "Staff Laptop",
  roleId: "tab_director",
  roleName: "Tab director",
  queued: [],
  rejected: [],
  presence: [],
};

function setupContribution(options: {
  initialStatus: HostStatus;
  refreshError?: string | null;
  foundDbPath?: string | undefined;
  findError?: Error;
  openImpl?: (dbPath: string) => Promise<HostStatus>;
}) {
  let snapshot: TournamentStoreSnapshot = {
    status: options.initialStatus,
    state: null,
    loading: false,
    error: options.refreshError ?? null,
    lastEvent: null,
  };
  const openTournament = vi.fn(async (dbPath: string): Promise<HostStatus> => {
    if (options.openImpl) {
      const nextStatus = await options.openImpl(dbPath);
      snapshot = { ...snapshot, status: nextStatus, error: null };
      return nextStatus;
    }
    const nextStatus: HostStatus = { open: true, slug: "spring-open", locks: [] };
    snapshot = { ...snapshot, status: nextStatus, error: null };
    return nextStatus;
  });
  const store = {
    subscribe: vi.fn(() => () => undefined),
    getStatus: vi.fn(() => snapshot.status),
    getSnapshot: vi.fn(() => snapshot),
    refresh: vi.fn(async () => snapshot),
    openTournament,
    getDisplayState: vi.fn(async () => null),
  };
  const openStatusView = vi.fn(async () => undefined);
  const openSetupView = vi.fn(async () => undefined);
  const openPendingPage = vi.fn(async () => undefined);
  const findSingleTournamentDb = vi.fn(async () => {
    if (options.findError) {
      throw options.findError;
    }
    return options.foundDbPath;
  });
  const messageErrors: string[] = [];

  const contribution = new SimpleTabContribution();
  Object.assign(contribution, {
    store,
    containerContribution: { openView: vi.fn(async () => undefined) },
    setupContribution: { openView: openSetupView },
    statusBar: { setElement: vi.fn() },
    pageNavigator: { openPendingPage },
    workspaceTournamentFinder: { findSingleTournamentDb },
    messageService: {
      error: vi.fn((message: string) => {
        messageErrors.push(message);
        return Promise.resolve(undefined);
      }),
    },
    openView: openStatusView,
  });

  return {
    contribution,
    store,
    openTournament,
    openStatusView,
    openSetupView,
    openPendingPage,
    findSingleTournamentDb,
    messageErrors,
  };
}

describe("SimpleTabContribution start-up tournament reopen", () => {
  it("opens a single valid .simpletab.db in the workspace folder and opens Status + pending page", async () => {
    const dbPath = "/tournaments/spring-open/spring-open.simpletab.db";
    const ctx = setupContribution({
      initialStatus: { open: false, locks: [] },
      foundDbPath: dbPath,
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.findSingleTournamentDb).toHaveBeenCalledTimes(1);
    expect(ctx.openTournament).toHaveBeenCalledWith(dbPath);
    expect(ctx.openStatusView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(ctx.openPendingPage).toHaveBeenCalledTimes(1);
    expect(ctx.openSetupView).not.toHaveBeenCalled();
    expect(ctx.messageErrors).toEqual([]);
  });

  it("opens Setup when no single .simpletab.db is found", async () => {
    const ctx = setupContribution({
      initialStatus: { open: false, locks: [] },
      foundDbPath: undefined,
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.findSingleTournamentDb).toHaveBeenCalledTimes(1);
    expect(ctx.openTournament).not.toHaveBeenCalled();
    expect(ctx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(ctx.openStatusView).not.toHaveBeenCalled();
  });

  it("skips auto-open in device mode and opens Setup", async () => {
    const ctx = setupContribution({
      initialStatus: { open: false, locks: [], device },
      foundDbPath: "/tournaments/spring-open/spring-open.simpletab.db",
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.findSingleTournamentDb).not.toHaveBeenCalled();
    expect(ctx.openTournament).not.toHaveBeenCalled();
    expect(ctx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
  });

  it("skips auto-open when a tournament is already open and opens Status + pending page", async () => {
    const ctx = setupContribution({
      initialStatus: { open: true, slug: "already-open", locks: [] },
      foundDbPath: "/tournaments/other/other.simpletab.db",
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.findSingleTournamentDb).not.toHaveBeenCalled();
    expect(ctx.openTournament).not.toHaveBeenCalled();
    expect(ctx.openStatusView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(ctx.openPendingPage).toHaveBeenCalledTimes(1);
    expect(ctx.openSetupView).not.toHaveBeenCalled();
  });

  it("skips auto-open when store.refresh() failed", async () => {
    const ctx = setupContribution({
      initialStatus: { open: false, locks: [] },
      refreshError: "RPC unavailable",
      foundDbPath: "/tournaments/spring-open/spring-open.simpletab.db",
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.findSingleTournamentDb).not.toHaveBeenCalled();
    expect(ctx.openTournament).not.toHaveBeenCalled();
    expect(ctx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
  });

  it("continues to Setup and notifies non-blockingly when opening fails (including extensions-loaded refusal)", async () => {
    const extCtx = setupContribution({
      initialStatus: { open: false, locks: [] },
      foundDbPath: "/tournaments/spring-open/spring-open.simpletab.db",
      openImpl: async () => {
        throw new Error(`${EXTENSIONS_LOADED_ERROR_PREFIX}ext-1). Restart SimpleTab.`);
      },
    });

    await extCtx.contribution.onDidInitializeLayout();

    expect(extCtx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(extCtx.openStatusView).not.toHaveBeenCalled();
    expect(extCtx.messageErrors).toEqual([
      t("setup.reopenFailed", { message: t("extensions.refusedToHost") }),
    ]);

    const genericCtx = setupContribution({
      initialStatus: { open: false, locks: [] },
      foundDbPath: "/tournaments/spring-open/spring-open.simpletab.db",
      openImpl: async () => {
        throw new Error("Database file is corrupt");
      },
    });

    await genericCtx.contribution.onDidInitializeLayout();

    expect(genericCtx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(genericCtx.messageErrors).toEqual([
      t("setup.reopenFailed", { message: "Database file is corrupt" }),
    ]);
  });

  it("continues to Setup without crashing if listing the workspace throws", async () => {
    const ctx = setupContribution({
      initialStatus: { open: false, locks: [] },
      findError: new Error("Permission denied"),
    });

    await ctx.contribution.onDidInitializeLayout();

    expect(ctx.openTournament).not.toHaveBeenCalled();
    expect(ctx.openSetupView).toHaveBeenCalledWith({ activate: true, reveal: true });
    expect(ctx.messageErrors).toEqual([]);
  });
});
