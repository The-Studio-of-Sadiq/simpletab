import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActionResult, ActionRunner } from "../actions/action";
import { restartSimpleTabAction } from "../actions/extensions-actions";
import { createTournamentAction, openTournamentAction } from "../actions/setup-actions";
import { t } from "../i18n";
import { makeCreatedState } from "../workflow/wizard-test-state";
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

  it("shows the open tournament summary and navigation choices", () => {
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
        rounds: [{ id: "r1", stage: "preliminary", cancelled: false }],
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

    expect(screen.getByRole("button", { name: t("setup.wizard.openSettings") })).toBeTruthy();
    expect(screen.getByRole("button", { name: t("setup.wizard.createAnother") })).toBeTruthy();
    expect(screen.getByRole("button", { name: t("setup.openExisting") })).toBeTruthy();
    expect(screen.getByText(t("setup.wizard.tournamentSummary", { format: "BP", rounds: 1, folder: "setup-open" }))).toBeTruthy();
  });

  it("offers the wizard card when no tournament is open", () => {
    const { run } = runnerFor({ ok: true });
    render(<SetupView state={null} status={{ open: false, locks: [] }} run={run} />);
    expect(screen.getByRole("button", { name: t("setup.wizard.start") })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("setup.wizard.start") }));
    expect(screen.getByRole("heading", { name: t("setup.wizard.stepBasics") })).toBeTruthy();
  });

  it("calls onCreated after create and closes the wizard when finishing from the created panel", async () => {
    const run = (async (action: { id: string }) => {
      if (action.id === createTournamentAction.id) {
        return {
          ok: true,
          result: {
            dbPath: "/tmp/spring-open/spring-open.simpletab.db",
            workspaceDir: "/tmp/spring-open",
            status: { open: true, locks: [] },
            state: makeCreatedState("bp", "bp").state,
          },
        };
      }
      return { ok: true, result: { ok: true } };
    }) as unknown as ActionRunner;
    const state = {
      ...makeCreatedState("bp", "bp").state,
      seq: 1,
      roleId: "host_owner",
      permissions: BUILT_IN_ROLES.host_owner.permissions,
      versions: {},
    } as unknown as ProjectedState;
    const onCreated = vi.fn();
    const onFinishCreate = vi.fn();

    render(
      <SetupView
        state={state}
        status={{ open: true, locks: [] }}
        run={run}
        onCreated={onCreated}
        onFinishCreate={onFinishCreate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: t("setup.wizard.createAnother") }));
    fireEvent.change(screen.getByLabelText(t("setup.wizard.nameLabel")), {
      target: { value: "Spring Open" },
    });
    for (let step = 0; step < 7; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: t("setup.wizard.next") }));
    }
    fireEvent.click(screen.getByRole("button", { name: t("setup.wizard.create") }));

    await waitFor(() => expect(screen.getByText(t("setup.wizard.createdTitle"))).toBeTruthy());
    expect(onCreated).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: t("setup.wizard.addParticipants") }));
    expect(onFinishCreate).toHaveBeenCalledWith("participants");
    expect(screen.queryByText(t("setup.wizard.createdTitle"))).toBeNull();
    expect(screen.getByRole("button", { name: t("setup.wizard.createAnother") })).toBeTruthy();
  });
});
