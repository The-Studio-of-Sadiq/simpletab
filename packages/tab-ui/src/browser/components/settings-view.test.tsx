import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OpBallotSubmission, OpRequest, OpTournament, TournamentState } from "@simpletab/core/ops";
import { settingsUpdateOp } from "@simpletab/core/ops/setup/settings";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import type { TournamentFormat } from "@simpletab/core/types";
import type {
  HostStatus,
  ProjectedState,
  SubmitResult,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { directRunner, fakeStore, runnerFor } from "../actions/test-context";
import { SettingsView } from "./settings-view";

const OPEN_STATUS: HostStatus = {
  open: true,
  slug: "settings-test",
  headSeq: 10,
  integrityOk: true,
  canSync: true,
  locks: [],
};

function makeState(
  format: TournamentFormat = "bp",
  overrides: Partial<ProjectedState> = {},
): ProjectedState {
  const isBp = format === "bp";
  return {
    seq: 10,
    roleId: "host_owner",
    permissions: BUILT_IN_ROLES.host_owner.permissions,
    versions: { "tournament:t-1": 3, "breakCategory:bc-open": 1 },
    tournament: {
      id: "t-1",
      name: "Test Championship",
      shortName: "TC",
      slug: "settings-test",
      format,
      active: true,
      ownerId: "host-owner",
      admins: { "host-owner": true },
      preferences: {
        teamsInDebate: isBp ? 4 : 2,
        substantiveSpeakers: isBp ? 2 : 3,
        replyScoresEnabled: !isBp,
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
        publicCheckInStatus: false,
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
      },
    ],
    teams: [],
    adjudicators: [],
    institutions: [],
    venues: [],
    debates: [],
    motions: [],
    ballots: [],
    feedback: [],
    breakCategories: [
      {
        id: "bc-open",
        tournamentId: "t-1",
        name: "Open",
        slug: "open",
        seq: 1,
        breakSize: isBp ? 8 : 4,
        reserveSize: 0,
        isGeneral: true,
        priority: 1,
      },
    ],
    ...overrides,
  };
}

function makeLiveBallot(): OpBallotSubmission {
  return {
    id: "b1",
    debateId: "d1",
    roundId: "r1",
    tournamentId: "t-1",
    status: "confirmed",
    confirmed: true,
    discarded: false,
    teamScores: {},
    submittedAt: "2026-10-01T01:00:00.000Z",
  } as unknown as OpBallotSubmission;
}

function renderWithOpStore(initialState: ProjectedState): {
  submitted: OpRequest[];
  rerenderState: (next: ProjectedState) => void;
} {
  const submitted: OpRequest[] = [];
  let setLiveState: ((next: ProjectedState) => void) | undefined;
  let latestState = initialState;

  const Harness: React.FC = () => {
    const [liveState, setState] = React.useState(initialState);
    latestState = liveState;
    setLiveState = (next) => {
      latestState = next;
      setState(next);
    };

    const run = React.useMemo(
      () =>
        runnerFor({
          state: () => latestState,
          submit: async (req: OpRequest): Promise<SubmitResult> => {
            submitted.push(req);
            if (req.type === "settings.update") {
              const opState: TournamentState = {
                tournament: latestState.tournament as unknown as OpTournament,
                rounds: latestState.rounds,
                teams: latestState.teams,
                adjudicators: latestState.adjudicators,
                institutions: latestState.institutions,
                venues: latestState.venues,
                debates: latestState.debates,
                motions: latestState.motions,
                ballots: latestState.ballots,
                feedback: latestState.feedback,
                breakCategories: latestState.breakCategories,
                links: [],
                registrations: [],
                devices: [],
                roles: [],
                proposals: [],
                versions: latestState.versions,
              };
              const errors = settingsUpdateOp.validate(
                opState,
                req.payload as Parameters<typeof settingsUpdateOp.validate>[1],
              );
              if (errors.length > 0) {
                return { ok: false, code: "INVALID", errors };
              }
              const applied = settingsUpdateOp.apply(
                opState,
                req.payload as Parameters<typeof settingsUpdateOp.apply>[1],
              );
              const updated = {
                ...latestState,
                seq: latestState.seq + 1,
                tournament: applied.state.tournament ?? latestState.tournament,
              };
              latestState = updated;
              setState(updated);
            }
            return {
              ok: true,
              seq: latestState.seq + 1,
              writes: [],
              committedPayload: req.payload,
            };
          },
        }),
      [],
    );

    return (
      <SettingsView
        state={liveState}
        status={OPEN_STATUS}
        run={run}
      />
    );
  };

  render(<Harness />);
  return {
    submitted,
    rerenderState: (next: ProjectedState) => setLiveState?.(next),
  };
}

describe("SettingsView", () => {
  it("each section keeps Save disabled until dirty and submits only changed keys", async () => {
    const { submitted } = renderWithOpStore(makeState("bp"));

    // Save buttons start disabled
    const saveButtons = screen.getAllByRole("button", { name: "Save" });
    expect(saveButtons.length).toBeGreaterThanOrEqual(6);
    for (const btn of saveButtons) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }

    // a. Basics
    const basicsSection = screen.getByRole("heading", { name: "Basics" }).closest("section")!;
    fireEvent.change(within(basicsSection).getByLabelText("Short name"), {
      target: { value: "WUDC" },
    });
    const basicsSave = within(basicsSection).getByRole("button", {
      name: "Save",
    }) as HTMLButtonElement;
    expect(basicsSave.disabled).toBe(false);
    fireEvent.click(basicsSave);

    await waitFor(() => {
      expect(submitted).toHaveLength(1);
    });
    expect(submitted[0]).toEqual({
      type: "settings.update",
      expectedVersions: { "tournament:t-1": 3 },
      payload: {
        shortName: "WUDC",
        preferences: {},
      },
    });

    // c. Draw rules (BP hides two-team-only side allocation options)
    const drawSection = screen.getByRole("heading", { name: "Draw rules" }).closest("section")!;
    const sideSelect = within(drawSection).getByLabelText("Side allocation");
    expect(within(sideSelect).queryByRole("option", { name: "Preallocated" })).toBeNull();
    expect(within(sideSelect).queryByRole("option", { name: "Chosen on ballot" })).toBeNull();

    fireEvent.change(within(drawSection).getByLabelText("Repeat matchup penalty"), {
      target: { value: "1500" },
    });
    fireEvent.click(within(drawSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(submitted).toHaveLength(2);
    });
    expect(submitted[1]?.payload).toEqual({
      preferences: { repeatMatchupPenalty: 1500 },
    });

    // e. Adjudicator allocation
    const adjSection = screen
      .getByRole("heading", { name: "Adjudicator allocation" })
      .closest("section")!;
    fireEvent.change(within(adjSection).getByLabelText("Minimum adjudicator score to vote"), {
      target: { value: "2.5" },
    });
    fireEvent.click(within(adjSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(submitted).toHaveLength(3);
    });
    expect(submitted[2]?.payload).toEqual({
      preferences: { minAdjScoreToVote: 2.5 },
    });

    // g. Public information
    const publicSection = screen
      .getByRole("heading", { name: "Public information" })
      .closest("section")!;
    fireEvent.click(within(publicSection).getByLabelText("Public check-in status"));
    fireEvent.click(within(publicSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(submitted).toHaveLength(4);
    });
    expect(submitted[3]?.payload).toEqual({
      preferences: { publicCheckInStatus: true },
    });
  });

  it("shows two-team side allocation options when format is two-team", () => {
    renderWithOpStore(makeState("uadc"));
    const sideSelect = screen.getByLabelText("Side allocation");
    expect(within(sideSelect).getByRole("option", { name: "Preallocated" })).toBeTruthy();
    expect(within(sideSelect).getByRole("option", { name: "Chosen on ballot" })).toBeTruthy();
  });

  it("shows Standings precedence warning on reorder and saves updated precedence list", async () => {
    const { submitted } = renderWithOpStore(makeState("bp"));
    const standingsSection = screen
      .getByRole("heading", { name: "Standings" })
      .closest("section")!;

    expect(
      within(standingsSection).queryByText("This changes the order of the standings."),
    ).toBeNull();

    // Move "Total speaker score" (index 1) up above "Points" (index 0)
    fireEvent.click(
      within(standingsSection).getByRole("button", {
        name: "Move Total speaker score up",
      }),
    );

    expect(
      within(standingsSection).getByText("This changes the order of the standings."),
    ).toBeTruthy();

    fireEvent.click(within(standingsSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(submitted).toHaveLength(1);
    });
    expect(submitted[0]?.payload).toEqual({
      preferences: {
        teamStandingsPrecedence: ["speaks_sum", "points", "firsts", "seconds", "thirds"],
      },
    });
  });

  it("shows validation errors from settings.update and handles soft guard override + ballot re-save", async () => {
    const stateWithBallots = makeState("bp", {
      ballots: [makeLiveBallot()],
    });
    const { submitted } = renderWithOpStore(stateWithBallots);

    const scoringSection = screen.getByRole("heading", { name: "Scoring" }).closest("section")!;
    const replyCheckbox = within(scoringSection).getByLabelText(
      "Reply scores enabled",
    ) as HTMLInputElement;
    expect(replyCheckbox.disabled).toBe(true);

    // Invalid range: min > max -> validation error shown
    fireEvent.change(within(scoringSection).getByLabelText("Minimum speaker score"), {
      target: { value: "120" },
    });
    expect(
      within(scoringSection).getByText(
        "Stored ballots will be re-checked against the new score range after saving.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(scoringSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(scoringSection).getByRole("alert")).toBeTruthy();
    });

    // Valid range after live ballots -> soft guard demands override reason first
    fireEvent.change(within(scoringSection).getByLabelText("Minimum speaker score"), {
      target: { value: "55" },
    });
    fireEvent.click(within(scoringSection).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(scoringSection).getByLabelText("Rule override reason")).toBeTruthy();
    });
    expect(submitted.at(-1)?.payload).not.toHaveProperty("override");

    // Enter override reason and save -> succeeds and offers Re-save ballots
    fireEvent.change(within(scoringSection).getByLabelText("Rule override reason"), {
      target: { value: "Fixing tournament scale" },
    });
    fireEvent.click(within(scoringSection).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        within(scoringSection).getByRole("button", { name: "Re-save ballots" }),
      ).toBeTruthy();
    });

    fireEvent.click(within(scoringSection).getByRole("button", { name: "Re-save ballots" }));
    await waitFor(() => {
      expect(submitted.some((req) => req.type === "settings.resave_ballots")).toBe(true);
    });
    const resaveReq = submitted.find((req) => req.type === "settings.resave_ballots");
    expect(resaveReq?.payload).toEqual({
      changedKeys: ["minSpeakerScore"],
    });
  });

  it("supports break category management, elimination round preview & creation, and preset apply", async () => {
    const { submitted } = renderWithOpStore(makeState("bp"));
    const breakSection = screen
      .getByRole("heading", { name: "Break and elimination rounds" })
      .closest("section")!;

    // Break category creation (moved from BreakView)
    fireEvent.change(within(breakSection).getByLabelText("Name"), {
      target: { value: "ESL" },
    });
    fireEvent.click(within(breakSection).getByRole("button", { name: "Add category" }));
    await waitFor(() => {
      expect(submitted.some((op) => op.type === "break.categories_save")).toBe(true);
    });

    // Elimination rounds preview & creation
    fireEvent.change(within(breakSection).getByLabelText("Number of rounds"), {
      target: { value: "2" },
    });
    expect(within(breakSection).getByText("Preview: Semifinals (SF) → Grand Final (GF)")).toBeTruthy();
    fireEvent.click(
      within(breakSection).getByRole("button", { name: "Add elimination rounds" }),
    );
    await waitFor(() => {
      expect(submitted.filter((op) => op.type === "round.create")).toHaveLength(2);
    });
    const createdRounds = submitted.filter((op) => op.type === "round.create");
    expect(createdRounds[0]?.payload).toMatchObject({
      round: {
        seq: 2,
        name: "Semifinals",
        abbreviation: "SF",
        stage: "elimination",
        drawType: "elimination",
        breakCategoryIds: ["bc-open"],
      },
    });
    expect(createdRounds[1]?.payload).toMatchObject({
      round: {
        seq: 3,
        name: "Grand Final",
        abbreviation: "GF",
        stage: "elimination",
        drawType: "elimination",
        breakCategoryIds: ["bc-open"],
      },
    });

    // Preset preview & confirm
    const presetSection = screen
      .getByRole("heading", { name: "Apply a preset" })
      .closest("section")!;
    fireEvent.change(within(presetSection).getByLabelText("Preset"), {
      target: { value: "wsdc" },
    });
    expect(within(presetSection).getByText(/setting change\(s\)/)).toBeTruthy();
    fireEvent.click(within(presetSection).getByRole("button", { name: "Apply preset" }));
    fireEvent.click(
      within(presetSection).getByRole("button", { name: "Confirm and apply preset" }),
    );
    await waitFor(() => {
      const presetOp = submitted.find(
        (op) =>
          op.type === "settings.update" &&
          (op.payload as { format?: string }).format === "wsdc",
      );
      expect(presetOp).toBeTruthy();
    });
  });

  it("renders read-only when settings.edit permission is absent, and shows empty state when closed", () => {
    const onNavigate = vi.fn();
    const readOnlyState = makeState("bp", {
      permissions: ["draw.generate"],
    });
    const { rerender } = render(
      <SettingsView
        state={readOnlyState}
        status={OPEN_STATUS}
        onNavigate={onNavigate}
        run={directRunner(fakeStore(readOnlyState, { ok: true, seq: 11, writes: [], committedPayload: null }).store)}
      />,
    );

    expect(screen.getByText("You have read-only access to settings.")).toBeTruthy();
    expect((screen.getByLabelText("Tournament name") as HTMLInputElement).disabled).toBe(true);
    for (const btn of screen.getAllByRole("button", { name: "Save" })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }

    rerender(
      <SettingsView
        state={null}
        status={{ open: false, locks: [] }}
        onNavigate={onNavigate}
        run={directRunner(fakeStore(null, { ok: true, seq: 11, writes: [], committedPayload: null }).store)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create or open a tournament" }));
    expect(onNavigate).toHaveBeenCalledWith("setup");
  });
});
