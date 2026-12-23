import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BUILT_IN_ROLES, type Permission } from "@simpletab/core/permissions";
import {
  DEFAULT_ONLINE_SETTINGS,
  type ArchiveStatus,
  type HostStatus,
  type OnlineSettings,
  type ProjectedState,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActionRunner } from "../actions/action";
import {
  closeOnlineBallotsAction,
  normalizeOnlinePatch,
  updateOnlineSettingsAction,
  type CredentialActionResult,
  type UpdateOnlineSettingsArgs,
} from "../actions/credentials-actions";
import {
  archiveNowAction,
  setArchiveMirrorAction,
} from "../actions/releases-actions";
import { t } from "../i18n";
import { OnlineView } from "./online-view";

function makeState(
  permissions: readonly Permission[] = BUILT_IN_ROLES.host_owner.permissions,
): ProjectedState {
  return {
    seq: 5,
    roleId: "host_owner",
    permissions: [...permissions],
    versions: { "tournament:t-1": 1 },
    tournament: {
      id: "t-1",
      name: "Online Test",
      shortName: "OT",
      slug: "online-test",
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
    rounds: [],
    teams: [],
    adjudicators: [],
    institutions: [],
    venues: [],
    debates: [],
    motions: [],
    ballots: [],
    feedback: [],
    breakCategories: [],
  };
}

function makeStatus(
  onlineSettings: OnlineSettings = { ...DEFAULT_ONLINE_SETTINGS },
  open = true,
): HostStatus {
  return {
    open,
    slug: "online-test",
    headSeq: 5,
    integrityOk: true,
    canSync: true,
    locks: [],
    onlineSettings,
  };
}

function onlineRunner(handlers: {
  update?: (patch: Partial<OnlineSettings>) => void;
  setMirror?: (on: boolean) => void;
  archiveNow?: () => ArchiveStatus;
  closeOnline?: () => CredentialActionResult;
}): ActionRunner {
  return (async (action: { id: string }, args: unknown) => {
    if (action.id === updateOnlineSettingsAction.id) {
      const { patch } = args as UpdateOnlineSettingsArgs;
      const normalized = normalizeOnlinePatch(patch);
      if (normalized.errorKey !== undefined || normalized.patch === undefined) {
        return {
          ok: false,
          errors: [t(normalized.errorKey ?? "credentials.validationEmpty")],
        };
      }
      handlers.update?.(normalized.patch);
      return {
        ok: true,
        status: [],
        onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ...normalized.patch },
      };
    }
    if (action.id === closeOnlineBallotsAction.id) {
      return (
        handlers.closeOnline?.() ?? {
          ok: true,
          status: [],
          closedAt: "2026-10-01T20:00:00.000Z",
          onlineSettings: {
            ...DEFAULT_ONLINE_SETTINGS,
            ballotPortal: false,
            closedAt: "2026-10-01T20:00:00.000Z",
          },
        }
      );
    }
    if (action.id === setArchiveMirrorAction.id) {
      handlers.setMirror?.((args as { on: boolean }).on);
      return { ok: true };
    }
    if (action.id === archiveNowAction.id) {
      const status = handlers.archiveNow?.() ?? { state: "idle" as const };
      return { ok: true, status };
    }
    throw new Error(`Unexpected action ${action.id}`);
  }) as ActionRunner;
}

