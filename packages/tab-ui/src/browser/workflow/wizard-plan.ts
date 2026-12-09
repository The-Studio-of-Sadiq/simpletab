import {
  createRoundRecord,
  newRoundId,
} from "@simpletab/core/features/tournament/application/rounds";
import {
  buildBreakCategories,
  defaultPreferences,
  eliminationRoundCount,
  eliminationRoundLabels,
  getRulesPreset,
  RULES_PRESETS,
  rulesPresetPreferences,
  scoreDefaultsFor,
  type BreakDraft,
  type PrelimDrawRule,
  type RulesPreset,
} from "@simpletab/core/lib/setup/presets";
import { recordKey, type OpRequest, type OpRound, type RecordKey } from "@simpletab/core/ops";
import type { BreakCategoriesSavePayload } from "@simpletab/core/ops/breaks/breaks";
import type { RoundCreatePayload } from "@simpletab/core/ops/setup/rounds";
import type { SettingsUpdatePayload } from "@simpletab/core/ops/setup/settings";
import type {
  BreakCategory,
  TournamentFormat,
  TournamentPreferences,
} from "@simpletab/core/types";
import type {
  CreateTournamentParams,
  OnlineSettings,
  ProjectedState,
  SimpleTabFormatChoice,
} from "@simpletab/host/lib/common/host-protocol";

export type WizardFormatId = Exclude<TournamentFormat, "poly">;

export const WIZARD_FORMATS: readonly WizardFormatId[] = [
  "bp",
  "uadc",
  "australs",
  "wsdc",
  "custom_2team",
];

export const DEFAULT_WIZARD_PRELIM_ROUNDS = 4;

export interface ExtraBreakCategoryDraft {
  name: string;
  breakSize: number;
}

export interface WizardOnlineAddons {
  ballotPortal: boolean;
  livePublicSite: boolean;
  githubArchive: boolean;
  onlineRegistration: boolean;
}

export interface WizardAnswers {
  name: string;
  shortName: string;
  slug: string;
  directory: string;
  format: WizardFormatId;
  presetId: string;
  minSpeakerScore: number;
  maxSpeakerScore: number;
  stepSpeakerScore: number;
  replyScoresEnabled: boolean;
  minReplyScore: number;
  maxReplyScore: number;
  prelimRounds: number;
  drawRule: PrelimDrawRule;
  openBreakSize: number;
  openReserveSize: number;
  extraBreakCategories: ExtraBreakCategoryDraft[];
  publicDraw: boolean;
  publicResults: boolean;
  publicStandings: boolean;
  publicMotions: boolean;
  onlineAddons: WizardOnlineAddons;
}

export type WizardFollowUpOp =
  | (OpRequest<SettingsUpdatePayload> & { type: "settings.update" })
  | (OpRequest<BreakCategoriesSavePayload> & { type: "break.categories_save" })
  | (OpRequest<RoundCreatePayload> & { type: "round.create" });

export function presetsForWizardFormat(format: WizardFormatId): RulesPreset[] {
  return RULES_PRESETS.filter((preset) => preset.format === format);
}

export function simpleTabFormatChoiceFor(format: WizardFormatId): SimpleTabFormatChoice {
  return format === "bp" ? "bp" : "two-team";
}

export function teamsInDebateForFormat(format: WizardFormatId): number {
  return format === "bp" ? 4 : 2;
}

export function wizardDefaultsFor(
  format: WizardFormatId,
  presetId?: string,
): Omit<WizardAnswers, "name" | "shortName" | "slug" | "directory"> {
  const matchingPresets = presetsForWizardFormat(format);
  const candidate = getRulesPreset(presetId);
  const preset =
    candidate !== undefined && candidate.format === format
      ? candidate
      : matchingPresets[0];

  const base = defaultPreferences(format);
  const scores = scoreDefaultsFor(format);
  const presetPrefs = preset !== undefined ? rulesPresetPreferences(preset) : {};
  const merged: TournamentPreferences = {
    ...base,
    ...scores,
    ...presetPrefs,
  };

  const drawRule: PrelimDrawRule =
    merged.drawRule === "bracket" ? "random" : merged.drawRule;

  return {
    format,
    presetId: preset?.id ?? format,
    minSpeakerScore: merged.minSpeakerScore,
    maxSpeakerScore: merged.maxSpeakerScore,
    stepSpeakerScore: merged.stepSpeakerScore,
    replyScoresEnabled: merged.replyScoresEnabled,
    minReplyScore: merged.minReplyScore,
    maxReplyScore: merged.maxReplyScore,
    prelimRounds: DEFAULT_WIZARD_PRELIM_ROUNDS,
    drawRule,
    openBreakSize: teamsInDebateForFormat(format) === 4 ? 8 : 4,
    openReserveSize: 0,
    extraBreakCategories: [],
    publicDraw: merged.publicDraw,
    publicResults: merged.publicResults,
    publicStandings: merged.publicStandings,
    publicMotions: merged.publicMotions,
    onlineAddons: {
      ballotPortal: false,
      livePublicSite: false,
      githubArchive: false,
      onlineRegistration: false,
    },
  };
}

