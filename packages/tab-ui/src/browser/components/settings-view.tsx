import {
  checkSettingsChange,
  lockedSettingsFields,
  type RuleOverride,
} from "@simpletab/core/features/tournament/application/stateGuards";
import { planPresetApply } from "@simpletab/core/lib/setup/configTransfer";
import {
  eliminationRoundLabels,
  getRulesPreset,
  RULES_PRESETS,
} from "@simpletab/core/lib/setup/presets";
import {
  ALL_SPEAKER_METRICS,
  ALL_TEAM_METRICS,
  BP_ONLY_SPEAKER_METRICS,
  BP_ONLY_TEAM_METRICS,
  EXTRA_ONLY_TEAM_METRICS,
  REPEATABLE_TEAM_METRICS,
  SPEAKER_METRIC_LABELS,
  TEAM_METRIC_LABELS,
  TWO_TEAM_ONLY_SPEAKER_METRICS,
  TWO_TEAM_ONLY_TEAM_METRICS,
} from "@simpletab/core/lib/standings/metrics";
import {
  resolveSpeakerPrecedence,
  resolveTeamPrecedence,
} from "@simpletab/core/lib/standings/precedence";
import type {
  AdjudicatorPanelStrategy,
  ConflictAvoidance,
  OddBracketMethod,
  PairingMethod,
  PanelSizingMode,
  PreformedPanelPlacement,
  PullupRestriction,
  SpeakerMetricId,
  TeamMetricId,
  TournamentFormat,
  TournamentPreferences,
} from "@simpletab/core/types";
import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { openSetupPageAction } from "../actions/navigation-actions";
import {
  addEliminationRoundsAction,
  applyPresetAction,
  resaveBallotsAction,
  updateSettingsAction,
  type UpdateSettingsArgs,
} from "../actions/settings-actions";
import { t } from "../i18n";
import { stateHasPermission } from "../lib/permissions";
import type { PageNavigateHandler } from "../workflow/page-navigation";
import { BreakCategoryEditor } from "./break-category-editor";
import { EmptyState } from "./empty-state";
import { InlineOpError, type InlineOpErrorData } from "./inline-op-error";
import { LockBanner } from "./lock-banner";

export interface SettingsViewProps {
  state: ProjectedState | null;
  status: HostStatus;
  run: ActionRunner;
  onNavigate?: PageNavigateHandler;
}

const MAX_PRECEDENCE_LENGTH = 8;

const SCORE_RECHECK_KEYS: readonly (keyof TournamentPreferences)[] = [
  "minSpeakerScore",
  "maxSpeakerScore",
  "stepSpeakerScore",
  "minReplyScore",
  "maxReplyScore",
];

type DrawRuleValue = TournamentPreferences["drawRule"];
type SideAllocationValue = TournamentPreferences["sideAllocationRule"];
type TeamNameDisplayValue = NonNullable<TournamentPreferences["teamNameDisplay"]>;

const DRAW_RULE_OPTIONS: readonly { value: Exclude<DrawRuleValue, "bracket">; labelKey: string }[] =
  [
    { value: "power_paired", labelKey: "settings.drawRulePowerPaired" },
    { value: "random", labelKey: "settings.drawRuleRandom" },
    { value: "round_robin", labelKey: "settings.drawRuleRoundRobin" },
  ];

const SIDE_ALLOCATION_OPTIONS: readonly {
  value: SideAllocationValue;
  labelKey: string;
  twoTeamOnly: boolean;
}[] = [
  { value: "balanced", labelKey: "settings.sideAllocationBalanced", twoTeamOnly: false },
  { value: "random", labelKey: "settings.sideAllocationRandom", twoTeamOnly: false },
  { value: "preallocated", labelKey: "settings.sideAllocationPreallocated", twoTeamOnly: true },
  { value: "manual_ballot", labelKey: "settings.sideAllocationManualBallot", twoTeamOnly: true },
];

const PAIRING_METHOD_OPTIONS: readonly { value: PairingMethod; labelKey: string }[] = [
  { value: "slide", labelKey: "settings.pairingSlide" },
  { value: "fold", labelKey: "settings.pairingFold" },
  { value: "adjacent", labelKey: "settings.pairingAdjacent" },
  { value: "fold_top_adjacent_rest", labelKey: "settings.pairingFoldTopAdjacentRest" },
  { value: "random", labelKey: "settings.pairingRandom" },
];

const ODD_BRACKET_OPTIONS: readonly { value: OddBracketMethod; labelKey: string }[] = [
  { value: "pullup_top", labelKey: "settings.oddPullupTop" },
  { value: "pullup_bottom", labelKey: "settings.oddPullupBottom" },
  { value: "pullup_middle", labelKey: "settings.oddPullupMiddle" },
  { value: "pullup_random", labelKey: "settings.oddPullupRandom" },
  { value: "intermediate", labelKey: "settings.oddIntermediate" },
  { value: "intermediate_bubble", labelKey: "settings.oddIntermediateBubble" },
  { value: "intermediate1", labelKey: "settings.oddIntermediate1" },
  { value: "intermediate2", labelKey: "settings.oddIntermediate2" },
  { value: "pullup_lowest_ds_rank", labelKey: "settings.oddPullupLowestDsRank" },
  { value: "pullup_lowest_ds_rank_npulls", labelKey: "settings.oddPullupLowestDsRankNpulls" },
];

const PULLUP_RESTRICTION_OPTIONS: readonly { value: PullupRestriction; labelKey: string }[] = [
  { value: "none", labelKey: "settings.pullupNone" },
  { value: "least_pulled", labelKey: "settings.pullupLeastPulled" },
  { value: "lowest_draw_strength_speaks", labelKey: "settings.pullupLowestSpeaks" },
  { value: "lowest_draw_strength_wins", labelKey: "settings.pullupLowestWins" },
];

const CONFLICT_AVOIDANCE_OPTIONS: readonly { value: ConflictAvoidance; labelKey: string }[] = [
  { value: "off", labelKey: "settings.conflictOff" },
  { value: "one_up_one_down", labelKey: "settings.conflictOneUpOneDown" },
  { value: "min_cost", labelKey: "settings.conflictMinCost" },
  { value: "min_cost_with_pullups", labelKey: "settings.conflictMinCostPullups" },
];

const ADJ_STRATEGY_OPTIONS: readonly { value: AdjudicatorPanelStrategy; labelKey: string }[] = [
  { value: "crabbytab_v1", labelKey: "settings.adjStrategyCrabbytab" },
  { value: "panel_average", labelKey: "settings.adjStrategyPanelAverage" },
  { value: "tabbycat_voting", labelKey: "settings.adjStrategyTabbycatVoting" },
  { value: "tabbycat_consensus", labelKey: "settings.adjStrategyTabbycatConsensus" },
];

const PANEL_SIZING_OPTIONS: readonly { value: PanelSizingMode; labelKey: string }[] = [
  { value: "fixed", labelKey: "settings.panelSizingFixed" },
  { value: "by_priority", labelKey: "settings.panelSizingByPriority" },
];

const PREFORMED_PLACEMENT_OPTIONS: readonly { value: PreformedPanelPlacement; labelKey: string }[] =
  [
    { value: "optimise", labelKey: "settings.preformedOptimise" },
    { value: "direct", labelKey: "settings.preformedDirect" },
  ];

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, idx) => item === right[idx]);
}

function parseNumberOrRaw(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function formatPlanValue(value: unknown): string {
  if (value === undefined) {
    return t("common.none");
  }
  if (typeof value === "boolean") {
    return value ? t("common.yes") : t("common.no");
  }
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join(", ");
  }
  return String(value);
}

interface CardSubmitState {
  error: InlineOpErrorData | null;
  success: string | null;
  saving: boolean;
  needsOverride: boolean;
  overrideReason: string;
  setError: React.Dispatch<React.SetStateAction<InlineOpErrorData | null>>;
  setSuccess: React.Dispatch<React.SetStateAction<string | null>>;
  setOverrideReason: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  submitUpdate: (
    buildArgs: () => UpdateSettingsArgs | null,
    onSaved?: (savedArgs: UpdateSettingsArgs) => void,
  ) => Promise<void>;
}

function isSoftGuardEligible(
  state: ProjectedState,
  args: Pick<UpdateSettingsArgs, "preferences" | "format">,
  errors: readonly string[],
): boolean {
  const nextTournament = {
    ...state.tournament,
    ...(args.format !== undefined ? { format: args.format } : {}),
    preferences: {
      ...state.tournament.preferences,
      ...args.preferences,
    },
  };
  const violations = checkSettingsChange(
    state.tournament,
    nextTournament,
    state.ballots,
    state.rounds,
  );
  if (violations.length > 0) {
    return violations.every((v) => v.overridable);
  }
  return errors.some((message) => /override/i.test(message));
}