describe("OnlineView", () => {
  it("persists add-on switches, collection mode, trust toggle, and validates/saves host fields", async () => {
    const patches: Partial<OnlineSettings>[] = [];
    let currentOnline: OnlineSettings = { ...DEFAULT_ONLINE_SETTINGS };

    const Harness: React.FC = () => {
      const [statusState, setStatusState] = React.useState(() => makeStatus(currentOnline));
      return (
        <OnlineView
          state={makeState()}
          status={statusState}
          run={onlineRunner({
            update: (patch) => {
              patches.push(patch);
              currentOnline = { ...currentOnline, ...patch };
              setStatusState(makeStatus(currentOnline));
            },
          })}
        />
      );
    };

    render(<Harness />);

    const portalCheckbox = screen.getByLabelText(/Private ballot portal/i) as HTMLInputElement;
    expect(portalCheckbox.checked).toBe(false);
    fireEvent.click(portalCheckbox);
    await waitFor(() => {
      expect(patches).toContainEqual({ ballotPortal: true });
      expect(portalCheckbox.checked).toBe(true);
    });

    fireEvent.change(screen.getByLabelText("How adjudicators send ballots"), {
      target: { value: "qr_only" },
    });
    await waitFor(() => {
      expect(patches).toContainEqual({ ballotCollection: "qr_only" });
    });

    fireEvent.click(screen.getByLabelText(/Trust signed ballots/i));
    await waitFor(() => {
      expect(patches).toContainEqual({ trustSignedBallots: true });
    });

    const cdnInput = screen.getByLabelText("Public site host name") as HTMLInputElement;
    fireEvent.change(cdnInput, { target: { value: "https://bad.example/path" } });
    fireEvent.click(screen.getByRole("button", { name: "Save host name" }));
    await waitFor(() => {
      expect(screen.getByText(/Enter a valid bare hostname/i)).toBeTruthy();
    });

    fireEvent.change(cdnInput, { target: { value: "wudc2027.pages.dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Save host name" }));
    await waitFor(() => {
      expect(patches).toContainEqual({ cdnHost: "wudc2027.pages.dev" });
    });

    const ballotsOriginInput = screen.getByLabelText("Ballot service address") as HTMLInputElement;
    expect(screen.getByText(/Changing this while a tournament key is stored/i)).toBeTruthy();

    fireEvent.change(ballotsOriginInput, { target: { value: "http://ballots.example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Save service address" }));
    await waitFor(() => {
      expect(screen.getByText(/Enter a valid https:\/\/ origin/i)).toBeTruthy();
    });

    fireEvent.change(ballotsOriginInput, { target: { value: "https://ballots.example.org/path" } });
    fireEvent.click(screen.getByRole("button", { name: "Save service address" }));
    await waitFor(() => {
      expect(patches).toContainEqual({ ballotsOrigin: "https://ballots.example.org" });
    });

    fireEvent.change(ballotsOriginInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save service address" }));
    await waitFor(() => {
      expect(patches).toContainEqual({ ballotsOrigin: "" });
    });

    fireEvent.change(screen.getByLabelText("Cloudflare account id"), {
      target: { value: "0123456789abcdef0123456789abcdef" },
    });
    fireEvent.change(screen.getByLabelText("Cloudflare Pages project"), {
      target: { value: "wudc2027" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Pages settings" }));
    await waitFor(() => {
      expect(patches).toContainEqual({
        cloudflareAccountId: "0123456789abcdef0123456789abcdef",
        pagesProject: "wudc2027",
      });
    });

    fireEvent.change(screen.getByLabelText("Archive repository on GitHub"), {
      target: { value: "debate-society/wudc2027-archive" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save repository" }));
    await waitFor(() => {
      expect(patches).toContainEqual({
        githubRepo: "debate-society/wudc2027-archive",
      });
    });
  });

  it("renders the archive panel and supports mirror toggle and Archive to GitHub", async () => {
    const mirrorCalls: boolean[] = [];
    const loadArchiveStatus = vi.fn(
      async (): Promise<ArchiveStatus> => ({
        state: "done",
        at: "2026-10-01T10:00:00.000Z",
        url: "https://github.com/debate-society/wudc2027-archive",
      }),
    );

    const { rerender } = render(
      <OnlineView
        state={makeState()}
        status={makeStatus({ ...DEFAULT_ONLINE_SETTINGS, githubArchive: false })}
        loadArchiveStatus={loadArchiveStatus}
        run={onlineRunner({})}
      />,
    );
    expect(screen.getByText(/The GitHub archive is off/)).toBeTruthy();

    rerender(
      <OnlineView
        state={makeState()}
        status={makeStatus({
          ...DEFAULT_ONLINE_SETTINGS,
          githubArchive: true,
          githubRepo: "debate-society/wudc2027-archive",
        })}
        loadArchiveStatus={loadArchiveStatus}
        run={onlineRunner({
          setMirror: (on) => mirrorCalls.push(on),
          archiveNow: () => ({
            state: "done",
            at: "2026-10-01T11:00:00.000Z",
            url: "https://github.com/debate-society/wudc2027-archive",
          }),
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Archive to GitHub")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Mirror every publish to the archive/i }));
    await waitFor(() => {
      expect(mirrorCalls).toEqual([true]);
    });
  });

  it("shows empty state linking to Setup when no tournament is open, and restricts access without permission", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <OnlineView
        state={null}
        status={makeStatus(DEFAULT_ONLINE_SETTINGS, false)}
        onNavigate={onNavigate}
        run={onlineRunner({})}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("common.createOrOpenTournament") }));
    expect(onNavigate).toHaveBeenCalledWith("setup");

    rerender(
      <OnlineView
        state={makeState(["draw.generate"])}
        status={makeStatus()}
        run={onlineRunner({})}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("Host owner only");
  });

  it("closes online ballots behind confirmation, shows failure reasons, and disables portal after close", async () => {
    const confirmCloseOnline = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(true);
    let closeCalls = 0;
    let currentOnline: OnlineSettings = { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true };

    const Harness: React.FC<{ shouldFail?: boolean }> = ({ shouldFail = false }) => {
      const [statusState, setStatusState] = React.useState(() => makeStatus(currentOnline));
      return (
        <OnlineView
          state={makeState()}
          status={statusState}
          confirmCloseOnline={confirmCloseOnline}
          run={onlineRunner({
            closeOnline: () => {
              closeCalls += 1;
              if (shouldFail) {
                return {
                  ok: false,
                  errors: ["Cannot close online ballots because the final pull failed (Offline). Submissions stay in the service."],
                };
              }
              currentOnline = {
                ...currentOnline,
                ballotPortal: false,
                closedAt: "2026-10-01T20:00:00.000Z",
              };
              setStatusState(makeStatus(currentOnline));
              return {
                ok: true,
                status: [],
                closedAt: "2026-10-01T20:00:00.000Z",
                onlineSettings: currentOnline,
              };
            },
          })}
        />
      );
    };

    const { rerender } = render(<Harness shouldFail />);
    const closeBtn = screen.getByRole("button", {
      name: "Close online ballots for this tournament",
    }) as HTMLButtonElement;

    // Declining confirmation does nothing
    fireEvent.click(closeBtn);
    expect(confirmCloseOnline).toHaveBeenCalledTimes(1);
    expect(closeCalls).toBe(0);

    // Confirming when pull/close fails shows the error and keeps portal enabled
    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("final pull failed");
    });
    expect(closeCalls).toBe(1);

    // Confirming when close succeeds records closedAt, shows status, and disables portal & button
    rerender(<Harness shouldFail={false} />);
    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(
        screen.getAllByText("Closed online at 2026-10-01T20:00:00.000Z").length,
      ).toBeGreaterThanOrEqual(1);
    });
    expect(closeBtn.disabled).toBe(true);
    expect((screen.getByLabelText(/Private ballot portal/i) as HTMLInputElement).disabled).toBe(true);
  });
});
