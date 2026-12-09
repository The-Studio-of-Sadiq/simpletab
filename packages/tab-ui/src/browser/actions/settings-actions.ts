import {
  createRoundRecord,
  newRoundId,
} from "@simpletab/core/features/tournament/application/rounds";
import {
  lockedSettingsFields,
  type RuleOverride,
} from "@simpletab/core/features/tournament/application/stateGuards";
import { planPresetApply } from "@simpletab/core/lib/setup/configTransfer";
import {
  eliminationRoundLabels,
  getRulesPreset,
  RULES_PRESETS,
} from "@simpletab/core/lib/setup/presets";
import { recordKey, type OpRound, type RecordKey } from "@simpletab/core/ops";
import type {
  Tournament,
  TournamentFormat,
  TournamentPreferences,
} from "@simpletab/core/types";
import type {
  ProjectedState,
  SubmitResult,
} from "@simpletab/host/lib/common/host-protocol";
import { t } from "../i18n";
import { stateHasPermission } from "../lib/permissions";
import type { TournamentStoreSnapshot } from "../store/tournament-store";
import { defineAction, type ActionContext } from "./action";
import { inputNumber, inputRequired } from "./prompt-helpers";

/** Widget id of the Settings page. */
export const SETTINGS_PAGE = "simpletab-settings-widget";

function stateOf(ctx: ActionContext): ProjectedState {
  const state = ctx.store.getState();
  if (state === null) {
    throw new Error(t("common.noTournamentPrompt"));
  }
  return state;
}

function canEditSettings(snapshot: TournamentStoreSnapshot): boolean {
  return (
    snapshot.state !== null &&
    snapshot.status.open &&
    stateHasPermission(snapshot.state, "settings.edit")
  );
}

function tournamentVersions(state: ProjectedState): Record<RecordKey, number> {
  const key = recordKey("tournament", state.tournament.id);
  return { [key]: state.versions[key] ?? 0 };
}

export interface UpdateSettingsArgs {
  preferences: Partial<TournamentPreferences>;
  removePreferenceKeys?: (keyof TournamentPreferences)[];
  name?: string;
  shortName?: string;
  format?: Tournament["format"];
  override?: RuleOverride;
}

export const updateSettingsAction = defineAction<UpdateSettingsArgs, SubmitResult>({
  id: "simpletab.settings.update",
  labelKey: "action.settings.update",
  page: SETTINGS_PAGE,
  isEnabled: canEditSettings,
  async prompt(ctx) {
    const state = stateOf(ctx);
    const name = await inputRequired(ctx, t("settings.fieldName"), state.tournament.name);
    if (name === undefined) {
      return undefined;
    }
    return name === state.tournament.name
      ? { preferences: {} }
      : { name, preferences: {} };
  },
  run(ctx, args) {
    const state = stateOf(ctx);
    return ctx.store.submit({
      type: "settings.update",
      payload: {
        preferences: args.preferences,
        ...(args.removePreferenceKeys !== undefined && args.removePreferenceKeys.length > 0
          ? { removePreferenceKeys: args.removePreferenceKeys }
          : {}),
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.shortName !== undefined ? { shortName: args.shortName } : {}),
        ...(args.format !== undefined ? { format: args.format } : {}),
        ...(args.override !== undefined ? { override: args.override } : {}),
      },
      expectedVersions: tournamentVersions(state),
    });
  },
});

export interface ResaveBallotsArgs {
  changedKeys: (keyof TournamentPreferences)[];
}

