import {
  isDrawAtLeast,
  isDrawReleasedToTeams,
} from "@simpletab/core/lib/draw/drawStatus";
import { getRoundCompletionBlockers } from "@simpletab/core/features/tournament/application/stateGuards";
import type { Round } from "@simpletab/core/types";
import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";

/**
 * The round procedure (design section 11.1, amendment 8): the steps a round goes through, in order,
 * and the state of each. Computed only from the projected state, so a staff device shows the same
 * steps as the host.
 */
export type RoundStepId =
  | "checkin"
  | "draw"
  | "allocation"
  | "release"
  | "motions"
  | "results"
  | "complete";

export const ROUND_STEP_ORDER: readonly RoundStepId[] = [
  "checkin",
  "draw",
  "allocation",
  "release",
  "motions",
  "results",
  "complete",
];

/**
 * - `done`: the step is finished for this round.
 * - `next`: the first step that is not finished; this is what to do now.
 * - `waiting`: a later step that cannot start until an earlier one is done (`waitingFor` names it).
 * - `optional`: a step that may be skipped (check-in before the draw exists).
 */
export type RoundStepState = "done" | "next" | "waiting" | "optional";

export interface RoundStep {
  id: RoundStepId;
  state: RoundStepState;
  /** For `waiting`: the earlier step that must be done first. */
  waitingFor?: RoundStepId;
  /** Progress such as 7 of 10 ballots confirmed, when the step counts things. */
  progress?: { done: number; total: number };
}

export interface RoundWorkflow {
  roundId: string;
  /** All steps in ROUND_STEP_ORDER. */
  steps: RoundStep[];
  /** The step to do now, or null when the round is complete or cancelled. */
  nextStep: RoundStepId | null;
  /** For the complete step: why the round cannot be completed yet (empty when it can). */
  completionBlockers: string[];
  cancelled: boolean;
}

type WorkflowState = Pick<ProjectedState, "rounds" | "debates" | "ballots">;

function isFinished(round: Round, state: WorkflowState, step: RoundStepId): boolean {
  const debates = state.debates.filter((debate) => debate.roundId === round.id);
  switch (step) {
    case "checkin":
      // Check-in is finished once the draw exists: availability no longer changes the draw.
      return isDrawAtLeast(round, "draft") && debates.length > 0;
    case "draw":
      return isDrawAtLeast(round, "locked") && debates.length > 0;
    case "allocation": {
      const contested = debates.filter((debate) => !debate.byeTeamId);
      return (
        contested.length > 0 &&
        contested.every((debate) => (debate.adjudicators?.chairId ?? "") !== "")
      );
    }
    case "release":
      return isDrawReleasedToTeams(round);
    case "motions":
      return round.motionsReleased === true;
    case "results":
      return (
        debates.length > 0 &&
        getRoundCompletionBlockers(round, state.debates, state.ballots).length === 0
      );
    case "complete":
      return round.completed === true;
  }
}

function resultsProgress(
  round: Round,
  state: WorkflowState,
): { done: number; total: number } {
  const contested = state.debates.filter(
    (debate) => debate.roundId === round.id && !debate.byeTeamId,
  );
  const confirmed = new Set(
    state.ballots
      .filter(
        (ballot) =>
          ballot.roundId === round.id && ballot.confirmed && ballot.discarded !== true,
      )
      .map((ballot) => ballot.debateId),
  );
  return {
    done: contested.filter((debate) => confirmed.has(debate.id)).length,
    total: contested.length,
  };
}

function allocationProgress(
  round: Round,
  state: WorkflowState,
): { done: number; total: number } {
  const contested = state.debates.filter(
    (debate) => debate.roundId === round.id && !debate.byeTeamId,
  );
  return {
    done: contested.filter((debate) => (debate.adjudicators?.chairId ?? "") !== "").length,
    total: contested.length,
  };
}

export function computeRoundWorkflow(
  state: WorkflowState,
  roundId: string,
): RoundWorkflow | null {
  const round = state.rounds.find((item) => item.id === roundId);
  if (round === undefined) return null;
  const cancelled = round.cancelled === true;
  const finished = new Map<RoundStepId, boolean>(
    ROUND_STEP_ORDER.map((step) => [step, isFinished(round, state, step)]),
  );
  // A completed round is done throughout, even if a later edit (say, a discarded ballot) would
  // otherwise reopen a step: completion is the organiser's recorded decision.
  if (finished.get("complete") === true) {
    for (const step of ROUND_STEP_ORDER) finished.set(step, true);
  }

  let nextStep: RoundStepId | null = null;
  const steps: RoundStep[] = [];
  for (const id of ROUND_STEP_ORDER) {
    const done = finished.get(id) === true;
    let stepState: RoundStepState;
    let waitingFor: RoundStepId | undefined;
    if (done) {
      stepState = "done";
    } else if (id === "checkin") {
      stepState = "optional";
    } else if (cancelled) {
      stepState = "waiting";
    } else if (nextStep === null) {
      stepState = "next";
      nextStep = id;
    } else {
      stepState = "waiting";
      waitingFor = nextStep;
    }
    const step: RoundStep = { id, state: stepState };
    if (waitingFor !== undefined) step.waitingFor = waitingFor;
    if (id === "allocation" && !done && isDrawAtLeast(round, "draft")) {
      step.progress = allocationProgress(round, state);
    }
    if (id === "results" && !done && isDrawAtLeast(round, "draft")) {
      step.progress = resultsProgress(round, state);
    }
    steps.push(step);
  }

  const completionBlockers =
    round.completed || cancelled
      ? []
      : getRoundCompletionBlockers(round, state.debates, state.ballots).map(
          (blocker) => blocker.message,
        );

  return { roundId, steps, nextStep, completionBlockers, cancelled };
}
