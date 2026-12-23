import { describe, expect, it } from "vitest";
import {
  applyOp,
  createTournamentState,
  defaultRegistry,
  RELEASE_GATE_NAMES,
  type Actor,
  type OpRound,
  type TournamentState,
} from "@simpletab/core/ops";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import type { BallotSubmission, BreakCategory, Debate, Institution, Motion, Team } from "@simpletab/core/types";
import { AI_PROPOSABLE_CATEGORIES } from "../../host/src/node/cli-server";
import {
  CHANGE_CATALOG,
  EXCLUDED_CHANGE_TYPES,
  getChangeCatalogEntry,
  getExcludedChangeType,
  listChangeSummaries,
} from "./change-catalog";

const HOST_ACTOR: Actor = {
  ref: "host-owner",
  type: "human",
  role: BUILT_IN_ROLES.host_owner,
  isHostOwner: true,
};

const AI_ACTOR: Actor = {
  ref: "ai",
  type: "ai",
  role: BUILT_IN_ROLES.ai,
  isHostOwner: false,
};

const FORBIDDEN_INTERNAL_FIELD_PATTERNS = [
  /^previous/,
  /^restore/,
  /^generated/,
  /^discardedAt$/,
  /^confirmedAt$/,
  /^receivedAt$/,
  /^createdTeamId$/,
  /^filledPanels$/,
  /^warnings$/,
  /^unconfirmedBallotIds$/,
  /^changedDebateIds$/,
  /^updatedTeamIds$/,
  /^updatedRoundIds$/,
  /^nextRoundId$/,
  /^advancingTeamIds$/,
  /^participatingTeamIds$/,
  /^recordId$/,
  /^hadTeamOverridesField$/,
  /^removePreferenceKeys$/,
];

function makeTeams(): Team[] {
  const makeTeam = (n: number, extra: Partial<Team> = {}): Team => ({
    id: `team-${n}`,
    tournamentId: "t-1",
    name: `Team ${n}`,
    shortName: `T${n}`,
    breakCategories: ["bc-open"],
    speakerCategories: [],
    speakers: [
      { id: `spk-${n * 2 - 1}`, name: `Speaker ${n * 2 - 1}` },
      { id: `spk-${n * 2}`, name: `Speaker ${n * 2}` },
    ],
    ...extra,
  });

  return [
    makeTeam(1),
    makeTeam(2),
    makeTeam(3),
    makeTeam(4),
    makeTeam(5),
    makeTeam(6),
    makeTeam(7),
    makeTeam(8),
    {
      id: "swing-r-1-1",
      tournamentId: "t-1",
      name: "Existing Swing",
      breakCategories: [],
      speakerCategories: [],
      isSwing: true,
      swingRoundIds: [],
      roundAvailability: {},
      speakers: [
        { id: "swing-s1", name: "Swing A" },
        { id: "swing-s2", name: "Swing B" },
      ],
    },
  ];
}

function makeDebate(id: string, roundId: string, roundSeq: number, teamOffset: number, chairId: string, venueNum = 1): Debate {
  const t1 = `team-${teamOffset + 1}`;
  const t2 = `team-${teamOffset + 2}`;
  const t3 = `team-${teamOffset + 3}`;
  const t4 = `team-${teamOffset + 4}`;
  return {
    id,
    tournamentId: "t-1",
    roundId,
    roundSeq,
    bracket: 0,
    roomRank: venueNum,
    importance: 1,
    sidesConfirmed: true,
    flags: [],
    venueId: `v-${venueNum}`,
    venueName: `Room ${100 + venueNum}`,
    teams: {
      OG: { side: "OG", teamId: t1, teamName: `Team ${teamOffset + 1}` },
      OO: { side: "OO", teamId: t2, teamName: `Team ${teamOffset + 2}` },
      CG: { side: "CG", teamId: t3, teamName: `Team ${teamOffset + 3}` },
      CO: { side: "CO", teamId: t4, teamName: `Team ${teamOffset + 4}` },
    } as Debate["teams"],
    adjudicators: {
      chairId,
      chairName: `Adj ${chairId}`,
      panellistIds: [],
      panellistNames: [],
      traineeIds: [],
      traineeNames: [],
    },
    resultStatus: "none",
  };
}

