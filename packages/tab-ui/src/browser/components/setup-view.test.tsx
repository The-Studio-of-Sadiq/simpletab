import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActionResult, ActionRunner } from "../actions/action";
import { restartSimpleTabAction } from "../actions/extensions-actions";
import {
  createTournamentAction,
  openTournamentAction,
} from "../actions/setup-actions";
import { t } from "../i18n";
import { SetupView } from "./setup-view";

interface RunCall {
  id: string;
  args: unknown;
}

function runnerFor(result: ActionResult): { run: ActionRunner; calls: RunCall[] } {
  const calls: RunCall[] = [];
  const run = (async (action: { id: string }, args: unknown) => {
    calls.push({ id: action.id, args });
    return action.id === restartSimpleTabAction.id ? { ok: true } : result;
  }) as unknown as ActionRunner;
  return { run, calls };
}

const refused = (): ActionResult => ({
  ok: false,
  code: "INVALID",
  errors: [t("extensions.refusedToHost")],
});

describe("SetupView extensions hosting guard", () => {
  it("warns when extensions are loaded on a laptop that becomes the host", async () => {
    const status: HostStatus = {
      open: true,
      locks: [],
      extensionsLoaded: ["Example extension"],
    };
    const { run, calls } = runnerFor({ ok: true });
    render(<SetupView state={null} status={status} run={run} />);
    expect(screen.getByText(t("extensions.hostWarning"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("extensions.restart") }));
    await waitFor(() =>
      expect(calls).toContainEqual({ id: restartSimpleTabAction.id, args: {} }),
    );
  });

  it("shows the translated refusal and a Restart button when creating is refused", async () => {
    const { run, calls } = runnerFor(refused());
    render(
      <SetupView
        state={null}
        status={{ open: false, locks: [] }}
        run={run}
      />,
    );
    fireEvent.change(screen.getByLabelText(t("setup.nameLabel")), {
      target: { value: "Example" },
    });
    fireEvent.click(screen.getByRole("button", { name: t("setup.createButton") }));
    await waitFor(() =>
      expect(calls.some((call) => call.id === createTournamentAction.id)).toBe(true),
    );
    expect(screen.getByText(t("extensions.refusedToHost"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("extensions.restart") }));
    await waitFor(() =>
      expect(calls).toContainEqual({ id: restartSimpleTabAction.id, args: {} }),
    );
  });

  it("shows the translated refusal and a Restart button when opening is refused", async () => {
    const { run, calls } = runnerFor(refused());
    render(
      <SetupView
        state={null}
        status={{ open: false, locks: [] }}
        run={run}
        onPickDbFile={async () => "/tmp/example.db"}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: t("setup.openExisting") }));
    await waitFor(() =>
      expect(calls.some((call) => call.id === openTournamentAction.id)).toBe(true),
    );
    expect(screen.getByText(t("extensions.refusedToHost"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("extensions.restart") }));
    await waitFor(() =>
      expect(calls).toContainEqual({ id: restartSimpleTabAction.id, args: {} }),
    );
  });

  it("keeps only create/open on Setup and removes the settings form and primary break size", () => {
    const state = {
      seq: 1,
      roleId: "host_owner",
      permissions: BUILT_IN_ROLES.host_owner.permissions,
      versions: {},
      tournament: {
        id: "t-1",
        name: "Setup Open",
        slug: "setup-open",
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
    } as unknown as ProjectedState;
    const { run } = runnerFor({ ok: true });
    render(<SetupView state={state} status={{ open: true, locks: [] }} run={run} />);

    expect(screen.getByRole("button", { name: t("setup.createButton") })).toBeTruthy();
    expect(screen.getByRole("button", { name: t("setup.openExisting") })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: t("setup.settingsSectionTitle") })).toBeNull();
    expect(screen.queryByLabelText(t("setup.breakSizeLabel"))).toBeNull();
  });
});