function useSettingsCard(
  state: ProjectedState,
  run: ActionRunner,
  savedMessageKey: string,
): CardSubmitState {
  const [error, setError] = React.useState<InlineOpErrorData | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [needsOverride, setNeedsOverride] = React.useState(false);
  const [overrideReason, setOverrideReason] = React.useState("");

  React.useEffect(() => {
    setError(null);
    setSuccess(null);
    setNeedsOverride(false);
    setOverrideReason("");
  }, [state.tournament.id]);

  const clearMessages = React.useCallback((): void => {
    setError(null);
    setSuccess(null);
  }, []);

  const submitUpdate = async (
    buildArgs: () => UpdateSettingsArgs | null,
    onSaved?: (savedArgs: UpdateSettingsArgs) => void,
  ): Promise<void> => {
    setError(null);
    setSuccess(null);

    const args = buildArgs();
    if (args === null) {
      return;
    }

    const trimmedReason = overrideReason.trim();
    const payload: UpdateSettingsArgs =
      needsOverride && trimmedReason.length > 0
        ? { ...args, override: { reason: trimmedReason } }
        : args;

    setSaving(true);
    try {
      const res = await run(updateSettingsAction, payload);
      if (!res.ok) {
        const errors = res.errors ?? [];
        if (isSoftGuardEligible(state, args, errors)) {
          setNeedsOverride(true);
        }
        setError({
          code: res.code,
          errors,
          current: res.current,
        });
        return;
      }
      setNeedsOverride(false);
      setOverrideReason("");
      setSuccess(t(savedMessageKey));
      onSaved?.(payload);
    } finally {
      setSaving(false);
    }
  };

  return {
    error,
    success,
    saving,
    needsOverride,
    overrideReason,
    setError,
    setSuccess,
    setOverrideReason,
    clearMessages,
    submitUpdate,
  };
}

interface SettingsFormCardProps {
  headingId: string;
  title: string;
  description?: string;
  canEdit: boolean;
  dirty: boolean;
  card: CardSubmitState;
  overrideId: string;
  onSubmit: (event: React.FormEvent) => void;
  notice?: React.ReactNode;
  extraActions?: React.ReactNode;
  children: React.ReactNode;
}

const SettingsFormCard: React.FC<SettingsFormCardProps> = ({
  headingId,
  title,
  description,
  canEdit,
  dirty,
  card,
  overrideId,
  onSubmit,
  notice,
  extraActions,
  children,
}) => {
  return (
    <section className="simpletab-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="simpletab-subtitle">
        {title}
      </h2>
      {description !== undefined ? <p className="simpletab-hint">{description}</p> : null}

      <form className="simpletab-form" onSubmit={onSubmit} noValidate>
        <fieldset className="simpletab-fieldset" disabled={!canEdit}>
          {/* The section heading is visible above; the legend still names the group for screen readers. */}
          <legend className="simpletab-sr-only">{title}</legend>
          {children}
        </fieldset>

        {notice}

        {card.needsOverride && canEdit ? (
          <div className="simpletab-field">
            <label htmlFor={overrideId}>{t("settings.overrideReasonLabel")}</label>
            <input
              id={overrideId}
              type="text"
              value={card.overrideReason}
              placeholder={t("settings.overrideReasonPlaceholder")}
              onChange={(e) => card.setOverrideReason(e.target.value)}
            />
          </div>
        ) : null}

        <div className="simpletab-actions">
          <button
            type="submit"
            className="theia-button"
            data-action={updateSettingsAction.id}
            disabled={!canEdit || !dirty || card.saving}
          >
            {card.saving ? t("settings.saving") : t("settings.saveButton")}
          </button>
          {extraActions}
        </div>
      </form>

      {card.success !== null ? (
        <div className="simpletab-alert simpletab-alert-success" role="status">
          {card.success}
        </div>
      ) : null}
      {card.error !== null ? (
        <InlineOpError error={card.error} onDismiss={() => card.setError(null)} />
      ) : null}
    </section>
  );
};

interface PrecedenceListProps<M extends string> {
  legend: string;
  idPrefix: string;
  value: readonly M[];
  allMetrics: readonly M[];
  labels: Record<M, string>;
  repeatable?: readonly M[];
  extraOnly?: readonly M[];
  formatNote: (metric: M) => string | null;
  canEdit: boolean;
  onChange: (next: M[]) => void;
}