function makeCatalogTestState(): TournamentState {
  const breakCategories: BreakCategory[] = [
    {
      id: "bc-open",
      tournamentId: "t-1",
      name: "Open",
      slug: "open",
      seq: 1,
      breakSize: 4,
      reserveSize: 0,
      isGeneral: true,
      priority: 1,
      qualificationRule: "standard",
    },
  ];
  const rounds: OpRound[] = [
    {
      id: "r-1",
      tournamentId: "t-1",
      seq: 1,
      name: "Round 1",
      abbreviation: "R1",
      stage: "preliminary",
      drawType: "random",
      drawStatus: "draft",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      createdAt: "2026-11-24T00:00:00.000Z",
    },
    {
      id: "r-2",
      tournamentId: "t-1",
      seq: 2,
      name: "Round 2",
      abbreviation: "R2",
      stage: "preliminary",
      drawType: "random",
      drawStatus: "none",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      createdAt: "2026-11-24T01:00:00.000Z",
    },
    {
      id: "r-qf",
      tournamentId: "t-1",
      seq: 3,
      name: "Final",
      abbreviation: "F",
      stage: "elimination",
      drawType: "elimination",
      drawStatus: "draft",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      breakCategoryIds: ["bc-open"],
      createdAt: "2026-11-24T02:00:00.000Z",
    },
  ];

  const teams = makeTeams().map((team, idx) =>
    idx < 4 ? { ...team, breakStatus: "breaking" as const, breakCategoryIds: ["bc-open"] } : team,
  );

  const debates: Debate[] = [
    makeDebate("d-1", "r-1", 1, 0, "adj-1", 1),
    makeDebate("d-2", "r-1", 1, 4, "adj-2", 2),
    makeDebate("d-qf", "r-qf", 3, 0, "adj-3", 3),
  ];

  const ballots: BallotSubmission[] = [
    {
      id: "b-1",
      tournamentId: "t-1",
      roundId: "r-1",
      debateId: "d-2",
      version: 1,
      confirmed: false,
      discarded: false,
      submitterType: "tabroom",
      timestamp: "2026-11-24T10:00:00.000Z",
      speakerScores: {
        OG: [
          { speakerId: "spk-9", speakerName: "Speaker 9", position: 1, score: 78 },
          { speakerId: "spk-10", speakerName: "Speaker 10", position: 2, score: 77 },
        ],
        OO: [
          { speakerId: "spk-11", speakerName: "Speaker 11", position: 1, score: 76 },
          { speakerId: "spk-12", speakerName: "Speaker 12", position: 2, score: 75 },
        ],
        CG: [
          { speakerId: "spk-13", speakerName: "Speaker 13", position: 1, score: 74 },
          { speakerId: "spk-14", speakerName: "Speaker 14", position: 2, score: 73 },
        ],
        CO: [
          { speakerId: "spk-15", speakerName: "Speaker 15", position: 1, score: 72 },
          { speakerId: "spk-16", speakerName: "Speaker 16", position: 2, score: 71 },
        ],
      },
      teamScores: {
        OG: { side: "OG", teamId: "team-5", points: 3, totalSpeakerScore: 155, rank: 1 },
        OO: { side: "OO", teamId: "team-6", points: 2, totalSpeakerScore: 151, rank: 2 },
        CG: { side: "CG", teamId: "team-7", points: 1, totalSpeakerScore: 147, rank: 3 },
        CO: { side: "CO", teamId: "team-8", points: 0, totalSpeakerScore: 143, rank: 4 },
      },
    } as unknown as BallotSubmission,
    {
      id: "b-qf",
      tournamentId: "t-1",
      roundId: "r-qf",
      debateId: "d-qf",
      version: 1,
      confirmed: true,
      discarded: false,
      submitterType: "tabroom",
      timestamp: "2026-11-24T12:00:00.000Z",
      speakerScores: {
        OG: [
          { speakerId: "spk-1", speakerName: "Speaker 1", position: 1, score: 78 },
          { speakerId: "spk-2", speakerName: "Speaker 2", position: 2, score: 77 },
        ],
        OO: [
          { speakerId: "spk-3", speakerName: "Speaker 3", position: 1, score: 76 },
          { speakerId: "spk-4", speakerName: "Speaker 4", position: 2, score: 75 },
        ],
        CG: [
          { speakerId: "spk-5", speakerName: "Speaker 5", position: 1, score: 74 },
          { speakerId: "spk-6", speakerName: "Speaker 6", position: 2, score: 73 },
        ],
        CO: [
          { speakerId: "spk-7", speakerName: "Speaker 7", position: 1, score: 72 },
          { speakerId: "spk-8", speakerName: "Speaker 8", position: 2, score: 71 },
        ],
      },
      teamScores: {
        OG: { side: "OG", teamId: "team-1", points: 3, totalSpeakerScore: 155, rank: 1 },
        OO: { side: "OO", teamId: "team-2", points: 2, totalSpeakerScore: 151, rank: 2 },
        CG: { side: "CG", teamId: "team-3", points: 1, totalSpeakerScore: 147, rank: 3 },
        CO: { side: "CO", teamId: "team-4", points: 0, totalSpeakerScore: 143, rank: 4 },
      },
    } as unknown as BallotSubmission,
  ];

  return createTournamentState(
    {
      id: "t-1",
      name: "Catalog Test Open",
      shortName: "CTO",
      slug: "catalog-test",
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
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
    },
    {
      rounds,
      teams,
      adjudicators: [
        { id: "adj-1", tournamentId: "t-1", name: "Adj 1", baseScore: 9, trainee: false, independent: false, conflicts: [] },
        { id: "adj-2", tournamentId: "t-1", name: "Adj 2", baseScore: 8, trainee: false, independent: false, conflicts: [] },
        { id: "adj-3", tournamentId: "t-1", name: "Adj 3", baseScore: 7, trainee: false, independent: false, conflicts: [] },
        { id: "adj-4", tournamentId: "t-1", name: "Adj 4", baseScore: 6, trainee: false, independent: false, conflicts: [] },
      ],
      institutions: [
        {
          id: "inst-1",
          tournamentId: "t-1",
          name: "University 1",
          code: "U1",
          coaches: [{ id: "coach-1", name: "Coach One", email: "coach@example.org" }],
        } satisfies Institution,
        { id: "inst-unused", tournamentId: "t-1", name: "Unused Institution", code: "UI" },
      ],
      venues: [
        { id: "v-1", tournamentId: "t-1", name: "Room 101", priority: 10 },
        { id: "v-2", tournamentId: "t-1", name: "Room 102", priority: 9 },
        { id: "v-3", tournamentId: "t-1", name: "Room 103", priority: 8 },
        { id: "v-unused", tournamentId: "t-1", name: "Unused Room", priority: 1 },
      ],
      motions: [
        {
          id: "motion-1",
          tournamentId: "t-1",
          text: "This House would expand public transport.",
          infoSlide: "Public transport improves access.",
          rounds: ["r-1", "r-2"],
          released: false,
        } satisfies Motion,
        {
          id: "motion-unused",
          tournamentId: "t-1",
          text: "Unused motion",
          rounds: ["r-1"],
          released: false,
        } satisfies Motion,
      ],
      debates,
      ballots,
      breakCategories,
    },
  );
}