export const resaveBallotsAction = defineAction<ResaveBallotsArgs, SubmitResult>({
  id: "simpletab.settings.resave-ballots",
  labelKey: "action.settings.resaveBallots",
  page: SETTINGS_PAGE,
  isEnabled(snapshot) {
    return (
      canEditSettings(snapshot) &&
      snapshot.state !== null &&
      snapshot.state.ballots.some((ballot) => !ballot.discarded)
    );
  },
  async prompt(ctx) {
    const confirmed = await ctx.prompts.confirm(
      t("action.settings.resaveBallots"),
      t("settings.resaveBallotsConfirm"),
    );
    if (!confirmed) {
      return undefined;
    }
    return {
      changedKeys: [
        "minSpeakerScore",
        "maxSpeakerScore",
        "stepSpeakerScore",
        "minReplyScore",
        "maxReplyScore",
      ],
    };
  },
  run(ctx, args) {
    const state = stateOf(ctx);
    const versions: Record<RecordKey, number> = {
      ...tournamentVersions(state),
    };
    for (const ballot of state.ballots) {
      const key = recordKey("ballot", ballot.id);
      versions[key] = state.versions[key] ?? 0;
    }
    for (const debate of state.debates) {
      const key = recordKey("debate", debate.id);
      versions[key] = state.versions[key] ?? 0;
    }
    return ctx.store.submit({
      type: "settings.resave_ballots",
      payload: {
        changedKeys: args.changedKeys,
      },
      expectedVersions: versions,
    });
  },
});

export interface AddEliminationRoundsArgs {
  categoryId: string;
  count: number;
}

export const addEliminationRoundsAction = defineAction<AddEliminationRoundsArgs, SubmitResult>({
  id: "simpletab.settings.add-elimination-rounds",
    labelKey: "action.settings.addEliminationRounds",
    page: SETTINGS_PAGE,
    isEnabled(snapshot) {
      return (
        snapshot.state !== null &&
        snapshot.status.open &&
        (stateHasPermission(snapshot.state, "rounds.manage") ||
          stateHasPermission(snapshot.state, "settings.edit")) &&
        snapshot.state.breakCategories.length > 0
      );
    },
    async prompt(ctx) {
      const state = stateOf(ctx);
      if (state.breakCategories.length === 0) {
        return undefined;
      }
      const categoryId = await ctx.prompts.pick(
        state.breakCategories.map((cat) => ({ label: cat.name, value: cat.id })),
        t("settings.elimCategoryLabel"),
      );
      if (categoryId === undefined) {
        return undefined;
      }
      const count = await inputNumber(ctx, t("settings.elimCountLabel"), 1, {
        integer: true,
        min: 1,
        max: 8,
      });
      if (count === undefined) {
        return undefined;
      }
      return { categoryId, count };
    },
    async run(ctx, args) {
      const state = stateOf(ctx);
      const category = state.breakCategories.find((item) => item.id === args.categoryId);
      if (category === undefined) {
        return { ok: false, code: "INVALID", errors: [t("settings.elimCategoryRequired")] };
      }
      if (!Number.isInteger(args.count) || args.count < 1 || args.count > 8) {
        return { ok: false, code: "INVALID", errors: [t("settings.elimCountInvalid")] };
      }
      const labels = eliminationRoundLabels(args.count);
      let nextSeq = state.rounds.reduce((max, round) => Math.max(max, round.seq), 0) + 1;
      let existingRounds: Pick<OpRound, "id">[] = [...state.rounds];
      let lastResult: SubmitResult = {
        ok: true,
        seq: state.seq,
        writes: [],
        committedPayload: null,
      };
      for (const label of labels) {
        const roundId = newRoundId(state.tournament.id, nextSeq, existingRounds);
        const created = createRoundRecord({
          tournamentId: state.tournament.id,
          roundSeq: nextSeq,
          name: label.name,
          abbr: label.abbr,
          stage: "elimination",
          id: roundId,
        });
        const round: OpRound = {
          ...created,
          breakCategoryIds: [category.id],
        };
        const res = await ctx.store.submit({
          type: "round.create",
          payload: { round },
        });
        if (!res.ok) {
          return res;
        }
        lastResult = res;
        existingRounds = [...existingRounds, round];
        nextSeq += 1;
      }
      return lastResult;
    },
  });

export interface ApplyPresetArgs {
  presetId: string;
  override?: RuleOverride;
}

