import {
  AI_PROPOSABLE_CATEGORIES,
  AI_REFUSED_CHANGE_TYPES,
} from "../../host/src/node/cli-server";

export type AiProposableCategory =
  | "draw"
  | "allocation"
  | "ballot"
  | "break"
  | "releases"
  | "participants"
  | "motions"
  | "venues"
  | "tournament";

export interface ChangeFieldSpec {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly description: string;
}

export interface ChangeCatalogEntry {
  readonly type: string;
  readonly category: AiProposableCategory;
  readonly summary: string;
  readonly description: string;
  readonly expectedRecordKeys: readonly string[];
  readonly fields: readonly ChangeFieldSpec[];
  readonly example: Record<string, unknown>;
}

export interface ExcludedChangeType {
  readonly type: string;
  readonly category: AiProposableCategory;
  readonly reason: string;
}

const OVERRIDE_FIELD: ChangeFieldSpec = {
  name: "override",
  type: "{ reason: string }",
  required: false,
  description: "Optional override reason when an overridable rule guard triggers.",
};

/**
 * Operations meant only for undo inverses or internal service/QR ingestion. Excluded from the AI
 * catalogue so AI agents cannot submit restore or service-only operations.
 */
export const EXCLUDED_CHANGE_TYPES: readonly ExcludedChangeType[] = [
  {
    type: "draw.restore",
    category: "draw",
    reason: "Undo inverse emitted by the host for draw.generate/draw.restore; people undo from the changelog.",
  },
  {
    type: "allocation.restore",
    category: "allocation",
    reason: "Undo inverse emitted by the host for allocation.auto/allocation.restore; people undo from the changelog.",
  },
  {
    type: "ballot.receive_online",
    category: "ballot",
    reason: "Internal online inbox and host-verified QR intake op, not sent by a user screen directly.",
  },
  ...Array.from(AI_REFUSED_CHANGE_TYPES, ([type, refusal]) => ({
    type,
    category: refusal.category,
    reason: refusal.reason,
  })),
];

/**
 * Caller-supplied field schemas and realistic examples for every op a person may propose in
 * `AI_PROPOSABLE_CATEGORIES`. Internal host/undo fields (`previous...`, `restore...`,
 * `generated...`, host-filled timestamps) are intentionally omitted.
 */
