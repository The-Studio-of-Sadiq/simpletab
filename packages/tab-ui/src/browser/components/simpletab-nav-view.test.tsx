import { fireEvent, render, screen, within } from "@testing-library/react";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { SimpleTabNavView } from "./simpletab-nav-view";

const OPEN_STATUS: HostStatus = {
  open: true,
  slug: "demo-open",
  headSeq: 42,
  integrityOk: true,
  canSync: true,
  locks: [],
};

const CLOSED_STATUS: HostStatus = {
  open: false,
  integrityOk: true,
  canSync: false,
  locks: [],
};

function makeNavState(overrides: Partial<ProjectedState> = {}): ProjectedState {
  const teams = [
    {
      id: "t1",
      tournamentId: "t-1",
      name: "Alpha",
      speakers: [
        { id: "s1", name: "Alice" },
        { id: "s2", name: "Bob" },
      ],
      breakCategories: [],
      speakerCategories: [],
    },
    {
      id: "t2",
      tournamentId: "t-1",
      name: "Beta",
      speakers: [
        { id: "s3", name: "Cara" },
        { id: "s4", name: "Dan" },
      ],
      breakCategories: [],
      speakerCategories: [],
    },
    {
      id: "t3",
      tournamentId: "t-1",
      name: "Gamma",
      speakers: [
        { id: "s5", name: "Eve" },
        { id: "s6", name: "Frank" },
      ],
      breakCategories: [],
      speakerCategories: [],
    },
    {
      id: "t4",
      tournamentId: "t-1",
      name: "Delta",
      speakers: [
        { id: "s7", name: "Grace" },
        { id: "s8", name: "Hank" },
      ],
      breakCategories: [],
      speakerCategories: [],
    },
  ];
  return {
    seq: 42,
    roleId: "host_owner",
    permissions: BUILT_IN_ROLES.host_owner.permissions,
    versions: {},
    tournament: {
      id: "t-1",
      name: "Demo Open",
      shortName: "DO",
      slug: "demo-open",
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
        motionsReleased: true,
        resultsReleased: true,
        completed: true,
        createdAt: "2026-10-01T00:00:00.000Z",
      },
      {
        id: "r2",
        tournamentId: "t-1",
        seq: 2,
        name: "Round 2",
        abbreviation: "R2",
        stage: "preliminary",
        drawType: "power_paired",
        drawStatus: "none",
        feedbackWeight: 1,
        silent: false,
        motionsReleased: false,
        resultsReleased: false,
        completed: false,
        createdAt: "2026-10-01T01:00:00.000Z",
      },
    ],
    teams,
    adjudicators: [],
    institutions: [],
    venues: [],
    debates: [],
    motions: [],
    ballots: [],
    feedback: [],
    breakCategories: [],
    proposals: [
      {
        id: "p1",
        opType: "team.update",
        status: "pending",
        proposedByRole: "ai",
        proposedByRef: "ai-1",
        createdAt: "2026-10-01T01:00:00.000Z",
      },
      {
        id: "p2",
        opType: "team.update",
        status: "pending",
        proposedByRole: "ai",
        proposedByRef: "ai-1",
        createdAt: "2026-10-01T01:05:00.000Z",
      },
    ] as unknown as ProjectedState["proposals"],
    ...overrides,
  };
}

describe("SimpleTabNavView", () => {
  it("renders grouped navigation, 7-step workflow for default active round, pending proposal count, and active page state", () => {
    const onOpenPage = vi.fn();
    const onSelectRound = vi.fn();
    const state = makeNavState();

    render(
      <SimpleTabNavView
        status={OPEN_STATUS}
        state={state}
        activePage="draw"
        locale="en"
        onSelectRound={onSelectRound}
        onOpenPage={onOpenPage}
        onChangeLocale={vi.fn()}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("demo-open · seq 42");
    expect(screen.getByRole("heading", { name: "Prepare" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Round 2" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "After the rounds" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Tools" })).toBeTruthy();

    const prepareHeading = screen.getByRole("heading", { name: "Prepare" });
    const prepareGroup = prepareHeading.closest("section")!;
    const prepareButtons = within(prepareGroup)
      .getAllByRole("button")
      .map((btn) => btn.textContent);
    expect(prepareButtons).toEqual(["Setup", "Settings", "Online", "Participants"]);

    expect(screen.getByRole("button", { name: "Proposals (2)" })).toBeTruthy();

    const activeBtn = screen.getByRole("button", { current: "page" });
    expect(activeBtn.textContent).toContain("Draw");
    expect(activeBtn.className).toContain("is-active");

    const drawBtn = screen.getByRole("button", { name: /^Draw/ });
    expect(drawBtn.className).toContain("simpletab-nav-step-next");
    expect(within(drawBtn).getByText("Next")).toBeTruthy();
    expect(drawBtn.querySelector(".codicon-arrow-right")).toBeTruthy();

    const allocationBtn = screen.getByRole("button", { name: /^Allocation/ });
    expect(allocationBtn.className).toContain("simpletab-nav-step-waiting");
    expect(within(allocationBtn).getByText("Waiting for Draw")).toBeTruthy();
    expect(allocationBtn.querySelector(".codicon-lock")).toBeTruthy();

    const checkinBtn = screen.getByRole("button", { name: /^Check-in/ });
    expect(checkinBtn.className).toContain("simpletab-nav-step-optional");
    expect(within(checkinBtn).getByText("Optional")).toBeTruthy();

    fireEvent.click(allocationBtn);
    expect(onOpenPage).toHaveBeenCalledWith("allocation", { roundId: "r2" });

    fireEvent.change(screen.getByLabelText("Select round"), {
      target: { value: "r1" },
    });
    expect(onSelectRound).toHaveBeenCalledWith("r1");
  });

  it("shows step progress, All rounds complete banner, and respects permission visibility", () => {
    const state = makeNavState({
      roleId: "ballot_clerk",
      permissions: ["results.enter"],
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
          motionsReleased: true,
          resultsReleased: true,
          completed: true,
          createdAt: "2026-10-01T00:00:00.000Z",
        },
      ],
    });

    render(
      <SimpleTabNavView
        status={OPEN_STATUS}
        state={state}
        selectedRoundId="r1"
        activePage="results"
        locale="en"
        onSelectRound={vi.fn()}
        onOpenPage={vi.fn()}
        onChangeLocale={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Round 1 · All rounds complete/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Devices" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Credentials" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Links" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Feedback" })).toBeNull();
    expect(screen.getByRole("button", { name: "Assistant mode" })).toBeTruthy();

    const active = screen.getByRole("button", { current: "page" });
    expect(active.textContent).toContain("Results");
    expect(active.querySelector(".codicon-check")).toBeTruthy();
  });

  it("shows plain round items without step states when no tournament is open", () => {
    render(
      <SimpleTabNavView
        status={CLOSED_STATUS}
        state={null}
        locale="en"
        onSelectRound={vi.fn()}
        onOpenPage={vi.fn()}
        onChangeLocale={vi.fn()}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("No tournament open");
    expect(screen.getByRole("heading", { name: "Round" })).toBeTruthy();
    expect(screen.queryByLabelText("Select round")).toBeNull();
    expect(screen.getByRole("button", { name: "Check-in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Draw" })).toBeTruthy();
    expect(screen.queryByText("Done")).toBeNull();
    expect(screen.queryByText("Next")).toBeNull();
  });
});