describe("AI change catalogue", () => {
  it("covers exactly every registry op in AI_PROPOSABLE_CATEGORIES together with EXCLUDED_CHANGE_TYPES", () => {
    const registry = defaultRegistry();
    const expectedOps = registry
      .list()
      .filter((def) => AI_PROPOSABLE_CATEGORIES.has(def.category))
      .map((def) => ({ type: def.type, category: def.category }))
      .sort((a, b) => a.type.localeCompare(b.type));

    const catalogTypes = CHANGE_CATALOG.map((entry) => entry.type);
    const excludedTypes = EXCLUDED_CHANGE_TYPES.map((entry) => entry.type);
    expect(new Set(catalogTypes).size).toBe(catalogTypes.length);
    expect(new Set(excludedTypes).size).toBe(excludedTypes.length);

    const overlap = catalogTypes.filter((type) => getExcludedChangeType(type) !== undefined);
    expect(overlap).toEqual([]);

    for (const excluded of EXCLUDED_CHANGE_TYPES) {
      expect(excluded.reason.trim().length).toBeGreaterThan(0);
    }

    const combined = [
      ...CHANGE_CATALOG.map((entry) => ({ type: entry.type, category: entry.category })),
      ...EXCLUDED_CHANGE_TYPES.map((entry) => ({ type: entry.type, category: entry.category })),
    ].sort((a, b) => a.type.localeCompare(b.type));

    expect(combined).toEqual(expectedOps);
    expect(listChangeSummaries().map((s) => s.type)).toEqual(catalogTypes);
  });

  it("documents only caller-supplied fields and provides well-formed examples", () => {
    for (const entry of CHANGE_CATALOG) {
      expect(entry.summary.trim().length).toBeGreaterThan(0);
      expect(entry.summary).not.toContain("\n");
      expect(getChangeCatalogEntry(entry.type)).toBe(entry);

      const fieldNames = new Set(entry.fields.map((field) => field.name));
      for (const field of entry.fields) {
        for (const pattern of FORBIDDEN_INTERNAL_FIELD_PATTERNS) {
          expect(field.name, `${entry.type}.${field.name}`).not.toMatch(pattern);
        }
        if (field.required) {
          expect(Object.prototype.hasOwnProperty.call(entry.example, field.name), `${entry.type} example missing ${field.name}`).toBe(true);
        }
      }
      for (const key of Object.keys(entry.example)) {
        expect(fieldNames.has(key), `${entry.type} example has undocumented key ${key}`).toBe(true);
      }
    }
  });

  it("executes every example payload cleanly against the op engine", () => {
    const registry = defaultRegistry();
    const base = makeCatalogTestState();

    // Preconditions adjusted only for mutually-exclusive state transitions (e.g. lock vs unlock,
    // break.compute vs break.clear, ops on debates without ballots).
    const noBallotsOnD2 = { ...base, ballots: [] };
    const lockedR1 = {
      ...noBallotsOnD2,
      rounds: noBallotsOnD2.rounds.map((r) => (r.id === "r-1" ? { ...r, drawStatus: "locked" as const } : r)),
    };
    const releasedR1 = {
      ...noBallotsOnD2,
      rounds: noBallotsOnD2.rounds.map((r) => (r.id === "r-1" ? { ...r, drawStatus: "released" as const } : r)),
    };
    const noQfDrawForBreak = {
      ...base,
      rounds: base.rounds.map((r) => (r.id === "r-qf" ? { ...r, drawStatus: "none" as const } : r)),
      debates: base.debates.filter((d) => d.roundId !== "r-qf"),
      ballots: base.ballots.filter((b) => b.roundId !== "r-qf"),
    };
    const readyBreakNoOverride = {
      ...noQfDrawForBreak,
      rounds: noQfDrawForBreak.rounds.map((r) => (r.stage === "preliminary" ? { ...r, completed: true } : r)),
      breakCategories: noQfDrawForBreak.breakCategories.map((c) => ({ ...c, breakSize: 4 })),
      debates: [
        ...noQfDrawForBreak.debates,
        makeDebate("d-2b", "r-2", 2, 0, "adj-1"),
        makeDebate("d-2c", "r-2", 2, 4, "adj-2"),
      ],
      ballots: [
        ...noQfDrawForBreak.ballots.map((b) => ({ ...b, confirmed: true })),
        {
          ...base.ballots[0]!,
          id: "b-r1-d1",
          roundId: "r-1",
          debateId: "d-1",
          confirmed: true,
          teamScores: {
            OG: { side: "OG", teamId: "team-1", points: 3, totalSpeakerScore: 155, rank: 1 },
            OO: { side: "OO", teamId: "team-2", points: 2, totalSpeakerScore: 151, rank: 2 },
            CG: { side: "CG", teamId: "team-3", points: 1, totalSpeakerScore: 147, rank: 3 },
            CO: { side: "CO", teamId: "team-4", points: 0, totalSpeakerScore: 143, rank: 4 },
          },
        } as unknown as BallotSubmission,
        {
          ...base.ballots[0]!,
          id: "b-r2-1",
          roundId: "r-2",
          debateId: "d-2b",
          confirmed: true,
          teamScores: {
            OG: { side: "OG", teamId: "team-1", points: 3, totalSpeakerScore: 155, rank: 1 },
            OO: { side: "OO", teamId: "team-2", points: 2, totalSpeakerScore: 151, rank: 2 },
            CG: { side: "CG", teamId: "team-3", points: 1, totalSpeakerScore: 147, rank: 3 },
            CO: { side: "CO", teamId: "team-4", points: 0, totalSpeakerScore: 143, rank: 4 },
          },
        } as unknown as BallotSubmission,
        {
          ...base.ballots[0]!,
          id: "b-r2-2",
          roundId: "r-2",
          debateId: "d-2c",
          confirmed: true,
        } as unknown as BallotSubmission,
      ],
    };

    const stateByType: Record<string, TournamentState> = {
      "draw.generate": {
        ...noBallotsOnD2,
        rounds: noBallotsOnD2.rounds.map((r) => (r.id === "r-1" ? { ...r, completed: false } : r)),
        teams: noBallotsOnD2.teams.filter((t) => !t.isSwing),
        debates: noBallotsOnD2.debates.filter((d) => d.roundId !== "r-1"),
      },
      "draw.update_debate": noBallotsOnD2,
      "draw.move_team": noBallotsOnD2,
      "draw.swap_teams": noBallotsOnD2,
      "draw.lock": noBallotsOnD2,
      "draw.unlock": lockedR1,
      "draw.release_teams": noBallotsOnD2,
      "draw.release": noBallotsOnD2,
      "draw.unrelease": releasedR1,
      "swing.create": base,
      "swing.toggle_round": base,
      "allocation.auto": noBallotsOnD2,
      "allocation.assign_manual": noBallotsOnD2,
      "allocation.swap_rooms": noBallotsOnD2,
      "allocation.preformed_save": noBallotsOnD2,
      "allocation.preformed_autofill": {
        ...noBallotsOnD2,
        rounds: noBallotsOnD2.rounds.map((r) =>
          r.id === "r-1"
            ? {
                ...r,
                preformedPanels: [
                  { id: "panel-1", chairId: "adj-1", panellistIds: [], traineeIds: [], importance: 5 },
                ],
              }
            : r,
        ),
      },
      "ballot.enter": base,
      "ballot.confirm": base,
      "ballot.discard": base,
      "ballot.intake_record": base,
      "break.categories_save": noQfDrawForBreak,
      "break.team_override": base,
      "break.compute": readyBreakNoOverride,
      "break.clear": noQfDrawForBreak,
      "elimination.advance": base,
      "release.set_gate": base,
      "release.tab_bundle": base,
      "team.create": base,
      "team.update": base,
      "team.delete": base,
      "adjudicator.create": base,
      "adjudicator.update": base,
      "adjudicator.delete": base,
      "institution.create": base,
      "institution.update": base,
      "institution.delete": base,
      "venue.create": base,
      "venue.update": base,
      "venue.delete": base,
      "motion.create": base,
      "motion.update": base,
      "motion.delete": base,
      "motion.set_round_status": base,
      "settings.update": base,
    };

    for (const entry of CHANGE_CATALOG) {
      const state = stateByType[entry.type];
      expect(state, `missing fixture state for ${entry.type}`).toBeDefined();
      const result = applyOp(state!, { type: entry.type, payload: entry.example }, HOST_ACTOR, registry);
      expect(result, `${entry.type} failed: ${result.ok ? "" : result.errors.join("; ")}`).toMatchObject({ ok: true });

      if (["participants", "motions", "venues", "tournament"].includes(entry.category)) {
        const proposal = applyOp(
          state!,
          {
            type: "proposal.create",
            payload: { id: `proposal-${entry.type}`, op: { type: entry.type, payload: entry.example } },
          },
          AI_ACTOR,
          registry,
        );
        expect(proposal, `${entry.type} proposal creation failed`).toMatchObject({ ok: true });
        if (proposal.ok) {
          const accepted = applyOp(
            proposal.state,
            { type: "proposal.accept", payload: { proposalId: `proposal-${entry.type}` } },
            HOST_ACTOR,
            registry,
          );
          expect(accepted, `${entry.type} proposal acceptance failed: ${accepted.ok ? "" : accepted.errors.join("; ")}`).toMatchObject({ ok: true });
          if (accepted.ok) {
            expect(accepted.state.proposals.find((item) => item.id === `proposal-${entry.type}`)?.status)
              .toBe("accepted");
          }
        }
      }
    }
  });

  it("documents every ReleaseGateName accepted by release.set_gate without missing any", () => {
    const entry = getChangeCatalogEntry("release.set_gate");
    expect(entry).toBeDefined();
    const gateField = entry!.fields.find((field) => field.name === "gate");
    expect(gateField).toBeDefined();

    const documentedGates = Array.from(
      gateField!.description.matchAll(/'([a-zA-Z0-9_]+)'/g),
      (match) => match[1]!,
    );
    expect(new Set(documentedGates).size).toBe(documentedGates.length);
    expect([...documentedGates].sort()).toEqual([...RELEASE_GATE_NAMES].sort());
    expect(documentedGates).toContain("break");
    expect(documentedGates).toContain("break_category_published");

    const registry = defaultRegistry();
    const base = makeCatalogTestState();
    for (const gate of documentedGates) {
      const isBreak = gate === "break" || gate === "break_category_published";
      const okResult = applyOp(
        base,
        {
          type: "release.set_gate",
          payload: isBreak
            ? { gate, categoryId: "bc-open", released: true }
            : { gate, released: true },
        },
        HOST_ACTOR,
        registry,
      );
      expect(
        okResult,
        `release.set_gate rejected documented gate "${gate}": ${okResult.ok ? "" : okResult.errors.join("; ")}`,
      ).toMatchObject({ ok: true });

      if (isBreak) {
        const missingCategory = applyOp(
          base,
          { type: "release.set_gate", payload: { gate, released: true } },
          HOST_ACTOR,
          registry,
        );
        expect(missingCategory).toMatchObject({ ok: false, code: "INVALID" });
      }
    }
  });
});