export const CHANGE_CATALOG: readonly ChangeCatalogEntry[] = [
  {
    type: "draw.generate",
    category: "draw",
    summary: "Generate a draw for a round using a numeric seed.",
    description:
      "Generates matchups for one round deterministically from the given numeric seed.",
    expectedRecordKeys: ["round:<roundId>", "tournament:<tournamentId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID to draw." },
      { name: "seed", type: "number", required: true, description: "Finite numeric seed for deterministic draw generation." },
      {
        name: "discardExisting",
        type: "boolean",
        required: false,
        description: "Set true to discard existing ballots when regenerating a round that already has results.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
      seed: 4242,
    },
  },
  {
    type: "draw.update_debate",
    category: "draw",
    summary: "Update a debate's venue, schedule time, motion, or postponed status.",
    description:
      "Replaces a debate record (keeping id and roundId unchanged) to adjust room/venue, motion, scheduled time, or postponed flag.",
    expectedRecordKeys: ["debate:<debateId>"],
    fields: [
      {
        name: "debate",
        type: "Debate",
        required: true,
        description: "Updated Debate object read from simpletab_read (area='draw'), keeping id and roundId unchanged.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      debate: {
        id: "d-1",
        tournamentId: "t-1",
        roundId: "r-1",
        roundSeq: 1,
        bracket: 0,
        roomRank: 1,
        importance: 1,
        sidesConfirmed: true,
        flags: [],
        venueId: "v-1",
        venueName: "Room 101",
        teams: {
          OG: { side: "OG", teamId: "team-1", teamName: "Team 1" },
          OO: { side: "OO", teamId: "team-2", teamName: "Team 2" },
          CG: { side: "CG", teamId: "team-3", teamName: "Team 3" },
          CO: { side: "CO", teamId: "team-4", teamName: "Team 4" },
        },
        adjudicators: {
          chairId: "adj-1",
          chairName: "Chair Judge",
          panellistIds: [],
          panellistNames: [],
          traineeIds: [],
          traineeNames: [],
        },
        resultStatus: "none",
      },
    },
  },
  {
    type: "draw.move_team",
    category: "draw",
    summary: "Move a team between a debate slot and the unassigned pool or another slot.",
    description:
      "Moves a team from a debate slot or the unassigned pool to another debate slot (swapping if occupied) or back to the pool.",
    expectedRecordKeys: ["debate:<fromDebateId>", "debate:<toDebateId>", "team:<teamId>"],
    fields: [
      {
        name: "pick",
        type: "{ teamId: string, teamName: string, from: { kind: 'pool' } | { kind: 'slot', debateId: string, side: DebateSide } }",
        required: true,
        description: "The team being moved and its source location.",
      },
      {
        name: "target",
        type: "{ kind: 'pool' } | { kind: 'slot', debateId: string, side: DebateSide }",
        required: true,
        description: "Destination debate slot or unassigned pool.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      pick: {
        teamId: "team-1",
        teamName: "Team 1",
        from: { kind: "slot", debateId: "d-1", side: "OG" },
      },
      target: { kind: "slot", debateId: "d-2", side: "OO" },
    },
  },
  {
    type: "draw.swap_teams",
    category: "draw",
    summary: "Swap the teams assigned to two debate slots in the same round.",
    description:
      "Swaps the teams occupying two debate slots (either within one debate or across two debates in the same round).",
    expectedRecordKeys: ["debate:<slotA.debateId>", "debate:<slotB.debateId>"],
    fields: [
      {
        name: "slotA",
        type: "{ debateId: string, side: DebateSide }",
        required: true,
        description: "First occupied debate slot (e.g. side 'OG', 'OO', 'CG', 'CO', 'AFF', 'NEG').",
      },
      {
        name: "slotB",
        type: "{ debateId: string, side: DebateSide }",
        required: true,
        description: "Second occupied debate slot in the same round.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      slotA: { debateId: "d-1", side: "OG" },
      slotB: { debateId: "d-2", side: "CO" },
    },
  },
  {
    type: "draw.lock",
    category: "draw",
    summary: "Confirm (lock) a round's draft draw without releasing it.",
    description: "Transitions a round's draw status from 'draft' to 'locked'.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID whose draw status is 'draft'." },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "draw.unlock",
    category: "draw",
    summary: "Unlock a locked draw back to draft status.",
    description: "Transitions a round's draw status from 'locked' back to 'draft'.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID whose draw status is 'locked'." },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "draw.release_teams",
    category: "draw",
    summary: "Release a round's draw to teams only.",
    description: "Transitions a round's draw status to 'teams_released' after draw validation guards pass.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID ready to release to teams." },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "draw.release",
    category: "draw",
    summary: "Release a round's draw publicly.",
    description: "Transitions a round's draw status to 'released' after draw validation guards pass.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID ready for public draw release." },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "draw.unrelease",
    category: "draw",
    summary: "Unrelease a round's draw back to locked status.",
    description: "Transitions a released or teams-released draw back to 'locked'.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID whose draw is currently released." },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "swing.create",
    category: "draw",
    summary: "Create a swing team for a preliminary round.",
    description: "Creates a composite swing team available for the specified preliminary round.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Preliminary round ID for the swing team." },
      { name: "name", type: "string", required: true, description: "Unique team name for the swing team." },
      {
        name: "speakers",
        type: "Array<{ name: string, sourceSpeakerId?: string }>",
        required: true,
        description: "Speakers matching the tournament's substantive speaker count.",
      },
      { name: "teamId", type: "string", required: false, description: "Optional explicit team ID." },
    ],
    example: {
      roundId: "r-1",
      name: "Swing 1",
      speakers: [{ name: "Reserve A" }, { name: "Reserve B" }],
    },
  },
  {
    type: "swing.toggle_round",
    category: "draw",
    summary: "Enable or disable an existing swing team for a preliminary round.",
    description: "Sets or toggles whether an existing swing team is drawn in a given preliminary round.",
    expectedRecordKeys: ["team:<teamId>"],
    fields: [
      { name: "teamId", type: "string", required: true, description: "ID of an existing swing team (isSwing === true)." },
      { name: "roundId", type: "string", required: true, description: "Preliminary round ID." },
      { name: "enabled", type: "boolean", required: false, description: "Explicit target state; toggles if omitted." },
    ],
    example: {
      teamId: "swing-r-1-1",
      roundId: "r-2",
      enabled: true,
    },
  },
  {
    type: "allocation.auto",
    category: "allocation",
    summary: "Automatically allocate adjudicators (and required venues) for a round.",
    description: "Runs the deterministic adjudicator allocator for all debates in the round.",
    expectedRecordKeys: ["debate:<debateId>..."],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID with existing debates." },
      { name: "panelSize", type: "integer", required: true, description: "Target number of adjudicators per panel (>= 1)." },
      {
        name: "settings",
        type: "{ panelSizing?: 'fixed' | 'by_priority' }",
        required: false,
        description: "Optional panel sizing strategy override.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      roundId: "r-1",
      panelSize: 3,
    },
  },
  {
    type: "allocation.assign_manual",
    category: "allocation",
    summary: "Assign a debate's chair, panellists, and trainees manually.",
    description: "Sets the adjudicator panel for one debate directly by adjudicator IDs.",
    expectedRecordKeys: ["debate:<debateId>"],
    fields: [
      { name: "debateId", type: "string", required: true, description: "Debate ID to update." },
      { name: "chairId", type: "string", required: false, description: "Adjudicator ID for chair (omit for no chair)." },
      { name: "panellistIds", type: "string[]", required: true, description: "Adjudicator IDs assigned as panellists." },
      { name: "traineeIds", type: "string[]", required: true, description: "Adjudicator IDs assigned as trainees." },
      OVERRIDE_FIELD,
    ],
    example: {
      debateId: "d-1",
      chairId: "adj-1",
      panellistIds: ["adj-2", "adj-3"],
      traineeIds: [],
    },
  },
  {
    type: "allocation.swap_rooms",
    category: "allocation",
    summary: "Swap adjudicator panels or move specific adjudicators between two debates.",
    description:
      "Swaps the full adjudicator panels between two debates in the same round, or applies explicit adjudicator moves between them.",
    expectedRecordKeys: ["debate:<debateIdA>", "debate:<debateIdB>"],
    fields: [
      { name: "debateIdA", type: "string", required: true, description: "First debate ID." },
      { name: "debateIdB", type: "string", required: true, description: "Second debate ID in the same round." },
      {
        name: "moves",
        type: "Array<{ adjudicatorId: string, fromDebateId: string, toDebateId: string, toRole: 'chair' | 'panellist' | 'trainee' }>",
        required: false,
        description: "Optional specific adjudicator moves between debateIdA and debateIdB; swaps entire panels if omitted.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      debateIdA: "d-1",
      debateIdB: "d-2",
    },
  },
  {
    type: "allocation.preformed_save",
    category: "allocation",
    summary: "Save or clear preformed adjudicator panels on a round.",
    description: "Stores the round's preformed panels list, or clears preformed panels when clearPreformedPanels is true.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round ID." },
      {
        name: "panels",
        type: "Array<{ id: string, chairId?: string, panellistIds: string[], traineeIds: string[], importance: number }>",
        required: true,
        description: "Full list of preformed panels for the round (pass [] with clearPreformedPanels: true to clear).",
      },
      {
        name: "clearPreformedPanels",
        type: "boolean",
        required: false,
        description: "Pass true to remove preformed panels from the round.",
      },
    ],
    example: {
      roundId: "r-1",
      panels: [
        {
          id: "panel-1",
          chairId: "adj-1",
          panellistIds: ["adj-2"],
          traineeIds: [],
          importance: 5,
        },
      ],
    },
  },
  {
    type: "allocation.preformed_autofill",
    category: "allocation",
    summary: "Auto-fill preformed adjudicator panels for a round.",
    description: "Fills open slots in preformed panels for a non-cancelled round using available adjudicators.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Non-cancelled round ID." },
      {
        name: "panels",
        type: "Array<{ id: string, chairId?: string, panellistIds: string[], traineeIds: string[], importance: number }>",
        required: false,
        description: "Optional starting panels; uses the round's saved preformedPanels when omitted.",
      },
    ],
    example: {
      roundId: "r-1",
    },
  },
  {
    type: "ballot.enter",
    category: "ballot",
    summary: "Enter a draft or confirmed ballot for a debate.",
    description: "Submits a full ballot record (speaker scores, team ranks/points, and confirmation status) for one debate.",
    expectedRecordKeys: ["debate:<debateId>"],
    fields: [
      {
        name: "ballot",
        type: "OpBallotSubmission",
        required: true,
        description:
          "Ballot object with id, tournamentId, roundId, debateId, version (>= 1), confirmed, discarded (false), submitterType ('tabroom'), speakerScores, teamScores, and timestamp.",
      },
      OVERRIDE_FIELD,
    ],
    example: {
      ballot: {
        id: "ballot-d-1-v1",
        tournamentId: "t-1",
        roundId: "r-1",
        debateId: "d-1",
        version: 1,
        confirmed: false,
        discarded: false,
        submitterType: "tabroom",
        timestamp: "2026-11-24T10:00:00.000Z",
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
      },
    },
  },
  {
    type: "ballot.confirm",
    category: "ballot",
    summary: "Confirm an unconfirmed ballot as the debate's official result.",
    description: "Marks an unconfirmed, non-discarded ballot confirmed and unconfirms any prior confirmed ballot on that debate.",
    expectedRecordKeys: ["ballot:<ballotId>", "debate:<debateId>"],
    fields: [
      { name: "ballotId", type: "string", required: true, description: "ID of an unconfirmed, non-discarded ballot." },
      OVERRIDE_FIELD,
    ],
    example: {
      ballotId: "b-1",
    },
  },
  {
    type: "ballot.discard",
    category: "ballot",
    summary: "Discard an active ballot.",
    description: "Marks a ballot discarded and updates the debate's result status accordingly.",
    expectedRecordKeys: ["ballot:<ballotId>", "debate:<debateId>"],
    fields: [
      { name: "ballotId", type: "string", required: true, description: "ID of a non-discarded ballot." },
      OVERRIDE_FIELD,
    ],
    example: {
      ballotId: "b-1",
    },
  },
  {
    type: "ballot.intake_record",
    category: "ballot",
    summary: "Record receipt of a printed paper ballot sheet by sheet code.",
    description: "Records physical receipt of a printed paper ballot sheet for a round.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "sheetCode", type: "string", required: true, description: "Printed ballot sheet code (e.g. 'B1-SR73CDR9')." },
      { name: "roundId", type: "string", required: true, description: "Round ID the sheet belongs to." },
      { name: "receivedByName", type: "string", required: false, description: "Optional name of the person receiving the sheet." },
    ],
    example: {
      sheetCode: "B1-SR73CDR9",
      roundId: "r-1",
    },
  },
  {
    type: "break.categories_save",
    category: "break",
    summary: "Create, update, or remove break categories.",
    description: "Saves the full list of tournament break categories after validating sizes, slugs, and deletion guards.",
    expectedRecordKeys: ["breakCategory:<categoryId>..."],
    fields: [
      {
        name: "categories",
        type: "BreakCategory[]",
        required: true,
        description:
          "Complete break category array (id, tournamentId, name, slug, seq, breakSize, reserveSize, isGeneral, priority, optional maxPerInstitution, limit, qualificationRule, teamOverrides).",
      },
    ],
    example: {
      categories: [
        {
          id: "bc-open",
          tournamentId: "t-1",
          name: "Open",
          slug: "open",
          seq: 1,
          breakSize: 8,
          reserveSize: 2,
          isGeneral: true,
          priority: 1,
          qualificationRule: "standard",
        },
      ],
    },
  },
  {
    type: "break.team_override",
    category: "break",
    summary: "Set or clear a team's manual break eligibility override in a category.",
    description: "Sets a manual break override for one team in a break category, or clears it with null.",
    expectedRecordKeys: ["breakCategory:<categoryId>", "team:<teamId>"],
    fields: [
      { name: "categoryId", type: "string", required: true, description: "Break category ID." },
      { name: "teamId", type: "string", required: true, description: "Team ID." },
      {
        name: "override",
        type: "'include' | 'ineligible' | 'withdrawn' | 'different_break' | 'disqualified' | 'lost_coin_toss' | null",
        required: true,
        description: "Override reason or null to clear.",
      },
    ],
    example: {
      categoryId: "bc-open",
      teamId: "team-1",
      override: "ineligible",
    },
  },
  {
    type: "break.compute",
    category: "break",
    summary: "Compute and snapshot breaking and reserve teams for a break category.",
    description: "Calculates breaking teams, reserve teams, and elimination round assignments for a break category.",
    expectedRecordKeys: ["tournament:<tournamentId>", "breakCategory:<categoryId>"],
    fields: [
      { name: "categoryId", type: "string", required: true, description: "Break category ID to compute." },
      OVERRIDE_FIELD,
    ],
    example: {
      categoryId: "bc-open",
    },
  },
  {
    type: "break.clear",
    category: "break",
    summary: "Clear the generated break for a break category.",
    description: "Removes a category's generated break snapshot and clears team/round break assignments when no elimination draw exists.",
    expectedRecordKeys: ["breakCategory:<categoryId>"],
    fields: [
      { name: "categoryId", type: "string", required: true, description: "Break category ID whose break should be cleared." },
    ],
    example: {
      categoryId: "bc-open",
    },
  },
  {
    type: "elimination.advance",
    category: "break",
    summary: "Advance winning teams from a completed elimination round to the next stage.",
    description: "Advances winners from an elimination round once every debate has a confirmed ballot.",
    expectedRecordKeys: ["round:<roundId>"],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Completed elimination round ID." },
    ],
    example: {
      roundId: "r-qf",
    },
  },
  {
    type: "release.set_gate",
    category: "releases",
    summary: "Turn a single public release gate on or off.",
    description: "Sets a public tab/results/list release gate (or a specific break category release gate) on or off.",
    expectedRecordKeys: ["tournament:<tournamentId>", "breakCategory:<categoryId> (for break gates)"],
    fields: [
      {
        name: "gate",
        type: "ReleaseGateName",
        required: true,
        description:
          "Release gate name: 'tab_team', 'tab_speaker', 'tab_replies', 'tab_speaker_categories', 'tab_adjudicator', 'tab_break_categories', 'tab_motions', 'results_all_rounds', 'break', 'break_category_published', 'public_participants', 'public_institutions', 'public_adjudicator_core', 'public_breaking_adjudicators', 'public_ballots', 'public_private_ballots', 'public_record_pages', 'public_side_allocations', 'public_bracket', 'public_diversity', 'public_veto_statistics', or 'public_feedback_progress' (plus camelCase aliases 'teamTab', 'speakerTab', 'repliesTab', 'speakerCategoryTabs', 'allResults', 'participants', 'institutions', 'adjudicatorCore', 'breakingAdjudicators', 'adjudicatorTab', 'ballots', 'privateBallots', 'breakCategoryTabs', 'recordPages', 'sideAllocations', 'bracket', 'diversity', 'vetoStatistics', 'feedbackProgress', 'motionTab').",
      },
      { name: "released", type: "boolean", required: true, description: "True to release publicly, false to hide." },
      {
        name: "categoryId",
        type: "string",
        required: false,
        description: "Break category ID, required when gate is 'break' or 'break_category_published'.",
      },
    ],
    example: {
      gate: "tab_team",
      released: true,
    },
  },
  {
    type: "release.tab_bundle",
    category: "releases",
    summary: "Release the full post-tournament tab bundle.",
    description: "Releases team/speaker/adjudicator/motion tabs, all round results, ballots, and the listed break categories together.",
    expectedRecordKeys: ["tournament:<tournamentId>", "breakCategory:<categoryId>..."],
    fields: [
      {
        name: "breakCategoryIds",
        type: "string[]",
        required: true,
        description: "Break category IDs to publish in the tab bundle.",
      },
    ],
    example: {
      breakCategoryIds: ["bc-open"],
    },
  },
  {
    type: "team.create",
    category: "participants",
    summary: "Create a team with its speakers.",
    description: "Create a complete team record. On create, read any existing records first; hidden link secrets are never accepted.",
    expectedRecordKeys: ["team:<teamId>"],
    fields: [
      { name: "team", type: "Team", required: true, description: "Complete team record, including speakers, breakCategories, and speakerCategories." },
    ],
    example: {
      team: {
        id: "team-new",
        tournamentId: "t-1",
        name: "New University",
        shortName: "NU",
        speakers: [{ id: "speaker-new-1", name: "Amina Rahman" }, { id: "speaker-new-2", name: "Rafi Ahmed" }],
        breakCategories: ["bc-open"],
        speakerCategories: [],
      },
    },
  },
  {
    type: "team.update",
    category: "participants",
    summary: "Update a team's record.",
    description: "Read the team first, then send the whole record with its id. Hidden fields (including link secrets and speaker secrets) are kept automatically.",
    expectedRecordKeys: ["team:<team.id>"],
    fields: [
      { name: "team", type: "Team", required: true, description: "The complete Team object from simpletab_read (area='teams'), with only intended changes." },
    ],
    example: {
      team: {
        id: "team-1",
        tournamentId: "t-1",
        name: "Updated Team 1",
        shortName: "T1",
        breakCategories: ["bc-open"],
        speakerCategories: [],
        speakers: [{ id: "spk-1", name: "Speaker 1" }, { id: "spk-2", name: "Speaker 2" }],
      },
    },
  },
  {
    type: "team.delete",
    category: "participants",
    summary: "Delete an unused team.",
    description: "Read the team first and verify it is not in active tournament data; deletion may be refused when the team has results or feedback.",
    expectedRecordKeys: ["team:<teamId>"],
    fields: [
      { name: "teamId", type: "string", required: true, description: "ID of the team to delete." },
    ],
    example: { teamId: "swing-r-1-1" },
  },
  {
    type: "adjudicator.create",
    category: "participants",
    summary: "Create an adjudicator.",
    description: "Create a complete adjudicator record. Hidden scores and link secrets are stripped; the base score starts at 5, and a person sets the real one.",
    expectedRecordKeys: ["adjudicator:<adjudicatorId>"],
    fields: [
      { name: "adjudicator", type: "Adjudicator", required: true, description: "Complete record with id, tournamentId, name, baseScore, trainee, independent, and conflicts." },
    ],
    example: {
      adjudicator: {
        id: "adj-new",
        tournamentId: "t-1",
        name: "New Adjudicator",
        baseScore: 5,
        trainee: false,
        independent: false,
        conflicts: [],
      },
    },
  },
  {
    type: "adjudicator.update",
    category: "participants",
    summary: "Update an adjudicator's record.",
    description: "Read the adjudicator first, then send the whole record with its id. Hidden fields, including scores and link secrets, are kept automatically.",
    expectedRecordKeys: ["adjudicator:<adjudicator.id>"],
    fields: [
      { name: "adjudicator", type: "Adjudicator", required: true, description: "The complete Adjudicator object from simpletab_read (area='adjudicators'), with only intended changes." },
    ],
    example: {
      adjudicator: {
        id: "adj-1",
        tournamentId: "t-1",
        name: "Updated Adjudicator",
        baseScore: 0,
        trainee: false,
        independent: false,
        conflicts: [],
      },
    },
  },
  {
    type: "adjudicator.delete",
    category: "participants",
    summary: "Delete an unused adjudicator.",
    description: "Read the adjudicator first and verify it is not assigned or used in results; deletion may be refused while referenced.",
    expectedRecordKeys: ["adjudicator:<adjudicatorId>"],
    fields: [
      { name: "adjudicatorId", type: "string", required: true, description: "ID of the adjudicator to delete." },
    ],
    example: { adjudicatorId: "adj-4" },
  },
  {
    type: "institution.create",
    category: "participants",
    summary: "Create an institution.",
    description: "Create a complete institution record. Coach contact details may be supplied explicitly.",
    expectedRecordKeys: ["institution:<institutionId>"],
    fields: [
      { name: "institution", type: "Institution", required: true, description: "Complete institution record with id, tournamentId, name, and code." },
    ],
    example: {
      institution: {
        id: "inst-new",
        tournamentId: "t-1",
        name: "New University",
        code: "NU",
        coaches: [{ id: "coach-new", name: "Amina Rahman", email: "amina@example.org" }],
      },
    },
  },
  {
    type: "institution.update",
    category: "participants",
    summary: "Update an institution's record.",
    description: "Read the institution first, then send the whole record with its id. Hidden coach fields are kept automatically unless explicitly supplied.",
    expectedRecordKeys: ["institution:<institution.id>"],
    fields: [
      { name: "institution", type: "Institution", required: true, description: "The complete Institution object from simpletab_read (area='institutions'), with only intended changes." },
    ],
    example: {
      institution: {
        id: "inst-1",
        tournamentId: "t-1",
        name: "Updated University",
        code: "UU",
        coaches: [{ id: "coach-1", name: "Amina Rahman" }],
      },
    },
  },
  {
    type: "institution.delete",
    category: "participants",
    summary: "Delete an unused institution.",
    description: "Read the institution first and verify that no teams, adjudicators, ballots, or debates depend on it.",
    expectedRecordKeys: ["institution:<institutionId>"],
    fields: [
      { name: "institutionId", type: "string", required: true, description: "ID of the institution to delete." },
    ],
    example: { institutionId: "inst-unused" },
  },
  {
    type: "venue.create",
    category: "venues",
    summary: "Create a room.",
    description: "Create a complete venue record with its priority and optional room constraints.",
    expectedRecordKeys: ["venue:<venueId>"],
    fields: [
      { name: "venue", type: "Venue", required: true, description: "Complete Venue record with id, tournamentId, name, and priority." },
    ],
    example: { venue: { id: "venue-new", tournamentId: "t-1", name: "Room 201", priority: 5 } },
  },
  {
    type: "venue.update",
    category: "venues",
    summary: "Update a room's record.",
    description: "Read the venue first, then send the whole record with its id; hidden fields are kept automatically.",
    expectedRecordKeys: ["venue:<venue.id>"],
    fields: [
      { name: "venue", type: "Venue", required: true, description: "The complete Venue object from simpletab_read (area='venues'), with only intended changes." },
    ],
    example: { venue: { id: "v-1", tournamentId: "t-1", name: "Updated Room", priority: 10 } },
  },
  {
    type: "venue.delete",
    category: "venues",
    summary: "Delete an unused room.",
    description: "Read the venue first and verify it is not assigned to a debate; deletion may be refused when it is referenced.",
    expectedRecordKeys: ["venue:<venueId>"],
    fields: [
      { name: "venueId", type: "string", required: true, description: "ID of the venue to delete." },
    ],
    example: { venueId: "v-unused" },
  },
  {
    type: "motion.create",
    category: "motions",
    summary: "Create a motion.",
    description: "Create a complete motion record; its round IDs must exist.",
    expectedRecordKeys: ["motion:<motionId>", "round:<roundId>..."],
    fields: [
      { name: "motion", type: "Motion", required: true, description: "Complete Motion record with id, tournamentId, text, rounds, and released." },
    ],
    example: { motion: { id: "motion-new", tournamentId: "t-1", text: "This House would expand public transport.", rounds: ["r-1"], released: false } },
  },
  {
    type: "motion.update",
    category: "motions",
    summary: "Update a motion's record.",
    description: "Read the motion first, then send the whole record with its id. Hidden fields are kept automatically.",
    expectedRecordKeys: ["motion:<motion.id>", "round:<roundId>..."],
    fields: [
      { name: "motion", type: "Motion", required: true, description: "The complete Motion object from simpletab_read (area='motions'), with only intended changes." },
    ],
    example: { motion: { id: "motion-1", tournamentId: "t-1", text: "Updated motion text", rounds: ["r-1"], released: false } },
  },
  {
    type: "motion.delete",
    category: "motions",
    summary: "Delete an unused motion.",
    description: "Read the motion first and verify it is not referenced by a live ballot; deletion may be refused when referenced.",
    expectedRecordKeys: ["motion:<motionId>"],
    fields: [
      { name: "motionId", type: "string", required: true, description: "ID of the motion to delete." },
    ],
    example: { motionId: "motion-unused" },
  },
  {
    type: "motion.set_round_status",
    category: "motions",
    summary: "Advance or withdraw a round's motion-release status.",
    description: "Read the round and its motions first; only valid status transitions are accepted.",
    expectedRecordKeys: ["round:<roundId>", "motion:<motionId>..."],
    fields: [
      { name: "roundId", type: "string", required: true, description: "Round whose motions status is changing." },
      { name: "status", type: "MotionsStatus", required: true, description: "Target status: not_released, info_slides_released, or motions_released." },
    ],
    example: { roundId: "r-2", status: "info_slides_released" },
  },
  {
    type: "settings.update",
    category: "tournament",
    summary: "Patch tournament settings.",
    description: "This is a patch: only supplied settings fields change. Rule changes after results exist may be refused.",
    expectedRecordKeys: ["tournament:<tournamentId>"],
    fields: [
      { name: "preferences", type: "Partial<TournamentPreferences>", required: true, description: "Patch containing only preference keys to change." },
      { name: "name", type: "string", required: false, description: "Optional tournament name patch." },
      { name: "shortName", type: "string", required: false, description: "Optional tournament short name patch." },
      { name: "format", type: "'bp' | 'two_team'", required: false, description: "Optional supported format patch; only BP and two-team are accepted." },
    ],
    example: { preferences: { publicDraw: false } },
  },
];

for (const entry of CHANGE_CATALOG) {
  if (!AI_PROPOSABLE_CATEGORIES.has(entry.category)) {
    throw new Error(`Catalogue entry ${entry.type} has non-AI category ${entry.category}.`);
  }
}

const CATALOG_BY_TYPE: ReadonlyMap<string, ChangeCatalogEntry> = new Map(
  CHANGE_CATALOG.map((entry) => [entry.type, entry]),
);

const EXCLUDED_BY_TYPE: ReadonlyMap<string, ExcludedChangeType> = new Map(
  EXCLUDED_CHANGE_TYPES.map((entry) => [entry.type, entry]),
);

export const VALID_CHANGE_TYPES: readonly string[] = CHANGE_CATALOG.map((entry) => entry.type);

export function getChangeCatalogEntry(type: string): ChangeCatalogEntry | undefined {
  return CATALOG_BY_TYPE.get(type);
}

export function getExcludedChangeType(type: string): ExcludedChangeType | undefined {
  return EXCLUDED_BY_TYPE.get(type);
}

export function listChangeSummaries(): Array<{
  type: string;
  category: AiProposableCategory;
  summary: string;
}> {
  return CHANGE_CATALOG.map(({ type, category, summary }) => ({ type, category, summary }));
}