export function toCreateTournamentParams(
  answers: Pick<
    WizardAnswers,
    "name" | "slug" | "format" | "presetId" | "prelimRounds" | "directory"
  >,
): CreateTournamentParams {
  return {
    name: answers.name.trim(),
    slug: answers.slug.trim(),
    format: simpleTabFormatChoiceFor(answers.format),
    presetId: answers.presetId,
    prelimRounds: answers.prelimRounds,
    directory: answers.directory.trim(),
  };
}

function sameBreakCategories(
  left: readonly BreakCategory[],
  right: readonly BreakCategory[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((a, idx) => {
    const b = right[idx];
    if (b === undefined) {
      return false;
    }
    return (
      a.id === b.id &&
      a.name === b.name &&
      a.slug === b.slug &&
      a.breakSize === b.breakSize &&
      a.reserveSize === b.reserveSize &&
      a.isGeneral === b.isGeneral
    );
  });
}

export interface PlanWizardOptions {
  createRoundId?: (
    tournamentId: string,
    roundSeq: number,
    existing: Iterable<Pick<OpRound, "id">>,
  ) => string;
}

/**
 * Computes the minimal ordered sequence of host ops to run right after `createTournament`
 * returns `createdState`, submitting only what differs from what creation already produced.
 */
export function planWizardFollowUpOps(
  answers: WizardAnswers,
  createdState: ProjectedState,
  options: PlanWizardOptions = {},
): WizardFollowUpOp[] {
  const ops: WizardFollowUpOp[] = [];
  const prefs = createdState.tournament.preferences;

  const changedPrefs: Partial<TournamentPreferences> = {};
  if (!Object.is(answers.minSpeakerScore, prefs.minSpeakerScore)) {
    changedPrefs.minSpeakerScore = answers.minSpeakerScore;
  }
  if (!Object.is(answers.maxSpeakerScore, prefs.maxSpeakerScore)) {
    changedPrefs.maxSpeakerScore = answers.maxSpeakerScore;
  }
  if (!Object.is(answers.stepSpeakerScore, prefs.stepSpeakerScore)) {
    changedPrefs.stepSpeakerScore = answers.stepSpeakerScore;
  }
  if (answers.replyScoresEnabled !== prefs.replyScoresEnabled) {
    changedPrefs.replyScoresEnabled = answers.replyScoresEnabled;
  }
  if (answers.replyScoresEnabled) {
    if (!Object.is(answers.minReplyScore, prefs.minReplyScore)) {
      changedPrefs.minReplyScore = answers.minReplyScore;
    }
    if (!Object.is(answers.maxReplyScore, prefs.maxReplyScore)) {
      changedPrefs.maxReplyScore = answers.maxReplyScore;
    }
  }
  if (answers.drawRule !== prefs.drawRule) {
    changedPrefs.drawRule = answers.drawRule;
  }
  if (answers.publicDraw !== prefs.publicDraw) {
    changedPrefs.publicDraw = answers.publicDraw;
  }
  if (answers.publicResults !== prefs.publicResults) {
    changedPrefs.publicResults = answers.publicResults;
  }
  if (answers.publicStandings !== prefs.publicStandings) {
    changedPrefs.publicStandings = answers.publicStandings;
  }
  if (answers.publicMotions !== prefs.publicMotions) {
    changedPrefs.publicMotions = answers.publicMotions;
  }

  const trimmedShortName = answers.shortName.trim();
  const shortNameChanged =
    trimmedShortName.length > 0 &&
    trimmedShortName !== (createdState.tournament.shortName ?? "");

  if (shortNameChanged || Object.keys(changedPrefs).length > 0) {
    const tournamentKey = recordKey("tournament", createdState.tournament.id);
    ops.push({
      type: "settings.update",
      payload: {
        preferences: changedPrefs,
        ...(shortNameChanged ? { shortName: trimmedShortName } : {}),
      },
      expectedVersions: {
        [tournamentKey]: createdState.versions[tournamentKey] ?? 0,
      },
    });
  }

  const breakDrafts: BreakDraft[] = [
    {
      key: "open",
      name: "Open",
      breakSize: answers.openBreakSize,
      reserveSize: answers.openReserveSize,
      isGeneral: true,
    },
    ...answers.extraBreakCategories.map((extra, idx) => ({
      key: `extra-${idx + 1}`,
      name: extra.name.trim(),
      breakSize: extra.breakSize,
      reserveSize: 0,
      isGeneral: false,
    })),
  ];

  const builtCategories = buildBreakCategories(createdState.tournament.id, breakDrafts);
  const existingOpen =
    createdState.breakCategories.find((cat) => cat.isGeneral) ??
    createdState.breakCategories[0];
  const desiredCategories: BreakCategory[] =
    existingOpen !== undefined
      ? builtCategories.map((cat, idx) =>
          idx === 0
            ? {
                ...cat,
                id: existingOpen.id,
                slug: existingOpen.slug,
                seq: existingOpen.seq,
                priority: existingOpen.priority,
              }
            : cat,
        )
      : builtCategories;

  if (!sameBreakCategories(createdState.breakCategories, desiredCategories)) {
    const expectedVersions: Record<RecordKey, number> = {};
    for (const cat of createdState.breakCategories) {
      const key = recordKey("breakCategory", cat.id);
      expectedVersions[key] = createdState.versions[key] ?? 0;
    }
    ops.push({
      type: "break.categories_save",
      payload: { categories: desiredCategories },
      expectedVersions,
    });
  }

  const teamsInDebate =
    prefs.teamsInDebate || teamsInDebateForFormat(answers.format);
  const maxBreakSize = Math.max(
    answers.openBreakSize,
    ...answers.extraBreakCategories.map((extra) => extra.breakSize),
  );
  const neededElimCount = eliminationRoundCount(maxBreakSize, teamsInDebate);
  const desiredElimLabels = eliminationRoundLabels(neededElimCount);
  const existingElims = createdState.rounds.filter(
    (round) => round.stage === "elimination" && round.cancelled !== true,
  );
  const missingElimLabels = desiredElimLabels.filter(
    (label) =>
      !existingElims.some(
        (round) =>
          round.abbreviation.toLowerCase() === label.abbr.toLowerCase() ||
          round.name.toLowerCase() === label.name.toLowerCase(),
      ),
  );

  if (missingElimLabels.length > 0) {
    const createId = options.createRoundId ?? newRoundId;
    let nextSeq =
      createdState.rounds.reduce((max, round) => Math.max(max, round.seq), 0) + 1;
    let existingRounds: Pick<OpRound, "id">[] = [...createdState.rounds];

    for (const label of missingElimLabels) {
      const id = createId(createdState.tournament.id, nextSeq, existingRounds);
      const created = createRoundRecord({
        tournamentId: createdState.tournament.id,
        roundSeq: nextSeq,
        name: label.name,
        abbr: label.abbr,
        stage: "elimination",
        id,
      });
      const round: OpRound = {
        ...created,
        createdAt: createdState.tournament.createdAt,
      };
      ops.push({
        type: "round.create",
        payload: { round },
      });
      existingRounds = [...existingRounds, round];
      nextSeq += 1;
    }
  }

  return ops;
}

/**
 * Returns the OnlineSettings patch if any add-on was enabled in the wizard, or null when all are
 * off so no host call is made.
 */
export function planWizardOnlinePatch(
  answers: Pick<WizardAnswers, "onlineAddons">,
): Partial<OnlineSettings> | null {
  const { ballotPortal, livePublicSite, githubArchive, onlineRegistration } =
    answers.onlineAddons;
  if (!ballotPortal && !livePublicSite && !githubArchive && !onlineRegistration) {
    return null;
  }
  return {
    ...(ballotPortal ? { ballotPortal: true } : {}),
    ...(livePublicSite ? { livePublicSite: true } : {}),
    ...(githubArchive ? { githubArchive: true } : {}),
    ...(onlineRegistration ? { onlineRegistration: true } : {}),
  };
}