function PrecedenceListEditor<M extends string>({
  legend,
  idPrefix,
  value,
  allMetrics,
  labels,
  repeatable = [],
  extraOnly = [],
  formatNote,
  canEdit,
  onChange,
}: PrecedenceListProps<M>): React.ReactElement {
  const availableToAdd = React.useMemo(
    () =>
      allMetrics.filter(
        (id) =>
          !extraOnly.includes(id) &&
          (!value.includes(id) || repeatable.includes(id)),
      ),
    [allMetrics, extraOnly, repeatable, value],
  );

  const [selectedToAdd, setSelectedToAdd] = React.useState<M | "">(
    availableToAdd[0] ?? "",
  );

  React.useEffect(() => {
    if (selectedToAdd === "" || !availableToAdd.includes(selectedToAdd)) {
      setSelectedToAdd(availableToAdd[0] ?? "");
    }
  }, [availableToAdd, selectedToAdd]);

  const moveItem = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= value.length) {
      return;
    }
    const next = [...value];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) {
      next.splice(target, 0, moved);
      onChange(next);
    }
  };

  const removeItem = (index: number): void => {
    if (value.length <= 1) {
      return;
    }
    onChange(value.filter((_, idx) => idx !== index));
  };

  const addItem = (): void => {
    if (
      selectedToAdd === "" ||
      value.length >= MAX_PRECEDENCE_LENGTH ||
      !availableToAdd.includes(selectedToAdd)
    ) {
      return;
    }
    onChange([...value, selectedToAdd]);
  };

  return (
    <fieldset className="simpletab-fieldset">
      <legend>{legend}</legend>
      <ol aria-label={legend}>
        {value.map((metric, idx) => {
          const note = formatNote(metric);
          const metricLabel = labels[metric] ?? metric;
          return (
            <li key={`${metric}-${idx}`} className="simpletab-input-row">
              <span>
                {idx + 1}. {metricLabel}
                {note !== null ? ` (${note})` : ""}
              </span>
              <div className="simpletab-actions">
                <button
                  type="button"
                  className="theia-button secondary simpletab-compact-btn"
                  data-view-only
                  disabled={!canEdit || idx === 0}
                  aria-label={t("settings.precedenceMoveUp", { metric: metricLabel })}
                  onClick={() => moveItem(idx, -1)}
                >
                  {t("settings.moveUpButton")}
                </button>
                <button
                  type="button"
                  className="theia-button secondary simpletab-compact-btn"
                  data-view-only
                  disabled={!canEdit || idx === value.length - 1}
                  aria-label={t("settings.precedenceMoveDown", { metric: metricLabel })}
                  onClick={() => moveItem(idx, 1)}
                >
                  {t("settings.moveDownButton")}
                </button>
                <button
                  type="button"
                  className="theia-button secondary simpletab-compact-btn"
                  data-view-only
                  disabled={!canEdit || value.length <= 1}
                  aria-label={t("settings.precedenceRemove", { metric: metricLabel })}
                  onClick={() => removeItem(idx)}
                >
                  {t("settings.removeButton")}
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="simpletab-field">
        <label htmlFor={`${idPrefix}-add`}>{t("settings.precedenceAddLabel")}</label>
        <div className="simpletab-input-row">
          <select
            id={`${idPrefix}-add`}
            value={selectedToAdd}
            disabled={!canEdit || value.length >= MAX_PRECEDENCE_LENGTH || availableToAdd.length === 0}
            onChange={(e) => setSelectedToAdd(e.target.value as M)}
          >
            {availableToAdd.length === 0 ? (
              <option value="">{t("settings.precedenceNoneLeft")}</option>
            ) : (
              availableToAdd.map((metric) => {
                const note = formatNote(metric);
                return (
                  <option key={metric} value={metric}>
                    {labels[metric] ?? metric}
                    {note !== null ? ` (${note})` : ""}
                  </option>
                );
              })
            )}
          </select>
          <button
            type="button"
            className="theia-button secondary"
            data-view-only
            disabled={
              !canEdit ||
              value.length >= MAX_PRECEDENCE_LENGTH ||
              selectedToAdd === "" ||
              availableToAdd.length === 0
            }
            onClick={addItem}
          >
            {t("settings.addButton")}
          </button>
        </div>
      </div>
      <p className="simpletab-hint">{t("settings.precedenceLimitHint")}</p>
    </fieldset>
  );
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  state,
  status,
  run,
  onNavigate,
}) => {
  if (state === null) {
    return (
      <div className="simpletab-page">
        <div className="simpletab-header">
          <h1 className="simpletab-title">{t("settings.title")}</h1>
        </div>
        <EmptyState
          message={t("common.noTournamentPrompt")}
          actionLabel={t("common.createOrOpenTournament")}
          onAction={() => onNavigate?.("setup")}
          actionId={openSetupPageAction.id}
        />
      </div>
    );
  }

  return <LoadedSettingsView state={state} status={status} run={run} />;
};

interface LoadedSettingsViewProps {
  state: ProjectedState;
  status: HostStatus;
  run: ActionRunner;
}

const LoadedSettingsView: React.FC<LoadedSettingsViewProps> = ({ state, status, run }) => {
  const baseId = React.useId();
  const prefs = state.tournament.preferences;
  const isBp = state.tournament.format === "bp";
  const isHostOwner = state.roleId === "host_owner";
  const canEdit = stateHasPermission(state, "settings.edit");
  const hasLiveBallots = state.ballots.some((ballot) => !ballot.discarded);
  const lockedFields = React.useMemo(
    () => lockedSettingsFields(state.ballots, state.rounds),
    [state.ballots, state.rounds],
  );
  const replyLocked = lockedFields.includes("replyScoresEnabled");

  // a. Basics state
  const basicsCard = useSettingsCard(state, run, "settings.basicsSaved");
  const [name, setName] = React.useState(state.tournament.name ?? "");
  const [shortName, setShortName] = React.useState(state.tournament.shortName ?? "");
  const [teamNameDisplay, setTeamNameDisplay] = React.useState<TeamNameDisplayValue>(
    prefs.teamNameDisplay ?? "long",
  );

  // b. Scoring state
  const scoringCard = useSettingsCard(state, run, "settings.scoringSaved");
  const [minSpeakerScore, setMinSpeakerScore] = React.useState(String(prefs.minSpeakerScore));
  const [maxSpeakerScore, setMaxSpeakerScore] = React.useState(String(prefs.maxSpeakerScore));
  const [stepSpeakerScore, setStepSpeakerScore] = React.useState(String(prefs.stepSpeakerScore));
  const [replyScoresEnabled, setReplyScoresEnabled] = React.useState(prefs.replyScoresEnabled);
  const [minReplyScore, setMinReplyScore] = React.useState(String(prefs.minReplyScore));
  const [maxReplyScore, setMaxReplyScore] = React.useState(String(prefs.maxReplyScore));
  const [ballotDoubleEntry, setBallotDoubleEntry] = React.useState(prefs.ballotDoubleEntry);
  const [resaveKeys, setResaveKeys] = React.useState<(keyof TournamentPreferences)[] | null>(null);
  const [resaveSuccess, setResaveSuccess] = React.useState<string | null>(null);
  const [resaveError, setResaveError] = React.useState<InlineOpErrorData | null>(null);
  const [resavingBallots, setResavingBallots] = React.useState(false);

  // c. Draw rules state
  const drawCard = useSettingsCard(state, run, "settings.drawSaved");
  const [drawRule, setDrawRule] = React.useState<DrawRuleValue>(prefs.drawRule);
  const [sideAllocationRule, setSideAllocationRule] = React.useState<SideAllocationValue>(
    prefs.sideAllocationRule,
  );
  const [pairingMethod, setPairingMethod] = React.useState<PairingMethod>(
    prefs.pairingMethod ?? "slide",
  );
  const [oddBracketMethod, setOddBracketMethod] = React.useState<OddBracketMethod>(
    prefs.oddBracketMethod ?? "intermediate_bubble",
  );
  const [pullupRestriction, setPullupRestriction] = React.useState<PullupRestriction>(
    prefs.pullupRestriction ?? "none",
  );
  const [conflictAvoidance, setConflictAvoidance] = React.useState<ConflictAvoidance>(
    prefs.conflictAvoidance ?? "one_up_one_down",
  );
  const [repeatMatchupPenalty, setRepeatMatchupPenalty] = React.useState(
    String(prefs.repeatMatchupPenalty ?? 1000),
  );
  const [institutionClashPenalty, setInstitutionClashPenalty] = React.useState(
    String(prefs.institutionClashPenalty ?? 200),
  );

  // d. Standings state
  const savedTeamPrecedence = React.useMemo(
    () =>
      prefs.teamStandingsPrecedence !== undefined && prefs.teamStandingsPrecedence.length > 0
        ? prefs.teamStandingsPrecedence
        : resolveTeamPrecedence(state.tournament.format, prefs),
    [prefs, state.tournament.format],
  );
  const savedSpeakerPrecedence = React.useMemo(
    () =>
      prefs.speakerStandingsPrecedence !== undefined && prefs.speakerStandingsPrecedence.length > 0
        ? prefs.speakerStandingsPrecedence
        : resolveSpeakerPrecedence(prefs),
    [prefs],
  );
  const standingsCard = useSettingsCard(state, run, "settings.standingsSaved");
  const [teamPrecedence, setTeamPrecedence] = React.useState<TeamMetricId[]>([
    ...savedTeamPrecedence,
  ]);
  const [speakerPrecedence, setSpeakerPrecedence] = React.useState<SpeakerMetricId[]>([
    ...savedSpeakerPrecedence,
  ]);
  const [speakerTrim, setSpeakerTrim] = React.useState(String(prefs.speakerTrim ?? 1));
  const [standingsMissedDebates, setStandingsMissedDebates] = React.useState(
    String(prefs.standingsMissedDebates ?? -1),
  );
  const [standingsMissedReplies, setStandingsMissedReplies] = React.useState(
    String(prefs.standingsMissedReplies ?? -1),
  );

  // e. Adjudicator allocation state
  const adjCard = useSettingsCard(state, run, "settings.adjSaved");
  const [minAdjScoreToVote, setMinAdjScoreToVote] = React.useState(
    String(prefs.minAdjScoreToVote ?? 1.5),
  );
  const [adjConflictPenalty, setAdjConflictPenalty] = React.useState(
    String(prefs.adjConflictPenalty ?? 1_000_000),
  );
  const [adjHistoryPenalty, setAdjHistoryPenalty] = React.useState(
    String(prefs.adjHistoryPenalty ?? 10_000),
  );
  const [importanceMismatchPenalty, setImportanceMismatchPenalty] = React.useState(
    String(prefs.importanceMismatchPenalty ?? 10_000_000),
  );
  const [adjudicatorPanelStrategy, setAdjudicatorPanelStrategy] =
    React.useState<AdjudicatorPanelStrategy>(prefs.adjudicatorPanelStrategy ?? "crabbytab_v1");
  const [panelSizingMode, setPanelSizingMode] = React.useState<PanelSizingMode>(
    prefs.panelSizingMode ?? "fixed",
  );
  const [usePreformedPanels, setUsePreformedPanels] = React.useState(
    prefs.usePreformedPanels ?? false,
  );
  const [preformedPanelPlacement, setPreformedPanelPlacement] =
    React.useState<PreformedPanelPlacement>(prefs.preformedPanelPlacement ?? "optimise");

  // f. Elimination rounds state
  const [elimCategoryId, setElimCategoryId] = React.useState(
    state.breakCategories[0]?.id ?? "",
  );
  const [elimCount, setElimCount] = React.useState("1");
  const [addingElim, setAddingElim] = React.useState(false);
  const [elimSuccess, setElimSuccess] = React.useState<string | null>(null);
  const [elimError, setElimError] = React.useState<InlineOpErrorData | null>(null);

  // g. Public information state
  const publicCard = useSettingsCard(state, run, "settings.publicSaved");
  const [publicDraw, setPublicDraw] = React.useState(prefs.publicDraw);
  const [publicResults, setPublicResults] = React.useState(prefs.publicResults);
  const [publicStandings, setPublicStandings] = React.useState(prefs.publicStandings);
  const [publicMotions, setPublicMotions] = React.useState(prefs.publicMotions);
  const [publicCheckInStatus, setPublicCheckInStatus] = React.useState(
    prefs.publicCheckInStatus ?? false,
  );

  // h. Preset state
  const availablePresets = React.useMemo(
    () => RULES_PRESETS.filter((preset) => preset.format !== "poly"),
    [],
  );
  const defaultPresetId =
    availablePresets.find((preset) =>
      isBp ? preset.format === "bp" : preset.format !== "bp",
    )?.id ??
    availablePresets[0]?.id ??
    "";
  const [selectedPresetId, setSelectedPresetId] = React.useState(defaultPresetId);
  const [confirmingPreset, setConfirmingPreset] = React.useState(false);
  const [presetSaving, setPresetSaving] = React.useState(false);
  const [presetSuccess, setPresetSuccess] = React.useState<string | null>(null);
  const [presetError, setPresetError] = React.useState<InlineOpErrorData | null>(null);
  const [presetNeedsOverride, setPresetNeedsOverride] = React.useState(false);
  const [presetOverrideReason, setPresetOverrideReason] = React.useState("");

  // Sync draft state when tournament changes or updates arrive from host.
  React.useEffect(() => {
    setName(state.tournament.name ?? "");
    setShortName(state.tournament.shortName ?? "");
    setTeamNameDisplay(prefs.teamNameDisplay ?? "long");

    setMinSpeakerScore(String(prefs.minSpeakerScore));
    setMaxSpeakerScore(String(prefs.maxSpeakerScore));
    setStepSpeakerScore(String(prefs.stepSpeakerScore));
    setReplyScoresEnabled(prefs.replyScoresEnabled);
    setMinReplyScore(String(prefs.minReplyScore));
    setMaxReplyScore(String(prefs.maxReplyScore));
    setBallotDoubleEntry(prefs.ballotDoubleEntry);

    setDrawRule(prefs.drawRule);
    setSideAllocationRule(prefs.sideAllocationRule);
    setPairingMethod(prefs.pairingMethod ?? "slide");
    setOddBracketMethod(prefs.oddBracketMethod ?? "intermediate_bubble");
    setPullupRestriction(prefs.pullupRestriction ?? "none");
    setConflictAvoidance(prefs.conflictAvoidance ?? "one_up_one_down");
    setRepeatMatchupPenalty(String(prefs.repeatMatchupPenalty ?? 1000));
    setInstitutionClashPenalty(String(prefs.institutionClashPenalty ?? 200));

    setTeamPrecedence([...savedTeamPrecedence]);
    setSpeakerPrecedence([...savedSpeakerPrecedence]);
    setSpeakerTrim(String(prefs.speakerTrim ?? 1));
    setStandingsMissedDebates(String(prefs.standingsMissedDebates ?? -1));
    setStandingsMissedReplies(String(prefs.standingsMissedReplies ?? -1));

    setMinAdjScoreToVote(String(prefs.minAdjScoreToVote ?? 1.5));
    setAdjConflictPenalty(String(prefs.adjConflictPenalty ?? 1_000_000));
    setAdjHistoryPenalty(String(prefs.adjHistoryPenalty ?? 10_000));
    setImportanceMismatchPenalty(String(prefs.importanceMismatchPenalty ?? 10_000_000));
    setAdjudicatorPanelStrategy(prefs.adjudicatorPanelStrategy ?? "crabbytab_v1");
    setPanelSizingMode(prefs.panelSizingMode ?? "fixed");
    setUsePreformedPanels(prefs.usePreformedPanels ?? false);
    setPreformedPanelPlacement(prefs.preformedPanelPlacement ?? "optimise");

    setPublicDraw(prefs.publicDraw);
    setPublicResults(prefs.publicResults);
    setPublicStandings(prefs.publicStandings);
    setPublicMotions(prefs.publicMotions);
    setPublicCheckInStatus(prefs.publicCheckInStatus ?? false);
  }, [state.tournament.id, state.seq, prefs, savedTeamPrecedence, savedSpeakerPrecedence]);

  React.useEffect(() => {
    setResaveKeys(null);
    setResaveSuccess(null);
    setResaveError(null);
    setElimSuccess(null);
    setElimError(null);
    setPresetSuccess(null);
    setPresetError(null);
    setPresetNeedsOverride(false);
    setPresetOverrideReason("");
    setConfirmingPreset(false);
    setSelectedPresetId(defaultPresetId);
  }, [state.tournament.id, defaultPresetId]);

  React.useEffect(() => {
    if (
      state.breakCategories.length > 0 &&
      !state.breakCategories.some((cat) => cat.id === elimCategoryId)
    ) {
      setElimCategoryId(state.breakCategories[0]?.id ?? "");
    }
  }, [state.breakCategories, elimCategoryId]);

  // --- a. Basics patch ---
  const buildBasicsArgs = (): UpdateSettingsArgs | null => {
    const trimmedName = name.trim();
    const trimmedShort = shortName.trim();
    const preferences: Partial<TournamentPreferences> = {};
    if (teamNameDisplay !== (prefs.teamNameDisplay ?? "long")) {
      preferences.teamNameDisplay = teamNameDisplay;
    }
    const nameChanged = trimmedName !== (state.tournament.name ?? "");
    const shortChanged = trimmedShort !== (state.tournament.shortName ?? "");
    if (!nameChanged && !shortChanged && Object.keys(preferences).length === 0) {
      return null;
    }
    return {
      preferences,
      ...(nameChanged ? { name: trimmedName } : {}),
      ...(shortChanged ? { shortName: trimmedShort } : {}),
    };
  };
  const basicsDirty =
    name.trim() !== (state.tournament.name ?? "") ||
    shortName.trim() !== (state.tournament.shortName ?? "") ||
    teamNameDisplay !== (prefs.teamNameDisplay ?? "long");

  // --- b. Scoring patch ---
  const buildScoringArgs = (): UpdateSettingsArgs | null => {
    const nextMinSpeaker = parseNumberOrRaw(minSpeakerScore);
    const nextMaxSpeaker = parseNumberOrRaw(maxSpeakerScore);
    const nextStepSpeaker = parseNumberOrRaw(stepSpeakerScore);
    const nextMinReply = parseNumberOrRaw(minReplyScore);
    const nextMaxReply = parseNumberOrRaw(maxReplyScore);

    const preferences: Partial<TournamentPreferences> = {};
    if (!Object.is(nextMinSpeaker, prefs.minSpeakerScore)) {
      preferences.minSpeakerScore = nextMinSpeaker;
    }
    if (!Object.is(nextMaxSpeaker, prefs.maxSpeakerScore)) {
      preferences.maxSpeakerScore = nextMaxSpeaker;
    }
    if (!Object.is(nextStepSpeaker, prefs.stepSpeakerScore)) {
      preferences.stepSpeakerScore = nextStepSpeaker;
    }
    if (replyScoresEnabled !== prefs.replyScoresEnabled) {
      preferences.replyScoresEnabled = replyScoresEnabled;
    }
    if (!Object.is(nextMinReply, prefs.minReplyScore)) {
      preferences.minReplyScore = nextMinReply;
    }
    if (!Object.is(nextMaxReply, prefs.maxReplyScore)) {
      preferences.maxReplyScore = nextMaxReply;
    }
    if (ballotDoubleEntry !== prefs.ballotDoubleEntry) {
      preferences.ballotDoubleEntry = ballotDoubleEntry;
    }
    if (Object.keys(preferences).length === 0) {
      return null;
    }
    return { preferences };
  };
  const scoringDirty =
    String(prefs.minSpeakerScore) !== minSpeakerScore ||
    String(prefs.maxSpeakerScore) !== maxSpeakerScore ||
    String(prefs.stepSpeakerScore) !== stepSpeakerScore ||
    replyScoresEnabled !== prefs.replyScoresEnabled ||
    String(prefs.minReplyScore) !== minReplyScore ||
    String(prefs.maxReplyScore) !== maxReplyScore ||
    ballotDoubleEntry !== prefs.ballotDoubleEntry;

  const scoringRangeOrStepChanged =
    String(prefs.minSpeakerScore) !== minSpeakerScore ||
    String(prefs.maxSpeakerScore) !== maxSpeakerScore ||
    String(prefs.stepSpeakerScore) !== stepSpeakerScore ||
    String(prefs.minReplyScore) !== minReplyScore ||
    String(prefs.maxReplyScore) !== maxReplyScore;

  const handleResaveBallots = async (): Promise<void> => {
    if (resaveKeys === null || resaveKeys.length === 0) {
      return;
    }
    setResaveError(null);
    setResaveSuccess(null);
    setResavingBallots(true);
    try {
      const res = await run(resaveBallotsAction, { changedKeys: resaveKeys });
      if (!res.ok) {
        setResaveError({ code: res.code, errors: res.errors, current: res.current });
        return;
      }
      setResaveKeys(null);
      setResaveSuccess(t("settings.resaveBallotsSuccess"));
    } finally {
      setResavingBallots(false);
    }
  };

  // --- c. Draw rules patch ---
  const buildDrawArgs = (): UpdateSettingsArgs | null => {
    const preferences: Partial<TournamentPreferences> = {};
    if (drawRule !== prefs.drawRule) preferences.drawRule = drawRule;
    if (sideAllocationRule !== prefs.sideAllocationRule) {
      preferences.sideAllocationRule = sideAllocationRule;
    }
    if (pairingMethod !== (prefs.pairingMethod ?? "slide")) {
      preferences.pairingMethod = pairingMethod;
    }
    if (oddBracketMethod !== (prefs.oddBracketMethod ?? "intermediate_bubble")) {
      preferences.oddBracketMethod = oddBracketMethod;
    }
    if (pullupRestriction !== (prefs.pullupRestriction ?? "none")) {
      preferences.pullupRestriction = pullupRestriction;
    }
    if (conflictAvoidance !== (prefs.conflictAvoidance ?? "one_up_one_down")) {
      preferences.conflictAvoidance = conflictAvoidance;
    }
    const nextRepeatPenalty = parseNumberOrRaw(repeatMatchupPenalty);
    if (!Object.is(nextRepeatPenalty, prefs.repeatMatchupPenalty ?? 1000)) {
      preferences.repeatMatchupPenalty = nextRepeatPenalty;
    }
    const nextInstPenalty = parseNumberOrRaw(institutionClashPenalty);
    if (!Object.is(nextInstPenalty, prefs.institutionClashPenalty ?? 200)) {
      preferences.institutionClashPenalty = nextInstPenalty;
    }
    if (Object.keys(preferences).length === 0) {
      return null;
    }
    return { preferences };
  };
  const drawDirty =
    drawRule !== prefs.drawRule ||
    sideAllocationRule !== prefs.sideAllocationRule ||
    pairingMethod !== (prefs.pairingMethod ?? "slide") ||
    oddBracketMethod !== (prefs.oddBracketMethod ?? "intermediate_bubble") ||
    pullupRestriction !== (prefs.pullupRestriction ?? "none") ||
    conflictAvoidance !== (prefs.conflictAvoidance ?? "one_up_one_down") ||
    repeatMatchupPenalty !== String(prefs.repeatMatchupPenalty ?? 1000) ||
    institutionClashPenalty !== String(prefs.institutionClashPenalty ?? 200);

  // --- d. Standings patch ---
  const teamPrecChanged = !arraysEqual(teamPrecedence, savedTeamPrecedence);
  const speakerPrecChanged = !arraysEqual(speakerPrecedence, savedSpeakerPrecedence);
  const precedenceChanged = teamPrecChanged || speakerPrecChanged;
  const buildStandingsArgs = (): UpdateSettingsArgs | null => {
    const preferences: Partial<TournamentPreferences> = {};
    if (teamPrecChanged) preferences.teamStandingsPrecedence = [...teamPrecedence];
    if (speakerPrecChanged) preferences.speakerStandingsPrecedence = [...speakerPrecedence];
    const nextTrim = parseNumberOrRaw(speakerTrim);
    if (!Object.is(nextTrim, prefs.speakerTrim ?? 1)) {
      preferences.speakerTrim = nextTrim;
    }
    const nextMissedDebates = parseNumberOrRaw(standingsMissedDebates);
    if (!Object.is(nextMissedDebates, prefs.standingsMissedDebates ?? -1)) {
      preferences.standingsMissedDebates = nextMissedDebates;
    }
    const nextMissedReplies = parseNumberOrRaw(standingsMissedReplies);
    if (!Object.is(nextMissedReplies, prefs.standingsMissedReplies ?? -1)) {
      preferences.standingsMissedReplies = nextMissedReplies;
    }
    if (Object.keys(preferences).length === 0) {
      return null;
    }
    return { preferences };
  };
  const standingsDirty =
    precedenceChanged ||
    speakerTrim !== String(prefs.speakerTrim ?? 1) ||
    standingsMissedDebates !== String(prefs.standingsMissedDebates ?? -1) ||
    standingsMissedReplies !== String(prefs.standingsMissedReplies ?? -1);

  // --- e. Adjudicator allocation patch ---
  const buildAdjArgs = (): UpdateSettingsArgs | null => {
    const preferences: Partial<TournamentPreferences> = {};
    const nextMinAdj = parseNumberOrRaw(minAdjScoreToVote);
    if (!Object.is(nextMinAdj, prefs.minAdjScoreToVote ?? 1.5)) {
      preferences.minAdjScoreToVote = nextMinAdj;
    }
    const nextConflict = parseNumberOrRaw(adjConflictPenalty);
    if (!Object.is(nextConflict, prefs.adjConflictPenalty ?? 1_000_000)) {
      preferences.adjConflictPenalty = nextConflict;
    }
    const nextHistory = parseNumberOrRaw(adjHistoryPenalty);
    if (!Object.is(nextHistory, prefs.adjHistoryPenalty ?? 10_000)) {
      preferences.adjHistoryPenalty = nextHistory;
    }
    const nextMismatch = parseNumberOrRaw(importanceMismatchPenalty);
    if (!Object.is(nextMismatch, prefs.importanceMismatchPenalty ?? 10_000_000)) {
      preferences.importanceMismatchPenalty = nextMismatch;
    }
    if (adjudicatorPanelStrategy !== (prefs.adjudicatorPanelStrategy ?? "crabbytab_v1")) {
      preferences.adjudicatorPanelStrategy = adjudicatorPanelStrategy;
    }
    if (panelSizingMode !== (prefs.panelSizingMode ?? "fixed")) {
      preferences.panelSizingMode = panelSizingMode;
    }
    if (usePreformedPanels !== (prefs.usePreformedPanels ?? false)) {
      preferences.usePreformedPanels = usePreformedPanels;
    }
    if (preformedPanelPlacement !== (prefs.preformedPanelPlacement ?? "optimise")) {
      preferences.preformedPanelPlacement = preformedPanelPlacement;
    }
    if (Object.keys(preferences).length === 0) {
      return null;
    }
    return { preferences };
  };
  const adjDirty =
    minAdjScoreToVote !== String(prefs.minAdjScoreToVote ?? 1.5) ||
    adjConflictPenalty !== String(prefs.adjConflictPenalty ?? 1_000_000) ||
    adjHistoryPenalty !== String(prefs.adjHistoryPenalty ?? 10_000) ||
    importanceMismatchPenalty !== String(prefs.importanceMismatchPenalty ?? 10_000_000) ||
    adjudicatorPanelStrategy !== (prefs.adjudicatorPanelStrategy ?? "crabbytab_v1") ||
    panelSizingMode !== (prefs.panelSizingMode ?? "fixed") ||
    usePreformedPanels !== (prefs.usePreformedPanels ?? false) ||
    preformedPanelPlacement !== (prefs.preformedPanelPlacement ?? "optimise");

  // --- f. Elimination rounds handler ---
  const parsedElimCount = Number(elimCount.trim());
  const validElimCount =
    elimCount.trim().length > 0 &&
    Number.isInteger(parsedElimCount) &&
    parsedElimCount >= 1 &&
    parsedElimCount <= 8;
  const elimPreviewLabels = validElimCount ? eliminationRoundLabels(parsedElimCount) : [];

  const handleAddEliminationRounds = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setElimError(null);
    setElimSuccess(null);
    if (!validElimCount || elimCategoryId.length === 0) {
      setElimError({
        code: "INVALID",
        errors: [
          elimCategoryId.length === 0
            ? t("settings.elimCategoryRequired")
            : t("settings.elimCountInvalid"),
        ],
      });
      return;
    }
    setAddingElim(true);
    try {
      const res = await run(addEliminationRoundsAction, {
        categoryId: elimCategoryId,
        count: parsedElimCount,
      });
      if (!res.ok) {
        setElimError({ code: res.code, errors: res.errors, current: res.current });
        return;
      }
      setElimSuccess(
        t("settings.elimAdded", {
          count: parsedElimCount,
          rounds: elimPreviewLabels.map((item) => item.name).join(", "),
        }),
      );
    } finally {
      setAddingElim(false);
    }
  };

  // --- g. Public info patch ---
  const buildPublicArgs = (): UpdateSettingsArgs | null => {
    const preferences: Partial<TournamentPreferences> = {};
    if (publicDraw !== prefs.publicDraw) preferences.publicDraw = publicDraw;
    if (publicResults !== prefs.publicResults) preferences.publicResults = publicResults;
    if (publicStandings !== prefs.publicStandings) preferences.publicStandings = publicStandings;
    if (publicMotions !== prefs.publicMotions) preferences.publicMotions = publicMotions;
    if (publicCheckInStatus !== (prefs.publicCheckInStatus ?? false)) {
      preferences.publicCheckInStatus = publicCheckInStatus;
    }
    if (Object.keys(preferences).length === 0) {
      return null;
    }
    return { preferences };
  };
  const publicDirty =
    publicDraw !== prefs.publicDraw ||
    publicResults !== prefs.publicResults ||
    publicStandings !== prefs.publicStandings ||
    publicMotions !== prefs.publicMotions ||
    publicCheckInStatus !== (prefs.publicCheckInStatus ?? false);

  // --- h. Apply preset plan & submit ---
  const selectedPreset =
    getRulesPreset(selectedPresetId) ?? availablePresets[0];
  const presetPlan = React.useMemo(() => {
    if (selectedPreset === undefined) {
      return null;
    }
    return planPresetApply(
      {
        format: state.tournament.format as TournamentFormat,
        preferences: prefs,
      },
      selectedPreset,
      {
        lockedFields,
        hasDebates: state.debates.length > 0,
      },
    );
  }, [selectedPreset, state.tournament.format, prefs, lockedFields, state.debates.length]);

  const handleApplyPreset = async (): Promise<void> => {
    if (selectedPreset === undefined || presetPlan === null) {
      return;
    }
    setPresetError(null);
    setPresetSuccess(null);
    const changedPreferences: Record<string, unknown> = {};
    let nextFormat: TournamentFormat | undefined;
    for (const change of presetPlan.changes) {
      if (change.key === "format") {
        nextFormat = change.to as TournamentFormat;
      } else {
        changedPreferences[change.key] = change.to;
      }
    }
    const override: RuleOverride | undefined =
      presetNeedsOverride && presetOverrideReason.trim().length > 0
        ? { reason: presetOverrideReason.trim() }
        : undefined;

    setPresetSaving(true);
    try {
      const res = await run(applyPresetAction, {
        presetId: selectedPreset.id,
        ...(override !== undefined ? { override } : {}),
      });
      if (!res.ok) {
        if (
          isSoftGuardEligible(
            state,
            {
              preferences: changedPreferences as Partial<TournamentPreferences>,
              format: nextFormat,
            },
            res.errors,
          )
        ) {
          setPresetNeedsOverride(true);
        }
        setPresetError({ code: res.code, errors: res.errors, current: res.current });
        return;
      }
      setConfirmingPreset(false);
      setPresetNeedsOverride(false);
      setPresetOverrideReason("");
      setPresetSuccess(
        t("settings.presetApplied", {
          preset: selectedPreset.label,
          count: presetPlan.changes.length,
        }),
      );
    } finally {
      setPresetSaving(false);
    }
  };

  const visibleSideOptions = SIDE_ALLOCATION_OPTIONS.filter(
    (option) => !option.twoTeamOnly || !isBp || option.value === sideAllocationRule,
  );

  const teamMetricFormatNote = (metric: TeamMetricId): string | null => {
    if (isBp && TWO_TEAM_ONLY_TEAM_METRICS.includes(metric)) {
      return t("settings.twoTeamOnlyNote");
    }
    if (!isBp && BP_ONLY_TEAM_METRICS.includes(metric)) {
      return t("settings.bpOnlyNote");
    }
    return null;
  };

  const speakerMetricFormatNote = (metric: SpeakerMetricId): string | null => {
    if (isBp && TWO_TEAM_ONLY_SPEAKER_METRICS.includes(metric)) {
      return t("settings.twoTeamOnlyNote");
    }
    if (!isBp && BP_ONLY_SPEAKER_METRICS.includes(metric)) {
      return t("settings.bpOnlyNote");
    }
    return null;
  };

  return (
    <div className="simpletab-page">
      <div className="simpletab-header">
        <h1 className="simpletab-title">{t("settings.title")}</h1>
      </div>

      <LockBanner
        locks={status.locks}
        rounds={state.rounds}
        isHostOwner={isHostOwner}
        run={run}
      />

      {!canEdit ? (
        <p className="simpletab-alert simpletab-alert-warning" role="status">
          {t("settings.readOnlyNotice")}
        </p>
      ) : null}

      {/* a. Basics */}
      <SettingsFormCard
        headingId={`${baseId}-basics-h`}
        title={t("settings.basicsTitle")}
        canEdit={canEdit}
        dirty={basicsDirty}
        card={basicsCard}
        overrideId={`${baseId}-basics-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void basicsCard.submitUpdate(buildBasicsArgs);
        }}
      >
        <div className="simpletab-form-grid">
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-name`}>{t("settings.fieldName")}</label>
            <input
              id={`${baseId}-name`}
              type="text"
              disabled={!canEdit}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                basicsCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-short-name`}>{t("settings.fieldShortName")}</label>
            <input
              id={`${baseId}-short-name`}
              type="text"
              disabled={!canEdit}
              value={shortName}
              onChange={(e) => {
                setShortName(e.target.value);
                basicsCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-team-display`}>{t("settings.fieldTeamNameDisplay")}</label>
            <select
              id={`${baseId}-team-display`}
              disabled={!canEdit}
              value={teamNameDisplay}
              onChange={(e) => {
                setTeamNameDisplay(e.target.value as TeamNameDisplayValue);
                basicsCard.clearMessages();
              }}
            >
              <option value="long">{t("settings.teamNameLong")}</option>
              <option value="short">{t("settings.teamNameShort")}</option>
            </select>
          </div>
        </div>
      </SettingsFormCard>

      {/* b. Scoring */}
      <SettingsFormCard
        headingId={`${baseId}-scoring-h`}
        title={t("settings.scoringTitle")}
        canEdit={canEdit}
        dirty={scoringDirty}
        card={scoringCard}
        overrideId={`${baseId}-scoring-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void scoringCard.submitUpdate(buildScoringArgs, (savedArgs) => {
            const savedKeys = (
              Object.keys(savedArgs.preferences) as (keyof TournamentPreferences)[]
            ).filter((key) => SCORE_RECHECK_KEYS.includes(key));
            if (hasLiveBallots && savedKeys.length > 0) {
              setResaveKeys(savedKeys);
              setResaveSuccess(null);
              setResaveError(null);
            }
          });
        }}
        notice={
          <>
            {replyLocked ? (
              <p className="simpletab-hint" role="status">
                {t("settings.replyLockedHint")}
              </p>
            ) : null}
            {hasLiveBallots && scoringRangeOrStepChanged ? (
              <p className="simpletab-alert simpletab-alert-warning" role="status">
                {t("settings.recheckBallotsNotice")}
              </p>
            ) : null}
          </>
        }
        extraActions={
          resaveKeys !== null && hasLiveBallots ? (
            <button
              type="button"
              className="theia-button secondary"
              data-action={resaveBallotsAction.id}
              disabled={!canEdit || resavingBallots}
              onClick={() => {
                void handleResaveBallots();
              }}
            >
              {resavingBallots ? t("settings.resavingBallots") : t("settings.resaveBallotsButton")}
            </button>
          ) : null
        }
      >
        <div className="simpletab-form-grid">
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-min-spk`}>{t("settings.fieldMinSpeakerScore")}</label>
            <input
              id={`${baseId}-min-spk`}
              type="number"
              step="any"
              disabled={!canEdit}
              value={minSpeakerScore}
              onChange={(e) => {
                setMinSpeakerScore(e.target.value);
                scoringCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-max-spk`}>{t("settings.fieldMaxSpeakerScore")}</label>
            <input
              id={`${baseId}-max-spk`}
              type="number"
              step="any"
              disabled={!canEdit}
              value={maxSpeakerScore}
              onChange={(e) => {
                setMaxSpeakerScore(e.target.value);
                scoringCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-step-spk`}>{t("settings.fieldStepSpeakerScore")}</label>
            <input
              id={`${baseId}-step-spk`}
              type="number"
              step="any"
              disabled={!canEdit}
              value={stepSpeakerScore}
              onChange={(e) => {
                setStepSpeakerScore(e.target.value);
                scoringCard.clearMessages();
              }}
            />
          </div>
          {/* Reply score limits matter only when the format has reply speeches. */}
          {replyScoresEnabled ? (
            <>
              <div className="simpletab-field">
                <label htmlFor={`${baseId}-min-rep`}>{t("settings.fieldMinReplyScore")}</label>
                <input
                  id={`${baseId}-min-rep`}
                  type="number"
                  step="any"
                  disabled={!canEdit}
                  value={minReplyScore}
                  onChange={(e) => {
                    setMinReplyScore(e.target.value);
                    scoringCard.clearMessages();
                  }}
                />
              </div>
              <div className="simpletab-field">
                <label htmlFor={`${baseId}-max-rep`}>{t("settings.fieldMaxReplyScore")}</label>
                <input
                  id={`${baseId}-max-rep`}
                  type="number"
                  step="any"
                  disabled={!canEdit}
                  value={maxReplyScore}
                  onChange={(e) => {
                    setMaxReplyScore(e.target.value);
                    scoringCard.clearMessages();
                  }}
                />
              </div>
            </>
          ) : null}
        </div>
        <div className="simpletab-checkbox-row">
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-reply-enabled`}>
            <input
              id={`${baseId}-reply-enabled`}
              type="checkbox"
              checked={replyScoresEnabled}
              disabled={!canEdit || replyLocked}
              onChange={(e) => {
                setReplyScoresEnabled(e.target.checked);
                scoringCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldReplyScoresEnabled")}</span>
          </label>
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-double-entry`}>
            <input
              id={`${baseId}-double-entry`}
              type="checkbox"
              disabled={!canEdit}
              checked={ballotDoubleEntry}
              onChange={(e) => {
                setBallotDoubleEntry(e.target.checked);
                scoringCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldBallotDoubleEntry")}</span>
          </label>
        </div>
        {resaveSuccess !== null ? (
          <div className="simpletab-alert simpletab-alert-success" role="status">
            {resaveSuccess}
          </div>
        ) : null}
        {resaveError !== null ? (
          <InlineOpError error={resaveError} onDismiss={() => setResaveError(null)} />
        ) : null}
      </SettingsFormCard>

      {/* c. Draw rules */}
      <SettingsFormCard
        headingId={`${baseId}-draw-h`}
        title={t("settings.drawTitle")}
        canEdit={canEdit}
        dirty={drawDirty}
        card={drawCard}
        overrideId={`${baseId}-draw-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void drawCard.submitUpdate(buildDrawArgs);
        }}
      >
        <div className="simpletab-form-grid">
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-draw-rule`}>{t("settings.fieldDrawRule")}</label>
            <select
              id={`${baseId}-draw-rule`}
              value={drawRule}
              onChange={(e) => {
                setDrawRule(e.target.value as DrawRuleValue);
                drawCard.clearMessages();
              }}
            >
              {DRAW_RULE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
              {drawRule === "bracket" ? (
                <option value="bracket">{t("settings.drawRuleBracketLegacy")}</option>
              ) : null}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-side-alloc`}>{t("settings.fieldSideAllocation")}</label>
            <select
              id={`${baseId}-side-alloc`}
              value={sideAllocationRule}
              onChange={(e) => {
                setSideAllocationRule(e.target.value as SideAllocationValue);
                drawCard.clearMessages();
              }}
            >
              {visibleSideOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-pairing`}>{t("settings.fieldPairingMethod")}</label>
            <select
              id={`${baseId}-pairing`}
              value={pairingMethod}
              onChange={(e) => {
                setPairingMethod(e.target.value as PairingMethod);
                drawCard.clearMessages();
              }}
            >
              {PAIRING_METHOD_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-odd-bracket`}>{t("settings.fieldOddBracketMethod")}</label>
            <select
              id={`${baseId}-odd-bracket`}
              value={oddBracketMethod}
              onChange={(e) => {
                setOddBracketMethod(e.target.value as OddBracketMethod);
                drawCard.clearMessages();
              }}
            >
              {ODD_BRACKET_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-pullup`}>{t("settings.fieldPullupRestriction")}</label>
            <select
              id={`${baseId}-pullup`}
              value={pullupRestriction}
              onChange={(e) => {
                setPullupRestriction(e.target.value as PullupRestriction);
                drawCard.clearMessages();
              }}
            >
              {PULLUP_RESTRICTION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-conflict`}>{t("settings.fieldConflictAvoidance")}</label>
            <select
              id={`${baseId}-conflict`}
              value={conflictAvoidance}
              onChange={(e) => {
                setConflictAvoidance(e.target.value as ConflictAvoidance);
                drawCard.clearMessages();
              }}
            >
              {CONFLICT_AVOIDANCE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-repeat-penalty`}>
              {t("settings.fieldRepeatMatchupPenalty")}
            </label>
            <input
              id={`${baseId}-repeat-penalty`}
              type="number"
              min={0}
              step={1}
              value={repeatMatchupPenalty}
              onChange={(e) => {
                setRepeatMatchupPenalty(e.target.value);
                drawCard.clearMessages();
              }}
            />
          </div>

          <div className="simpletab-field">
            <label htmlFor={`${baseId}-inst-penalty`}>
              {t("settings.fieldInstitutionClashPenalty")}
            </label>
            <input
              id={`${baseId}-inst-penalty`}
              type="number"
              min={0}
              step={1}
              value={institutionClashPenalty}
              onChange={(e) => {
                setInstitutionClashPenalty(e.target.value);
                drawCard.clearMessages();
              }}
            />
          </div>
        </div>
      </SettingsFormCard>

      {/* d. Standings */}
      <SettingsFormCard
        headingId={`${baseId}-standings-h`}
        title={t("settings.standingsTitle")}
        canEdit={canEdit}
        dirty={standingsDirty}
        card={standingsCard}
        overrideId={`${baseId}-standings-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void standingsCard.submitUpdate(buildStandingsArgs);
        }}
        notice={
          precedenceChanged ? (
            <p className="simpletab-alert simpletab-alert-warning" role="status">
              {t("settings.precedenceChangesOrder")}
            </p>
          ) : null
        }
      >
        <PrecedenceListEditor
          legend={t("settings.teamPrecedenceLegend")}
          idPrefix={`${baseId}-team-prec`}
          value={teamPrecedence}
          allMetrics={ALL_TEAM_METRICS}
          labels={TEAM_METRIC_LABELS}
          repeatable={REPEATABLE_TEAM_METRICS}
          extraOnly={EXTRA_ONLY_TEAM_METRICS}
          formatNote={teamMetricFormatNote}
          canEdit={canEdit}
          onChange={(next) => {
            setTeamPrecedence(next);
            standingsCard.clearMessages();
          }}
        />

        <PrecedenceListEditor
          legend={t("settings.speakerPrecedenceLegend")}
          idPrefix={`${baseId}-speaker-prec`}
          value={speakerPrecedence}
          allMetrics={ALL_SPEAKER_METRICS}
          labels={SPEAKER_METRIC_LABELS}
          formatNote={speakerMetricFormatNote}
          canEdit={canEdit}
          onChange={(next) => {
            setSpeakerPrecedence(next);
            standingsCard.clearMessages();
          }}
        />

        <div className="simpletab-form-grid">
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-spk-trim`}>{t("settings.fieldSpeakerTrim")}</label>
            <input
              id={`${baseId}-spk-trim`}
              type="number"
              min={0}
              step={1}
              value={speakerTrim}
              onChange={(e) => {
                setSpeakerTrim(e.target.value);
                standingsCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-missed-debates`}>
              {t("settings.fieldMissedDebates")}
            </label>
            <input
              id={`${baseId}-missed-debates`}
              type="number"
              min={-1}
              step={1}
              value={standingsMissedDebates}
              onChange={(e) => {
                setStandingsMissedDebates(e.target.value);
                standingsCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-missed-replies`}>
              {t("settings.fieldMissedReplies")}
            </label>
            <input
              id={`${baseId}-missed-replies`}
              type="number"
              min={-1}
              step={1}
              value={standingsMissedReplies}
              onChange={(e) => {
                setStandingsMissedReplies(e.target.value);
                standingsCard.clearMessages();
              }}
            />
          </div>
        </div>
        <p className="simpletab-hint">{t("settings.missedLimitHint")}</p>
      </SettingsFormCard>

      {/* e. Adjudicator allocation */}
      <SettingsFormCard
        headingId={`${baseId}-adj-h`}
        title={t("settings.adjTitle")}
        canEdit={canEdit}
        dirty={adjDirty}
        card={adjCard}
        overrideId={`${baseId}-adj-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void adjCard.submitUpdate(buildAdjArgs);
        }}
      >
        <div className="simpletab-form-grid">
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-min-adj-vote`}>{t("settings.fieldMinAdjScoreToVote")}</label>
            <input
              id={`${baseId}-min-adj-vote`}
              type="number"
              step="any"
              value={minAdjScoreToVote}
              onChange={(e) => {
                setMinAdjScoreToVote(e.target.value);
                adjCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-adj-conflict`}>{t("settings.fieldAdjConflictPenalty")}</label>
            <input
              id={`${baseId}-adj-conflict`}
              type="number"
              min={0}
              step={1}
              value={adjConflictPenalty}
              onChange={(e) => {
                setAdjConflictPenalty(e.target.value);
                adjCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-adj-history`}>{t("settings.fieldAdjHistoryPenalty")}</label>
            <input
              id={`${baseId}-adj-history`}
              type="number"
              min={0}
              step={1}
              value={adjHistoryPenalty}
              onChange={(e) => {
                setAdjHistoryPenalty(e.target.value);
                adjCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-adj-mismatch`}>
              {t("settings.fieldImportanceMismatchPenalty")}
            </label>
            <input
              id={`${baseId}-adj-mismatch`}
              type="number"
              min={0}
              step={1}
              value={importanceMismatchPenalty}
              onChange={(e) => {
                setImportanceMismatchPenalty(e.target.value);
                adjCard.clearMessages();
              }}
            />
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-adj-strategy`}>
              {t("settings.fieldAdjPanelStrategy")}
            </label>
            <select
              id={`${baseId}-adj-strategy`}
              value={adjudicatorPanelStrategy}
              onChange={(e) => {
                setAdjudicatorPanelStrategy(e.target.value as AdjudicatorPanelStrategy);
                adjCard.clearMessages();
              }}
            >
              {ADJ_STRATEGY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-panel-sizing`}>{t("settings.fieldPanelSizingMode")}</label>
            <select
              id={`${baseId}-panel-sizing`}
              value={panelSizingMode}
              onChange={(e) => {
                setPanelSizingMode(e.target.value as PanelSizingMode);
                adjCard.clearMessages();
              }}
            >
              {PANEL_SIZING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>
          <div className="simpletab-field">
            <label htmlFor={`${baseId}-preformed-placement`}>
              {t("settings.fieldPreformedPanelPlacement")}
            </label>
            <select
              id={`${baseId}-preformed-placement`}
              value={preformedPanelPlacement}
              onChange={(e) => {
                setPreformedPanelPlacement(e.target.value as PreformedPanelPlacement);
                adjCard.clearMessages();
              }}
            >
              {PREFORMED_PLACEMENT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="simpletab-checkbox-row">
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-use-preformed`}>
            <input
              id={`${baseId}-use-preformed`}
              type="checkbox"
              checked={usePreformedPanels}
              onChange={(e) => {
                setUsePreformedPanels(e.target.checked);
                adjCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldUsePreformedPanels")}</span>
          </label>
        </div>
      </SettingsFormCard>

      {/* f. Break and elimination rounds */}
      <section className="simpletab-section" aria-labelledby={`${baseId}-break-h`}>
        <h2 id={`${baseId}-break-h`} className="simpletab-subtitle">
          {t("settings.breakTitle")}
        </h2>

        <BreakCategoryEditor state={state} canEdit={canEdit} run={run} />

        <form
          className="simpletab-form"
          onSubmit={(e) => {
            void handleAddEliminationRounds(e);
          }}
        >
          <fieldset
            className="simpletab-fieldset"
            disabled={!canEdit || state.breakCategories.length === 0}
          >
            <legend>{t("settings.elimAddTitle")}</legend>
            {state.breakCategories.length === 0 ? (
              <p className="simpletab-hint">{t("settings.elimNeedCategoryHint")}</p>
            ) : (
              <>
                <div className="simpletab-form-grid">
                  <div className="simpletab-field">
                    <label htmlFor={`${baseId}-elim-cat`}>{t("settings.elimCategoryLabel")}</label>
                    <select
                      id={`${baseId}-elim-cat`}
                      value={elimCategoryId}
                      onChange={(e) => {
                        setElimCategoryId(e.target.value);
                        setElimError(null);
                        setElimSuccess(null);
                      }}
                    >
                      {state.breakCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="simpletab-field">
                    <label htmlFor={`${baseId}-elim-count`}>{t("settings.elimCountLabel")}</label>
                    <input
                      id={`${baseId}-elim-count`}
                      type="number"
                      min={1}
                      max={8}
                      step={1}
                      value={elimCount}
                      onChange={(e) => {
                        setElimCount(e.target.value);
                        setElimError(null);
                        setElimSuccess(null);
                      }}
                    />
                  </div>
                </div>
                {elimPreviewLabels.length > 0 ? (
                  <p className="simpletab-hint" role="status">
                    {t("settings.elimPreviewLabel", {
                      rounds: elimPreviewLabels
                        .map((item) => `${item.name} (${item.abbr})`)
                        .join(" → "),
                    })}
                  </p>
                ) : null}
              </>
            )}
          </fieldset>

          <div className="simpletab-actions">
            <button
              type="submit"
              className="theia-button"
              data-action={addEliminationRoundsAction.id}
              disabled={!canEdit || state.breakCategories.length === 0 || !validElimCount || addingElim}
            >
              {addingElim ? t("settings.saving") : t("settings.elimAddButton")}
            </button>
          </div>
        </form>

        {elimSuccess !== null ? (
          <div className="simpletab-alert simpletab-alert-success" role="status">
            {elimSuccess}
          </div>
        ) : null}
        {elimError !== null ? (
          <InlineOpError error={elimError} onDismiss={() => setElimError(null)} />
        ) : null}
      </section>

      {/* g. Public information */}
      <SettingsFormCard
        headingId={`${baseId}-public-h`}
        title={t("settings.publicTitle")}
        canEdit={canEdit}
        dirty={publicDirty}
        card={publicCard}
        overrideId={`${baseId}-public-override`}
        onSubmit={(e) => {
          e.preventDefault();
          void publicCard.submitUpdate(buildPublicArgs);
        }}
      >
        <div className="simpletab-checkbox-row">
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-pub-draw`}>
            <input
              id={`${baseId}-pub-draw`}
              type="checkbox"
              checked={publicDraw}
              onChange={(e) => {
                setPublicDraw(e.target.checked);
                publicCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldPublicDraw")}</span>
          </label>
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-pub-results`}>
            <input
              id={`${baseId}-pub-results`}
              type="checkbox"
              checked={publicResults}
              onChange={(e) => {
                setPublicResults(e.target.checked);
                publicCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldPublicResults")}</span>
          </label>
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-pub-standings`}>
            <input
              id={`${baseId}-pub-standings`}
              type="checkbox"
              checked={publicStandings}
              onChange={(e) => {
                setPublicStandings(e.target.checked);
                publicCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldPublicStandings")}</span>
          </label>
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-pub-motions`}>
            <input
              id={`${baseId}-pub-motions`}
              type="checkbox"
              checked={publicMotions}
              onChange={(e) => {
                setPublicMotions(e.target.checked);
                publicCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldPublicMotions")}</span>
          </label>
          <label className="simpletab-checkbox-item" htmlFor={`${baseId}-pub-checkins`}>
            <input
              id={`${baseId}-pub-checkins`}
              type="checkbox"
              checked={publicCheckInStatus}
              onChange={(e) => {
                setPublicCheckInStatus(e.target.checked);
                publicCard.clearMessages();
              }}
            />
            <span>{t("settings.fieldPublicCheckInStatus")}</span>
          </label>
        </div>
      </SettingsFormCard>

      {/* h. Apply a preset */}
      <section className="simpletab-section" aria-labelledby={`${baseId}-preset-h`}>
        <h2 id={`${baseId}-preset-h`} className="simpletab-subtitle">
          {t("settings.presetTitle")}
        </h2>
        <p className="simpletab-hint">{t("settings.presetDescription")}</p>

        <div className="simpletab-form">
          <fieldset className="simpletab-fieldset" disabled={!canEdit}>
            <legend>{t("settings.presetLegend")}</legend>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-preset-select`}>{t("settings.presetLabel")}</label>
              <select
                id={`${baseId}-preset-select`}
                value={selectedPreset?.id ?? ""}
                onChange={(e) => {
                  setSelectedPresetId(e.target.value);
                  setConfirmingPreset(false);
                  setPresetError(null);
                  setPresetSuccess(null);
                  setPresetNeedsOverride(false);
                  setPresetOverrideReason("");
                }}
              >
                {availablePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
            {selectedPreset !== undefined ? (
              <p className="simpletab-hint">{selectedPreset.blurb}</p>
            ) : null}
          </fieldset>

          {presetPlan !== null ? (
            <>
              {presetPlan.errors.length > 0 ? (
                <div className="simpletab-alert simpletab-alert-error" role="alert">
                  <ul className="simpletab-issue-list">
                    {presetPlan.errors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {presetPlan.blocked.length > 0 ? (
                <div className="simpletab-alert simpletab-alert-warning" role="status">
                  <p>{t("settings.presetBlockedIntro")}</p>
                  <ul className="simpletab-issue-list">
                    {presetPlan.blocked.map((item) => (
                      <li key={item.key}>
                        {item.key}:{" "}
                        {item.reason === "locked_by_ballots"
                          ? t("settings.presetBlockedBallots")
                          : t("settings.presetBlockedDraw")}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {presetPlan.changes.length === 0 ? (
                <p className="simpletab-hint" role="status">
                  {t("settings.presetNoChanges")}
                </p>
              ) : (
                <div className="simpletab-table-wrap">
                  <table className="simpletab-table">
                    <caption>
                      {t("settings.presetPreviewCaption", {
                        count: presetPlan.changes.length,
                      })}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">{t("settings.colSetting")}</th>
                        <th scope="col">{t("settings.colCurrent")}</th>
                        <th scope="col">{t("settings.colAfter")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {presetPlan.changes.map((change) => (
                        <tr key={change.key}>
                          <td>{change.key}</td>
                          <td>{formatPlanValue(change.from)}</td>
                          <td>{formatPlanValue(change.to)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {presetNeedsOverride && canEdit ? (
                <div className="simpletab-field">
                  <label htmlFor={`${baseId}-preset-override`}>
                    {t("settings.overrideReasonLabel")}
                  </label>
                  <input
                    id={`${baseId}-preset-override`}
                    type="text"
                    value={presetOverrideReason}
                    placeholder={t("settings.overrideReasonPlaceholder")}
                    onChange={(e) => setPresetOverrideReason(e.target.value)}
                  />
                </div>
              ) : null}

              {!confirmingPreset ? (
                <div className="simpletab-actions">
                  <button
                    type="button"
                    className="theia-button"
                    data-view-only
                    disabled={
                      !canEdit ||
                      presetPlan.errors.length > 0 ||
                      presetPlan.changes.length === 0
                    }
                    onClick={() => {
                      setConfirmingPreset(true);
                      setPresetError(null);
                      setPresetSuccess(null);
                    }}
                  >
                    {t("settings.presetApplyButton")}
                  </button>
                </div>
              ) : (
                <div className="simpletab-actions">
                  <button
                    type="button"
                    className="theia-button"
                    data-action={applyPresetAction.id}
                    disabled={
                      !canEdit ||
                      presetSaving ||
                      presetPlan.errors.length > 0 ||
                      presetPlan.changes.length === 0
                    }
                    onClick={() => {
                      void handleApplyPreset();
                    }}
                  >
                    {presetSaving ? t("settings.saving") : t("settings.presetConfirmButton")}
                  </button>
                  <button
                    type="button"
                    className="theia-button secondary"
                    data-view-only
                    disabled={presetSaving}
                    onClick={() => setConfirmingPreset(false)}
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              )}
            </>
          ) : null}

          {presetSuccess !== null ? (
            <div className="simpletab-alert simpletab-alert-success" role="status">
              {presetSuccess}
            </div>
          ) : null}
          {presetError !== null ? (
            <InlineOpError error={presetError} onDismiss={() => setPresetError(null)} />
          ) : null}
        </div>
      </section>
    </div>
  );
};
