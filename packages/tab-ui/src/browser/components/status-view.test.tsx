import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import {
  DEFAULT_ONLINE_SETTINGS,
  type ArchiveStatus,
  type HostStatus,
  type ProjectedState,
  type PublishStatus,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "react";
import type { ActionRunner } from "../actions/action";
import {
  createDemoTournamentAction,
  dismissSetAsideAction,
  pullNowAction,
  retrySetAsideAction,
  runFullCheckAction,
} from "../actions/status-actions";
import { t } from "../i18n";
import { describeDevices, formatStatusBarText, StatusView } from "./status-view";

interface RunCall {
  id: string;
  args: unknown;
}

function makeRunner(): { run: ActionRunner; calls: RunCall[] } {
  const calls: RunCall[] = [];
  const run = vi.fn(async (action: { id: string }, args: unknown) => {
    calls.push({ id: action.id, args });
    return { ok: true };
  });
  return { run: run as unknown as ActionRunner, calls };
}

function makeStatusState(): ProjectedState {
  return {
    seq: 12,
    roleId: "host_owner",
    permissions: BUILT_IN_ROLES.host_owner.permissions,
    versions: {},
    tournament: {
      id: "t-1",
      name: "Status Test",
      shortName: "ST",
      slug: "status-test",
      format: "bp",
      active: true,
      ownerId: "host-owner",
      admins: { "host-owner": true },
      preferences: {
        teamsInDebate: 4,
        substantiveSpeakers: 2,
        replyScoresEnabled: false,
        minSpeakerScore: 50,
        maxSpeakerScore: 100,
        stepSpeakerScore: 1,
        minReplyScore: 25,
        maxReplyScore: 50,
        drawRule: "power_paired",
        sideAllocationRule: "balanced",
        ballotDoubleEntry: false,
        publicDraw: true,
        publicResults: true,
        publicStandings: true,
        publicMotions: true,
        feedbackEnabled: false,
        feedbackMinScore: 1,
        feedbackMaxScore: 5,
      },
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    },
    rounds: [
      {
        id: "r1",
        tournamentId: "t-1",
        seq: 1,
        name: "Round 1",
        abbreviation: "R1",
        stage: "preliminary",
        drawType: "random",
        drawStatus: "released",
        feedbackWeight: 1,
        silent: false,
        motionsReleased: false,
        resultsReleased: false,
        completed: false,
        createdAt: "2026-10-01T00:00:00.000Z",
        simpletab: {
          ballotDeadline: "2026-11-24T14:00:00.000Z",
          timeZone: "UTC",
        },
      },
    ],
    teams: [],
    adjudicators: [],
    institutions: [],
    venues: [],
    debates: [
      {
        id: "d1",
        tournamentId: "t-1",
        roundId: "r1",
        roundSeq: 1,
        bracket: 0,
        roomRank: 1,
        importance: 1,
        sidesConfirmed: true,
        flags: [],
        venueName: "Room Alpha",
        teams: {} as ProjectedState["debates"][number]["teams"],
        adjudicators: { panellistIds: [], panellistNames: [], traineeIds: [], traineeNames: [] },
        resultStatus: "none",
      },
      {
        id: "d2",
        tournamentId: "t-1",
        roundId: "r1",
        roundSeq: 1,
        bracket: 0,
        roomRank: 2,
        importance: 1,
        sidesConfirmed: true,
        flags: [],
        venueName: "Room Beta",
        teams: {} as ProjectedState["debates"][number]["teams"],
        adjudicators: { panellistIds: [], panellistNames: [], traineeIds: [], traineeNames: [] },
        resultStatus: "none",
      },
      {
        id: "d3",
        tournamentId: "t-1",
        roundId: "r1",
        roundSeq: 1,
        bracket: 0,
        roomRank: 3,
        importance: 1,
        sidesConfirmed: true,
        flags: [],
        venueName: "Room Gamma",
        teams: {} as ProjectedState["debates"][number]["teams"],
        adjudicators: { panellistIds: [], panellistNames: [], traineeIds: [], traineeNames: [] },
        resultStatus: "none",
      },
    ],
    motions: [],
    ballots: [
      {
        id: "b1",
        tournamentId: "t-1",
        debateId: "d1",
        roundId: "r1",
        version: 1,
        submitterType: "tabroom",
        timestamp: "2026-11-24T04:00:00.000Z",
        confirmed: true,
        discarded: false,
        teamScores: {} as ProjectedState["ballots"][number]["teamScores"],
        speakerScores: {} as ProjectedState["ballots"][number]["speakerScores"],
      },
      {
        id: "b2",
        tournamentId: "t-1",
        debateId: "d2",
        roundId: "r1",
        version: 1,
        submitterType: "tabroom",
        timestamp: "2026-11-24T04:05:00.000Z",
        confirmed: false,
        discarded: false,
        teamScores: {} as ProjectedState["ballots"][number]["teamScores"],
        speakerScores: {} as ProjectedState["ballots"][number]["speakerScores"],
      },
    ],
    feedback: [],
    breakCategories: [],
  };
}

describe("StatusView & formatStatusBarText", () => {
  it("formats status bar text for closed, integrity ok, integrity failed, and online paused", () => {
    expect(formatStatusBarText({ open: false, locks: [] })).toBe(
      "SimpleTab: no tournament · Offline",
    );

    expect(
      formatStatusBarText({
        open: true,
        slug: "wudc",
        headSeq: 42,
        integrityOk: true,
        canSync: true,
        locks: [],
        onlineSettings: { ...DEFAULT_ONLINE_SETTINGS },
      }),
    ).toBe("SimpleTab: wudc · seq 42 · Integrity OK · Online: Off");

    expect(
      formatStatusBarText({
        open: true,
        slug: "wudc",
        headSeq: 42,
        integrityOk: false,
        canSync: false,
        locks: [],
        onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
      }),
    ).toBe("SimpleTab: wudc · seq 42 · Integrity failed · Online: Paused");
  });

  it("shows loaded extensions in the status grid when there are any", () => {
    const { run } = makeRunner();
    const status: HostStatus = {
      open: true,
      locks: [],
      extensionsLoaded: ["Example extension", "Another extension"],
    };
    const { rerender } = render(
      <StatusView
        status={status}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => status)}
        run={run}
      />,
    );
    expect(screen.getByText(t("extensions.statusLoaded"))).toBeTruthy();
    expect(screen.getByText("Example extension, Another extension")).toBeTruthy();

    rerender(
      <StatusView
        status={{ open: true, locks: [], extensionsLoaded: [] }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => status)}
        run={run}
      />,
    );
    expect(screen.queryByText(t("extensions.statusLoaded"))).toBeNull();
  });

  it("renders integrity labels, full-check button, online add-ons, and ballots-in counts per room", async () => {
    const baseStatus: HostStatus = {
      open: true,
      slug: "status-test",
      headSeq: 12,
      integrityOk: true,
      canSync: true,
      locks: [],
      fastCheck: { ok: true },
      hostNumber: 2,
      queuedOps: 0,
      onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
    };

    const { run, calls } = makeRunner();

    const { rerender } = render(
      <StatusView
        status={baseStatus}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
      />,
    );

    expect(screen.getByText("Tournament open")).toBeTruthy();
    expect(screen.getByText("Verified (OK)")).toBeTruthy();
    expect(screen.getByText("Not run yet")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("None connected. Pair a laptop from the Devices page.")).toBeTruthy();
    expect(screen.getAllByText("Not checked — offline")).toHaveLength(2);
    expect(screen.getAllByText("Never")).toHaveLength(3);
    expect(screen.getByText("Paused: Switched off")).toBeTruthy();
    expect(screen.getAllByText("Off").length).toBeGreaterThanOrEqual(3);

    expect(
      screen.getByText("Round 1: Confirmed 1 / 3 · Entered 2 / 3"),
    ).toBeTruthy();
    expect(screen.getByText("Room Alpha")).toBeTruthy();
    expect(screen.getByText("Confirmed")).toBeTruthy();
    expect(screen.getByText("Room Beta")).toBeTruthy();
    expect(screen.getByText("Entered (unconfirmed)")).toBeTruthy();
    expect(screen.getByText("Room Gamma")).toBeTruthy();
    expect(screen.getByText("Missing")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run full check" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        id: runFullCheckAction.id,
        args: {},
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Create demo tournament" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        id: createDemoTournamentAction.id,
        args: { directory: "" },
      });
    });

    // Integrity failed state renders explicit failure label
    rerender(
      <StatusView
        status={{
          ...baseStatus,
          integrityOk: false,
          canSync: false,
          fastCheck: {
            ok: false,
            stage: "changelog",
            seq: 4,
            reason: "Hash mismatch at seq 4",
          },
          fullCheck: {
            ok: false,
            stage: "replay",
            seq: 4,
            reason: "Replay diverged",
            checkedAt: "2026-11-24T05:01:00.000Z",
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
      />,
    );

    expect(screen.getByText("Failed: Hash mismatch at seq 4")).toBeTruthy();
    expect(
      screen.getByText("Failed at 2026-11-24T05:01:00.000Z: Replay diverged"),
    ).toBeTruthy();
    expect(screen.getByText("Sync blocked")).toBeTruthy();
    expect(screen.getByText("Paused: Integrity check failed")).toBeTruthy();
  });

  it("displays live syncStatus timestamps, clock skew, shareLeft, HOST_STALE pause reason, and Pull now", async () => {
    expect(
      formatStatusBarText({
        open: true,
        slug: "wudc",
        headSeq: 42,
        integrityOk: true,
        canSync: true,
        locks: [],
        onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
        syncStatus: {
          enabled: true,
          active: true,
          hostNumber: 2,
          ackedThrough: 19,
          consecutiveFailures: 0,
        },
      }),
    ).toBe("SimpleTab: wudc · seq 42 · Integrity OK · Online: OK");

    const { run, calls } = makeRunner();

    const { rerender } = render(
      <StatusView
        status={{
          open: true,
          slug: "status-test",
          headSeq: 12,
          integrityOk: true,
          canSync: true,
          locks: [],
          hostNumber: 2,
          onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
          syncStatus: {
            enabled: true,
            active: true,
            hostNumber: 2,
            ackedThrough: 19,
            lastPushAt: "2026-11-24T08:01:00.000Z",
            lastPullAt: "2026-11-24T08:02:00.000Z",
            lastAckAt: "2026-11-24T08:03:00.000Z",
            lastPublishAt: "2026-11-24T08:04:00.000Z",
            shareLeft: 412,
            clockSkewMs: 150_000,
            clockSkewWarning: true,
            consecutiveFailures: 0,
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => undefined)}
        run={run}
        canPullNow
      />,
    );

    expect(screen.getByText("2026-11-24T08:01:00.000Z")).toBeTruthy();
    expect(screen.getByText("2026-11-24T08:02:00.000Z")).toBeTruthy();
    expect(screen.getByText("through 19 at 2026-11-24T08:03:00.000Z")).toBeTruthy();
    expect(screen.getByText("2026-11-24T08:04:00.000Z")).toBeTruthy();
    expect(screen.getByText("412")).toBeTruthy();
    expect(screen.getByText("+150s — clock skew warning (exceeds 120s)")).toBeTruthy();
    expect(screen.getByText("OK")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pull now" }));
    await waitFor(() => {
      expect(calls).toContainEqual({ id: pullNowAction.id, args: {} });
    });

    rerender(
      <StatusView
        status={{
          open: true,
          slug: "status-test",
          headSeq: 12,
          integrityOk: true,
          canSync: true,
          locks: [],
          hostNumber: 2,
          onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
          syncStatus: {
            enabled: true,
            active: false,
            pausedReason: "HOST_STALE",
            hostNumber: 2,
            storedHostNumber: 4,
            ackedThrough: 19,
            consecutiveFailures: 0,
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => undefined)}
        run={run}
        canPullNow
      />,
    );

    expect(
      screen.getByText("Paused: This host is behind another host (HOST_STALE)"),
    ).toBeTruthy();

    rerender(
      <StatusView
        status={{
          open: true,
          slug: "status-test",
          headSeq: 12,
          integrityOk: true,
          canSync: true,
          locks: [],
          hostNumber: 2,
          onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
          syncStatus: {
            enabled: true,
            active: false,
            pausedReason: "NO_SERVICE_URL",
            hostNumber: 2,
            ackedThrough: 19,
            consecutiveFailures: 0,
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => undefined)}
        run={run}
        canPullNow
      />,
    );

    expect(
      screen.getByText("Paused: Ballot service address not configured"),
    ).toBeTruthy();
  });

  it("shows truthful add-on states for ballot portal OFF, live public site, GitHub archive, and online registration", async () => {
    const { run } = makeRunner();
    const baseStatus: HostStatus = {
      open: true,
      slug: "status-test",
      headSeq: 12,
      integrityOk: true,
      canSync: true,
      locks: [],
      onlineSettings: {
        ...DEFAULT_ONLINE_SETTINGS,
        ballotPortal: true,
        livePublicSite: true,
        githubArchive: true,
        onlineRegistration: true,
      },
      syncStatus: {
        enabled: false,
        active: false,
        pausedReason: "OFF",
        hostNumber: 1,
        ackedThrough: 0,
        consecutiveFailures: 0,
      },
    };

    const { rerender } = render(
      <StatusView
        status={baseStatus}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
        loadPublishStatus={async () => ({
          state: "not_configured",
          reason: "Set the Cloudflare account id and Pages project.",
        })}
        loadArchiveStatus={async () => ({
          state: "not_configured",
          reason: "Add a GitHub token in Credentials.",
        })}
      />,
    );

    expect(screen.getByText("Paused: Switched off")).toBeTruthy();
    expect(screen.getByText("Online registration is not available yet")).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getByText(
          "Not configured: Set the Cloudflare account id and Pages project.",
        ),
      ).toBeTruthy();
      expect(
        screen.getByText("Not configured: Add a GitHub token in Credentials."),
      ).toBeTruthy();
    });

    // Done states show active and timestamp
    rerender(
      <StatusView
        status={{
          ...baseStatus,
          syncStatus: {
            enabled: true,
            active: false,
            pausedReason: "NO_KEY",
            hostNumber: 1,
            ackedThrough: 0,
            consecutiveFailures: 0,
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
        loadPublishStatus={async () => ({
          state: "done",
          at: "2026-11-24T10:00:00.000Z",
          url: "https://wudc2027.pages.dev/",
        })}
        loadArchiveStatus={async () => ({
          state: "done",
          at: "2026-11-24T10:05:00.000Z",
          commitSha: "abc1234",
        })}
      />,
    );

    expect(screen.getByText("Paused: Tournament key not set")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/^OK — published \(/)).toBeTruthy();
      expect(screen.getByText(/^OK — archived \(/)).toBeTruthy();
    });
    expect(
      screen.getByText("Live public site").closest("tr")?.getAttribute("data-active"),
    ).toBe("true");
    expect(
      screen.getByText("GitHub archive").closest("tr")?.getAttribute("data-active"),
    ).toBe("true");

    // Failed and idle states
    rerender(
      <StatusView
        status={baseStatus}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
        loadPublishStatus={async () => ({
          state: "failed",
          reason: "Cloudflare rejected the upload.",
        })}
        loadArchiveStatus={async () => ({ state: "idle" })}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Failed: Cloudflare rejected the upload."),
      ).toBeTruthy();
      expect(screen.getByText("Not archived yet")).toBeTruthy();
    });

    // Live site idle & archive failed
    rerender(
      <StatusView
        status={baseStatus}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => baseStatus)}
        run={run}
        loadPublishStatus={async () => ({ state: "idle" })}
        loadArchiveStatus={async () => ({
          state: "failed",
          reason: "The archive repository must be public.",
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Not published yet")).toBeTruthy();
      expect(
        screen.getByText("Failed: The archive repository must be public."),
      ).toBeTruthy();
    });
  });

  it("handles slow and failed publish/archive status calls without breaking the page", async () => {
    const { run } = makeRunner();
    let resolvePublish: (s: PublishStatus) => void = () => undefined;
    const slowPublish = vi.fn(
      () =>
        new Promise<PublishStatus>((resolve) => {
          resolvePublish = resolve;
        }),
    );
    const failingArchive = vi.fn(async (): Promise<ArchiveStatus> => {
      throw new Error("IPC timeout");
    });

    const status: HostStatus = {
      open: true,
      slug: "status-test",
      headSeq: 12,
      integrityOk: true,
      canSync: true,
      locks: [],
      onlineSettings: {
        ...DEFAULT_ONLINE_SETTINGS,
        livePublicSite: true,
        githubArchive: true,
      },
    };

    render(
      <StatusView
        status={status}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={vi.fn(async () => status)}
        run={run}
        loadPublishStatus={slowPublish}
        loadArchiveStatus={failingArchive}
      />,
    );

    // Slow publish status shows Checking… immediately and page stays usable
    expect(screen.getByText("Tournament open")).toBeTruthy();
    expect(screen.getAllByText("Checking…").length).toBeGreaterThanOrEqual(1);

    // Failed archive status shows error in its row without crashing
    await waitFor(() => {
      expect(screen.getByText("Status check failed: IPC timeout")).toBeTruthy();
    });
    expect(screen.getByText("Checking…")).toBeTruthy();

    await act(async () => {
      resolvePublish({ state: "idle" });
    });
    await waitFor(() => {
      expect(screen.getByText("Not published yet")).toBeTruthy();
    });
  });

  it("shows stuck sync and set-aside entries with retry and confirmed dismiss actions", async () => {
    const { run, calls } = makeRunner();
    const onRefresh = vi.fn(async () => undefined);
    render(
      <StatusView
        status={{
          open: true,
          locks: [],
          syncStatus: {
            enabled: true,
            active: true,
            hostNumber: 1,
            ackedThrough: 10,
            consecutiveFailures: 0,
            stuckOn: {
              rowid: 11,
              submissionId: "sub-stuck",
              code: "LOCKED",
              errors: ["A tournament operation is holding a lock."],
            },
            setAsideCount: 1,
            setAsideSubmissions: [
              {
                submissionId: "sub-refused",
                type: "checkin",
                roundId: "r1",
                participantName: "Wing Judge",
                receivedAt: "2026-11-24T11:30:00.000Z",
                reasons: ["Self check-in is not enabled."],
              },
            ],
          },
        }}
        state={makeStatusState()}
        loading={false}
        error={null}
        onRefresh={onRefresh}
        run={run}
        confirmDismissSetAside={() => true}
      />,
    );

    expect(screen.getByText(/Online sync is stuck at submission sub-stuck/)).toBeTruthy();
    expect(screen.getByText(/Set-aside online submissions \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Wing Judge/)).toBeTruthy();
    expect(screen.getByText(/Self check-in is not enabled/)).toBeTruthy();
    expect(screen.getByText(/Type: Check-in · Round: Round 1 ·/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        id: retrySetAsideAction.id,
        args: { submissionId: "sub-refused" },
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        id: dismissSetAsideAction.id,
        args: { submissionId: "sub-refused" },
      });
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });
});

describe("describeDevices", () => {
  it("lists connected staff laptops, or this laptop's host on a device", () => {
    expect(describeDevices({ open: true, locks: [] })).toBe(t("status.devicesNone"));
    expect(
      describeDevices({
        open: true,
        locks: [],
        presence: [
          { deviceId: "host", name: "Host", roleId: "host_owner", since: "2026-12-09T00:00:00.000Z" },
          { deviceId: "d1", name: "Rafi", roleId: "tab_staff", since: "2026-12-09T00:00:00.000Z" },
        ],
      }),
    ).toBe(t("status.devicesConnected", { count: 1, names: "Rafi" }));
  });
});
