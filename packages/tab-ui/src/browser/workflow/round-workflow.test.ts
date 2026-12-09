import type { OpBallotSubmission, OpRound } from "@simpletab/core/ops";
import type { Debate } from "@simpletab/core/types";
import { describe, expect, it } from "vitest";
import { computeRoundWorkflow, type RoundStepId } from "./round-workflow";

function round(overrides: Partial<OpRound> = {}): OpRound {
  return {
    id: "r1",
    tournamentId: "t1",
    seq: 1,
    name: "Round 1",
    abbreviation: "R1",
    stage: "preliminary",
    drawType: "random",
    drawStatus: "none",
    feedbackWeight: 0,
    silent: false,
    motionsReleased: false,
    resultsReleased: false,
    completed: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  } as OpRound;
}

function debate(id: string, chairId?: string, extra: Partial<Debate> = {}): Debate {
  return {
    id,
    roundId: "r1",
    roomRank: Number(id.replace(/\D/g, "")) || 1,
    adjudicators: {
      ...(chairId !== undefined ? { chairId } : {}),
      panellistIds: [],
      panellistNames: [],
      traineeIds: [],
      traineeNames: [],
    },
    ...extra,
  } as Debate;
}

function ballot(debateId: string, confirmed = true): OpBallotSubmission {
  return { id: `b-${debateId}`, roundId: "r1", debateId, confirmed, discarded: false } as OpBallotSubmission;
}

function states(
  r: OpRound,
  debates: Debate[] = [],
  ballots: OpBallotSubmission[] = [],
): Record<RoundStepId, string> {
  const workflow = computeRoundWorkflow({ rounds: [r], debates, ballots }, r.id);
  if (workflow === null) throw new Error("no workflow");
  return Object.fromEntries(workflow.steps.map((step) => [step.id, step.state])) as Record<
    RoundStepId,
    string
  >;
}

describe("computeRoundWorkflow", () => {
  it("returns null for an unknown round", () => {
    expect(computeRoundWorkflow({ rounds: [], debates: [], ballots: [] }, "x")).toBeNull();
  });

  it("starts with the draw as the next step and check-in optional", () => {
    expect(states(round())).toEqual({
      checkin: "optional",
      draw: "next",
      allocation: "waiting",
      release: "waiting",
      motions: "waiting",
      results: "waiting",
      complete: "waiting",
    });
  });

  it("names the step a waiting step depends on", () => {
    const workflow = computeRoundWorkflow({ rounds: [round()], debates: [], ballots: [] }, "r1");
    expect(workflow?.steps.find((s) => s.id === "results")?.waitingFor).toBe("draw");
    expect(workflow?.nextStep).toBe("draw");
  });

  it("keeps the draw next while it is only a draft", () => {
    const s = states(round({ drawStatus: "draft" }), [debate("d1")]);
    expect(s.checkin).toBe("done");
    expect(s.draw).toBe("next");
  });

  it("moves to allocation once the draw is locked, with progress", () => {
    const r = round({ drawStatus: "locked" });
    const workflow = computeRoundWorkflow(
      { rounds: [r], debates: [debate("d1", "a1"), debate("d2")], ballots: [] },
      "r1",
    );
    const allocation = workflow?.steps.find((s) => s.id === "allocation");
    expect(allocation?.state).toBe("next");
    expect(allocation?.progress).toEqual({ done: 1, total: 2 });
  });

  it("ignores bye debates for allocation and results", () => {
    const r = round({ drawStatus: "teams_released", motionsReleased: true });
    const bye = debate("d2", undefined, { byeTeamId: "t9" } as Partial<Debate>);
    const s = states(r, [debate("d1", "a1"), bye], [ballot("d1")]);
    expect(s.allocation).toBe("done");
    expect(s.results).toBe("done");
    expect(s.complete).toBe("next");
  });

  it("asks for the draw release after allocation", () => {
    const s = states(round({ drawStatus: "locked" }), [debate("d1", "a1")]);
    expect(s.allocation).toBe("done");
    expect(s.release).toBe("next");
    expect(s.motions).toBe("waiting");
  });

  it("asks for motions after the draw is released", () => {
    const s = states(round({ drawStatus: "confirmed" }), [debate("d1", "a1")]);
    expect(s.release).toBe("done");
    expect(s.motions).toBe("next");
  });

  it("counts confirmed ballots and lists completion blockers", () => {
    const r = round({ drawStatus: "released", motionsReleased: true });
    const workflow = computeRoundWorkflow(
      {
        rounds: [r],
        debates: [debate("d1", "a1"), debate("d2", "a2")],
        ballots: [ballot("d1"), ballot("d2", false)],
      },
      "r1",
    );
    const results = workflow?.steps.find((s) => s.id === "results");
    expect(results?.state).toBe("next");
    expect(results?.progress).toEqual({ done: 1, total: 2 });
    expect(workflow?.completionBlockers.length).toBe(1);
  });

  it("marks every step done once the round is completed", () => {
    const s = states(round({ completed: true }), [debate("d1")]);
    expect(Object.values(s).every((value) => value === "done")).toBe(true);
  });

  it("has no next step for a cancelled round", () => {
    const workflow = computeRoundWorkflow(
      { rounds: [round({ cancelled: true })], debates: [], ballots: [] },
      "r1",
    );
    expect(workflow?.nextStep).toBeNull();
    expect(workflow?.cancelled).toBe(true);
  });
});
