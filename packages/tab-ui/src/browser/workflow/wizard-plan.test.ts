import {
  buildBreakCategories,
  buildRounds,
  defaultPreferences,
  getRulesPreset,
  rulesPresetPreferences,
} from "@simpletab/core/lib/setup/presets";
import {
  applyOp,
  defaultRegistry,
  createTournamentState,
  recordKey,
  type OpTournament,
  type TournamentState,
} from "@simpletab/core/ops";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import { describe, expect, it } from "vitest";
import { makeCreatedState } from "./wizard-test-state";
import {
  planWizardFollowUpOps,
  planWizardOnlinePatch,
  toCreateTournamentParams,
  wizardDefaultsFor,
  type WizardAnswers,
  type WizardFormatId,
} from "./wizard-plan";

function defaultAnswers(format: WizardFormatId = "bp", presetId = "bp"): WizardAnswers {
  return {
    name: "Test Event",
    shortName: "",
    slug: "test-event",
    directory: "",
    ...wizardDefaultsFor(format, presetId),
  };
}

describe("wizard-plan", () => {
  it("maps wizard answers to CreateTournamentParams with SimpleTabFormatChoice", () => {
    expect(toCreateTournamentParams(defaultAnswers("bp", "bp"))).toEqual({
      name: "Test Event",
      slug: "test-event",
      format: "bp",
      presetId: "bp",
      prelimRounds: 4,
      directory: "",
    });
    expect(toCreateTournamentParams(defaultAnswers("wsdc", "wsdc"))).toEqual({
      name: "Test Event",
      slug: "test-event",
      format: "two-team",
      presetId: "wsdc",
      prelimRounds: 4,
      directory: "",
    });
  });

  it("emits no follow-up ops when answers match what creation produced", () => {
    const bp = makeCreatedState("bp", "bp");
    expect(planWizardFollowUpOps(defaultAnswers("bp", "bp"), bp.state)).toEqual([]);

    const uadc = makeCreatedState("uadc", "uadc");
    expect(planWizardFollowUpOps(defaultAnswers("uadc", "uadc"), uadc.state)).toEqual([]);

    const wsdc = makeCreatedState("wsdc", "wsdc");
    expect(planWizardFollowUpOps(defaultAnswers("wsdc", "wsdc"), wsdc.state)).toEqual([]);
  });

  it("emits settings.update with only changed keys", () => {
    const { state } = makeCreatedState("uadc", "uadc");
    const answers: WizardAnswers = {
      ...defaultAnswers("uadc", "uadc"),
      shortName: "UADC 26",
      minSpeakerScore: 68,
      drawRule: "random",
      publicDraw: false,
    };

    const ops = planWizardFollowUpOps(answers, state);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({
      type: "settings.update",
      payload: {
        shortName: "UADC 26",
        preferences: {
          minSpeakerScore: 68,
          drawRule: "random",
          publicDraw: false,
        },
      },
      expectedVersions: {
        [recordKey("tournament", state.tournament.id)]: 0,
      },
    });
  });

  it("ignores blank shortName and does not emit reply bounds when reply scores are off", () => {
    const { state } = makeCreatedState("bp", "bp");
    const answers: WizardAnswers = {
      ...defaultAnswers("bp", "bp"),
      shortName: "   ",
      minReplyScore: 10,
      maxReplyScore: 20,
    };
    expect(planWizardFollowUpOps(answers, state)).toEqual([]);
  });

  it("includes reply bounds when reply scores are turned on and changed", () => {
    const { state } = makeCreatedState("australs", "australian_easters");
    const answers: WizardAnswers = {
      ...defaultAnswers("australs", "australian_easters"),
      replyScoresEnabled: true,
      minReplyScore: 34,
      maxReplyScore: 41,
    };
    const ops = planWizardFollowUpOps(answers, state);
    expect(ops).toHaveLength(1);
    expect(ops[0]?.payload).toEqual({
      preferences: {
        replyScoresEnabled: true,
        minReplyScore: 34,
        maxReplyScore: 41,
      },
    });
  });

  it("emits break.categories_save and missing elimination round.create ops when break grows", () => {
    const { state } = makeCreatedState("bp", "bp", 4);
    const answers: WizardAnswers = {
      ...defaultAnswers("bp", "bp"),
      openBreakSize: 16,
      openReserveSize: 2,
      extraBreakCategories: [{ name: "ESL", breakSize: 8 }],
    };

    const ops = planWizardFollowUpOps(answers, state, {
      createRoundId: (tid, seq) => `round-${tid}-${seq}-new`,
    });

    expect(ops.map((op) => op.type)).toEqual([
      "break.categories_save",
      "round.create",
    ]);

    const breakOp = ops[0]!;
    expect(breakOp.type).toBe("break.categories_save");
    if (breakOp.type === "break.categories_save") {
      expect(breakOp.payload.categories).toHaveLength(2);
      expect(breakOp.payload.categories[0]).toMatchObject({
        id: "bc-open-t-test-event",
        name: "Open",
        breakSize: 16,
        reserveSize: 2,
        isGeneral: true,
      });
      expect(breakOp.payload.categories[1]).toMatchObject({
        name: "ESL",
        breakSize: 8,
        reserveSize: 0,
        isGeneral: false,
      });
    }

    const roundOp = ops[1]!;
    expect(roundOp.type).toBe("round.create");
    if (roundOp.type === "round.create") {
      expect(roundOp.payload.round).toMatchObject({
        id: "round-t-test-event-7-new",
        seq: 7,
        name: "Quarterfinals",
        abbreviation: "QF",
        stage: "elimination",
        drawType: "elimination",
      });
    }
  });

  it("creates multiple missing elimination rounds in order when break size is 32 in BP", () => {
    const { state } = makeCreatedState("bp", "bp", 4);
    const answers: WizardAnswers = {
      ...defaultAnswers("bp", "bp"),
      openBreakSize: 32,
    };
    const ops = planWizardFollowUpOps(answers, state, {
      createRoundId: (tid, seq) => `round-${tid}-${seq}`,
    });

    const roundOps = ops.filter((op) => op.type === "round.create");
    expect(roundOps).toHaveLength(2);
    expect(roundOps[0]?.payload).toMatchObject({
      round: { name: "Octofinals", abbreviation: "OF", seq: 7 },
    });
    expect(roundOps[1]?.payload).toMatchObject({
      round: { name: "Quarterfinals", abbreviation: "QF", seq: 8 },
    });
  });

  it("creates elimination rounds when extra category break size exceeds open break size", () => {
    const { state } = makeCreatedState("uadc", "uadc", 4);
    const answers: WizardAnswers = {
      ...defaultAnswers("uadc", "uadc"),
      openBreakSize: 4,
      extraBreakCategories: [{ name: "Novice", breakSize: 8 }],
    };
    const ops = planWizardFollowUpOps(answers, state, {
      createRoundId: (tid, seq) => `round-${tid}-${seq}`,
    });

    const roundOps = ops.filter((op) => op.type === "round.create");
    expect(roundOps).toHaveLength(1);
    expect(roundOps[0]?.payload).toMatchObject({
      round: { name: "Quarterfinals", abbreviation: "QF", seq: 7 },
    });
  });

  it("creates all elimination rounds if none exist yet in createdState", () => {
    const base = makeCreatedState("uadc", "uadc", 4);
    const stateWithoutElims: ProjectedState = {
      ...base.state,
      rounds: base.state.rounds.filter((r) => r.stage === "preliminary"),
    };
    const answers: WizardAnswers = {
      ...defaultAnswers("uadc", "uadc"),
      openBreakSize: 8,
    };
    const ops = planWizardFollowUpOps(answers, stateWithoutElims, {
      createRoundId: (tid, seq) => `round-${tid}-${seq}`,
    });
    const roundOps = ops.filter((op) => op.type === "round.create");
    expect(roundOps).toHaveLength(3);
    expect(
      roundOps.map((op) => (op.type === "round.create" ? op.payload.round.abbreviation : "")),
    ).toEqual(["QF", "SF", "GF"]);
  });

  it("applies every planned op cleanly through core's applyOp engine", () => {
    const { state, rawState } = makeCreatedState("bp", "bp", 4);
    const answers: WizardAnswers = {
      ...defaultAnswers("bp", "bp"),
      shortName: "WUDC",
      minSpeakerScore: 55,
      drawRule: "round_robin",
      publicMotions: false,
      openBreakSize: 16,
      openReserveSize: 1,
      extraBreakCategories: [{ name: "ESL", breakSize: 8 }],
    };
    const ops = planWizardFollowUpOps(answers, state);
    const registry = defaultRegistry();
    const actor = {
      ref: "host-owner",
      type: "human" as const,
      role: BUILT_IN_ROLES.host_owner,
      isHostOwner: true,
    };

    let current = rawState;
    for (const op of ops) {
      const result = applyOp<unknown>(current, op, actor, registry);
      expect(result.ok, JSON.stringify(result)).toBe(true);
      if (result.ok) {
        current = result.state;
      }
    }

    expect(current.tournament.shortName).toBe("WUDC");
    expect(current.tournament.preferences.minSpeakerScore).toBe(55);
    expect(current.tournament.preferences.drawRule).toBe("round_robin");
    expect(current.tournament.preferences.publicMotions).toBe(false);
    expect(current.breakCategories).toHaveLength(2);
    expect(current.breakCategories[0]?.breakSize).toBe(16);
    expect(current.breakCategories[0]?.reserveSize).toBe(1);
    expect(current.rounds.filter((r) => r.stage === "elimination")).toHaveLength(3);
  });

  it("builds an OnlineSettings patch only when at least one add-on is enabled", () => {
    const off = defaultAnswers("bp", "bp");
    expect(planWizardOnlinePatch(off)).toBeNull();

    const someOn: WizardAnswers = {
      ...off,
      onlineAddons: {
        ballotPortal: true,
        livePublicSite: false,
        githubArchive: true,
        onlineRegistration: false,
      },
    };
    expect(planWizardOnlinePatch(someOn)).toEqual({
      ballotPortal: true,
      githubArchive: true,
    });
  });
});