export const applyPresetAction = defineAction<ApplyPresetArgs, SubmitResult>({
  id: "simpletab.settings.apply-preset",
  labelKey: "action.settings.applyPreset",
  page: SETTINGS_PAGE,
  isEnabled: canEditSettings,
  async prompt(ctx) {
    const presetId = await ctx.prompts.pick(
      RULES_PRESETS.filter((preset) => preset.format !== "poly").map((preset) => ({
        label: preset.label,
        description: preset.blurb,
        value: preset.id,
      })),
      t("settings.presetLabel"),
    );
    if (presetId === undefined) {
      return undefined;
    }
    const confirmed = await ctx.prompts.confirm(
      t("action.settings.applyPreset"),
      t("settings.presetConfirmPrompt"),
    );
    return confirmed ? { presetId } : undefined;
  },
  run(ctx, args) {
    const state = stateOf(ctx);
    const preset = getRulesPreset(args.presetId);
    if (preset === undefined || preset.format === "poly") {
      return Promise.resolve({
        ok: false,
        code: "INVALID",
        errors: [t("settings.presetUnknown")],
      });
    }
    const plan = planPresetApply(
      {
        format: state.tournament.format as TournamentFormat,
        preferences: state.tournament.preferences,
      },
      preset,
      {
        lockedFields: lockedSettingsFields(state.ballots, state.rounds),
        hasDebates: state.debates.length > 0,
      },
    );
    if (plan.errors.length > 0) {
      return Promise.resolve({
        ok: false,
        code: "INVALID",
        errors: plan.errors,
      });
    }
    if (plan.changes.length === 0) {
      return Promise.resolve({
        ok: true,
        seq: state.seq,
        writes: [],
        committedPayload: null,
      });
    }
    const changedPreferences: Record<string, unknown> = {};
    let nextFormat: TournamentFormat | undefined;
    for (const change of plan.changes) {
      if (change.key === "format") {
        nextFormat = change.to as TournamentFormat;
      } else {
        changedPreferences[change.key] = change.to;
      }
    }
    return ctx.store.submit({
      type: "settings.update",
      payload: {
        preferences: changedPreferences as Partial<TournamentPreferences>,
        ...(nextFormat !== undefined ? { format: nextFormat } : {}),
        ...(args.override !== undefined ? { override: args.override } : {}),
      },
      expectedVersions: tournamentVersions(state),
    });
  },
});

export interface CreateRoundArgs {
  round: OpRound;
}

export const createRoundAction = defineAction<CreateRoundArgs, SubmitResult>({
  id: "simpletab.settings.create-round",
  labelKey: "action.settings.createRound",
  page: SETTINGS_PAGE,
  isEnabled(snapshot) {
    return (
      snapshot.state !== null &&
      snapshot.status.open &&
      (stateHasPermission(snapshot.state, "rounds.manage") ||
        stateHasPermission(snapshot.state, "settings.edit"))
    );
  },
  async prompt(ctx) {
    const state = stateOf(ctx);
    const name = await inputRequired(ctx, t("action.settings.roundNamePrompt"), undefined);
    if (name === undefined) {
      return undefined;
    }
    const abbr = await inputRequired(ctx, t("action.settings.roundAbbrPrompt"), undefined);
    if (abbr === undefined) {
      return undefined;
    }
    const stage = await ctx.prompts.pick(
      [
        { label: t("action.settings.stagePreliminary"), value: "preliminary" as const },
        { label: t("action.settings.stageElimination"), value: "elimination" as const },
      ],
      t("action.settings.roundStagePrompt"),
    );
    if (stage === undefined) {
      return undefined;
    }
    const nextSeq = state.rounds.reduce((max, round) => Math.max(max, round.seq), 0) + 1;
    const roundId = newRoundId(state.tournament.id, nextSeq, state.rounds);
    const round = createRoundRecord({
      tournamentId: state.tournament.id,
      roundSeq: nextSeq,
      name: name.trim(),
      abbr: abbr.trim(),
      stage,
      defaultDrawRule: state.tournament.preferences.drawRule,
      id: roundId,
    });
    return { round };
  },
  run(ctx, { round }) {
    return ctx.store.submit({
      type: "round.create",
      payload: { round },
    });
  },
});

export const SETTINGS_ACTIONS = [
  updateSettingsAction,
  resaveBallotsAction,
  addEliminationRoundsAction,
  createRoundAction,
  applyPresetAction,
] as const;
