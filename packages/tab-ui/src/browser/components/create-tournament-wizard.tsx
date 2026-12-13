import {
  eliminationRoundCount,
  eliminationRoundLabels,
  getFormatPreset,
  getRulesPreset,
  slugify,
  validateBreakSize,
  validateSlug,
  type PrelimDrawRule,
} from "@simpletab/core/lib/setup/presets";
import type { SettingsUpdatePayload } from "@simpletab/core/ops/setup/settings";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { saveBreakCategoriesAction } from "../actions/break-actions";
import {
  updateOnlineSettingsAction,
  type CredentialActionResult,
  type UpdateOnlineSettingsArgs,
} from "../actions/credentials-actions";
import {
  isExtensionsLoadedError,
  restartSimpleTabAction,
} from "../actions/extensions-actions";
import {
  openParticipantsPageAction,
  openSettingsPageAction,
} from "../actions/navigation-actions";
import {
  createRoundAction,
  updateSettingsAction,
} from "../actions/settings-actions";
import {
  createTournamentAction,
  type CreateTournamentActionResult,
  type CreateTournamentInput,
} from "../actions/setup-actions";
import { t } from "../i18n";
import type { PageNavigateHandler } from "../workflow/page-navigation";
import {
  planWizardFollowUpOps,
  planWizardOnlinePatch,
  presetsForWizardFormat,
  teamsInDebateForFormat,
  toCreateTournamentParams,
  WIZARD_FORMATS,
  wizardDefaultsFor,
  type WizardAnswers,
  type WizardFormatId,
  type WizardOnlineAddons,
} from "../workflow/wizard-plan";

export interface CreateTournamentWizardProps {
  run: ActionRunner;
  onPickDirectory?: () => Promise<string | undefined>;
  onNavigate?: PageNavigateHandler;
  /**
   * Called once when tournament creation finishes (after follow-up choices are saved),
   * for both full-success and partial-failure outcomes.
   */
  onCreated?: () => void;
  /**
   * Called by the buttons shown after creating ("Add participants", "Review settings"). When
   * given, the wizard creates the tournament without opening its folder (which reloads the
   * window), so every choice is saved first; this callback then opens the folder and the page.
   */
  onFinished?: (page: "participants" | "settings") => void;
  onCancel?: () => void;
}

const TOTAL_STEPS = 8;

const STEP_TITLE_KEYS: readonly string[] = [
  "setup.wizard.stepBasics",
  "setup.wizard.stepFormat",
  "setup.wizard.stepScoring",
  "setup.wizard.stepRounds",
  "setup.wizard.stepBreaks",
  "setup.wizard.stepPublic",
  "setup.wizard.stepOnline",
  "setup.wizard.stepReview",
];

const DRAW_RULE_OPTIONS: readonly { value: PrelimDrawRule; labelKey: string }[] = [
  { value: "power_paired", labelKey: "setup.wizard.drawPowerPaired" },
  { value: "random", labelKey: "setup.wizard.drawRandom" },
  { value: "round_robin", labelKey: "setup.wizard.drawRoundRobin" },
];

interface ExtraCategoryRow {
  id: string;
  name: string;
  breakSize: string;
}

interface FailedWizardChoice {
  labels: string[];
  reason: string;
}

interface WizardOutcome {
  name: string;
  slug: string;
  dbPath: string;
  failedChoices: FailedWizardChoice[];
}

function parseFiniteNumber(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return Number.NaN;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
}

function isRefusalMessage(message: string): boolean {
  return message === t("extensions.refusedToHost");
}

function formatLabelAndBlurb(format: WizardFormatId): { label: string; blurb: string } {
  switch (format) {
    case "bp":
      return {
        label: t("setup.wizard.formatBp"),
        blurb: t("setup.wizard.formatBpBlurb"),
      };
    case "uadc":
      return {
        label: t("setup.wizard.formatUadc"),
        blurb: t("setup.wizard.formatUadcBlurb"),
      };
    case "australs":
      return {
        label: t("setup.wizard.formatAustrals"),
        blurb: t("setup.wizard.formatAustralsBlurb"),
      };
    case "wsdc":
      return {
        label: t("setup.wizard.formatWsdc"),
        blurb: t("setup.wizard.formatWsdcBlurb"),
      };
    case "custom_2team":
      return {
        label: t("setup.wizard.formatCustom2Team"),
        blurb: t("setup.wizard.formatCustom2TeamBlurb"),
      };
  }
}

function drawRuleLabel(rule: PrelimDrawRule): string {
  const match = DRAW_RULE_OPTIONS.find((item) => item.value === rule);
  return match !== undefined ? t(match.labelKey) : rule;
}

function describeSettingsChoiceLabels(payload: SettingsUpdatePayload): string[] {
  const labels: string[] = [];
  if (payload.shortName !== undefined) {
    labels.push(t("setup.wizard.choiceShortName"));
  }
  const prefs = payload.preferences;
  if (
    prefs.minSpeakerScore !== undefined ||
    prefs.maxSpeakerScore !== undefined ||
    prefs.stepSpeakerScore !== undefined ||
    prefs.replyScoresEnabled !== undefined ||
    prefs.minReplyScore !== undefined ||
    prefs.maxReplyScore !== undefined
  ) {
    labels.push(t("setup.wizard.choiceScoring"));
  }
  if (prefs.drawRule !== undefined) {
    labels.push(t("setup.wizard.choiceDrawRule"));
  }
  if (
    prefs.publicDraw !== undefined ||
    prefs.publicResults !== undefined ||
    prefs.publicStandings !== undefined ||
    prefs.publicMotions !== undefined
  ) {
    labels.push(t("setup.wizard.choicePublicInfo"));
  }
  return labels.length > 0 ? labels : [t("setup.wizard.choiceScoring")];
}

export const CreateTournamentWizard: React.FC<CreateTournamentWizardProps> = ({
  run,
  onPickDirectory,
  onNavigate,
  onCreated,
  onFinished,
  onCancel,
}) => {
  const baseId = React.useId();
  const initialDefaults = React.useMemo(() => wizardDefaultsFor("bp", "bp"), []);

  const [step, setStep] = React.useState(0);
  const stepHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
  const resultHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
  const prevStepRef = React.useRef(step);
  const fieldRefs = React.useRef<Record<string, HTMLElement | null>>({});
  const nextExtraIdRef = React.useRef(1);

  // Step 1: Basics
  const [name, setName] = React.useState("");
  const [shortName, setShortName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [directory, setDirectory] = React.useState("");
  const [directoryNotice, setDirectoryNotice] = React.useState<string | null>(null);

  // Step 2: Format and rules
  const [format, setFormat] = React.useState<WizardFormatId>(initialDefaults.format);
  const [presetId, setPresetId] = React.useState(initialDefaults.presetId);

  // Step 3: Scoring
  const [minSpeakerScore, setMinSpeakerScore] = React.useState(
    String(initialDefaults.minSpeakerScore),
  );
  const [maxSpeakerScore, setMaxSpeakerScore] = React.useState(
    String(initialDefaults.maxSpeakerScore),
  );
  const [stepSpeakerScore, setStepSpeakerScore] = React.useState(
    String(initialDefaults.stepSpeakerScore),
  );
  const [replyScoresEnabled, setReplyScoresEnabled] = React.useState(
    initialDefaults.replyScoresEnabled,
  );
  const [minReplyScore, setMinReplyScore] = React.useState(
    String(initialDefaults.minReplyScore),
  );
  const [maxReplyScore, setMaxReplyScore] = React.useState(
    String(initialDefaults.maxReplyScore),
  );

  // Step 4: Rounds
  const [prelimRounds, setPrelimRounds] = React.useState(
    String(initialDefaults.prelimRounds),
  );
  const [drawRule, setDrawRule] = React.useState<PrelimDrawRule>(
    initialDefaults.drawRule,
  );

  // Step 5: Break
  const [openBreakSize, setOpenBreakSize] = React.useState(
    String(initialDefaults.openBreakSize),
  );
  const [openReserveSize, setOpenReserveSize] = React.useState(
    String(initialDefaults.openReserveSize),
  );
  const [extraCategories, setExtraCategories] = React.useState<ExtraCategoryRow[]>([]);

  // Step 6: Public information
  const [publicDraw, setPublicDraw] = React.useState(initialDefaults.publicDraw);
  const [publicResults, setPublicResults] = React.useState(initialDefaults.publicResults);
  const [publicStandings, setPublicStandings] = React.useState(
    initialDefaults.publicStandings,
  );
  const [publicMotions, setPublicMotions] = React.useState(initialDefaults.publicMotions);

  // Step 7: Online
  const [onlineAddons, setOnlineAddons] = React.useState<WizardOnlineAddons>(
    initialDefaults.onlineAddons,
  );

  // Validation & execution state
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [extensionsRefused, setExtensionsRefused] = React.useState(false);
  const [outcome, setOutcome] = React.useState<WizardOutcome | null>(null);

  React.useEffect(() => {
    if (prevStepRef.current !== step) {
      prevStepRef.current = step;
      stepHeadingRef.current?.focus();
    }
  }, [step]);

  React.useEffect(() => {
    if (outcome !== null) {
      resultHeadingRef.current?.focus();
    }
  }, [outcome]);

  const registerFieldRef =
    (key: string) =>
    (el: HTMLElement | null): void => {
      fieldRefs.current[key] = el;
    };

  const clearFieldError = (key: string): void => {
    setFieldErrors((prev) => {
      if (!(key in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const applyPresetDefaults = (
    nextFormat: WizardFormatId,
    nextPresetId?: string,
  ): void => {
    const defaults = wizardDefaultsFor(nextFormat, nextPresetId);
    setFormat(defaults.format);
    setPresetId(defaults.presetId);
    setMinSpeakerScore(String(defaults.minSpeakerScore));
    setMaxSpeakerScore(String(defaults.maxSpeakerScore));
    setStepSpeakerScore(String(defaults.stepSpeakerScore));
    setReplyScoresEnabled(defaults.replyScoresEnabled);
    setMinReplyScore(String(defaults.minReplyScore));
    setMaxReplyScore(String(defaults.maxReplyScore));
    setDrawRule(defaults.drawRule);
    setOpenBreakSize(String(defaults.openBreakSize));
    setOpenReserveSize(String(defaults.openReserveSize));
    setPublicDraw(defaults.publicDraw);
    setPublicResults(defaults.publicResults);
    setPublicStandings(defaults.publicStandings);
    setPublicMotions(defaults.publicMotions);
  };

  const handleFormatChange = (nextFormat: WizardFormatId): void => {
    const matching = presetsForWizardFormat(nextFormat);
    applyPresetDefaults(nextFormat, matching[0]?.id);
  };

  const handlePresetChange = (nextPresetId: string): void => {
    applyPresetDefaults(format, nextPresetId);
  };

  const handleBrowseDirectory = async (): Promise<void> => {
    setDirectoryNotice(null);
    if (onPickDirectory === undefined) {
      setDirectoryNotice(t("setup.fileDialogUnavailable"));
      return;
    }
    const picked = await onPickDirectory();
    if (picked !== undefined) {
      setDirectory(picked);
    }
  };

  const availablePresets = React.useMemo(
    () => presetsForWizardFormat(format),
    [format],
  );
  const selectedPreset =
    getRulesPreset(presetId) ?? availablePresets[0];
  const teamsInDebate = teamsInDebateForFormat(format);

  const validateStep = (targetStep: number): Record<string, string> => {
    const errors: Record<string, string> = {};

    if (targetStep === 0) {
      if (name.trim().length === 0) {
        errors.name = t("setup.nameRequired");
      }
      if (shortName.trim().length > 15) {
        errors.shortName = t("setup.wizard.errShortNameLength");
      }
      const slugErr = validateSlug(slug.trim());
      if (slugErr.length > 0) {
        errors.slug = slugErr;
      }
    } else if (targetStep === 2) {
      const minSpk = parseFiniteNumber(minSpeakerScore);
      const maxSpk = parseFiniteNumber(maxSpeakerScore);
      const stepSpk = parseFiniteNumber(stepSpeakerScore);

      if (Number.isNaN(minSpk)) {
        errors.minSpeakerScore = t("setup.wizard.errInvalidNumber");
      }
      if (Number.isNaN(maxSpk)) {
        errors.maxSpeakerScore = t("setup.wizard.errInvalidNumber");
      }
      if (Number.isNaN(stepSpk)) {
        errors.stepSpeakerScore = t("setup.wizard.errInvalidNumber");
      } else if (stepSpk <= 0) {
        errors.stepSpeakerScore = t("setup.wizard.errStepPositive");
      }

      if (!Number.isNaN(minSpk) && !Number.isNaN(maxSpk)) {
        if (minSpk >= maxSpk) {
          errors.minSpeakerScore = t("setup.wizard.errSpeakerRange");
        } else if (!Number.isNaN(stepSpk) && stepSpk > 0 && stepSpk > maxSpk - minSpk) {
          errors.stepSpeakerScore = t("setup.wizard.errStepTooLarge");
        }
      }

      if (replyScoresEnabled) {
        const minRep = parseFiniteNumber(minReplyScore);
        const maxRep = parseFiniteNumber(maxReplyScore);
        if (Number.isNaN(minRep)) {
          errors.minReplyScore = t("setup.wizard.errInvalidNumber");
        }
        if (Number.isNaN(maxRep)) {
          errors.maxReplyScore = t("setup.wizard.errInvalidNumber");
        }
        if (!Number.isNaN(minRep) && !Number.isNaN(maxRep) && minRep >= maxRep) {
          errors.minReplyScore = t("setup.wizard.errReplyRange");
        }
      }
    } else if (targetStep === 3) {
      const prelimNum = parseFiniteNumber(prelimRounds);
      if (!Number.isInteger(prelimNum) || prelimNum < 0 || prelimNum > 20) {
        errors.prelimRounds = t("setup.wizard.errPrelimRounds");
      }
    } else if (targetStep === 4) {
      const openSize = parseFiniteNumber(openBreakSize);
      if (Number.isNaN(openSize)) {
        errors.openBreakSize = t("setup.wizard.errInvalidNumber");
      } else {
        const sizeErr = validateBreakSize(openSize, teamsInDebate);
        if (sizeErr.length > 0) {
          errors.openBreakSize = sizeErr;
        }
      }

      const reserveNum = parseFiniteNumber(openReserveSize);
      if (!Number.isInteger(reserveNum) || reserveNum < 0) {
        errors.openReserveSize = t("setup.wizard.errReserveSize");
      }

      const seenNames = new Set<string>(["open"]);
      for (const extra of extraCategories) {
        const trimmedName = extra.name.trim();
        if (trimmedName.length === 0) {
          errors[`extraName-${extra.id}`] = t("setup.wizard.errBreakNameMissing");
        } else if (seenNames.has(trimmedName.toLowerCase())) {
          errors[`extraName-${extra.id}`] = t("setup.wizard.errBreakNameDuplicate", {
            name: trimmedName,
          });
        } else {
          seenNames.add(trimmedName.toLowerCase());
        }

        const extraSize = parseFiniteNumber(extra.breakSize);
        if (Number.isNaN(extraSize)) {
          errors[`extraSize-${extra.id}`] = t("setup.wizard.errInvalidNumber");
        } else {
          const extraSizeErr = validateBreakSize(extraSize, teamsInDebate);
          if (extraSizeErr.length > 0) {
            errors[`extraSize-${extra.id}`] = extraSizeErr;
          }
        }
      }
    }

    return errors;
  };

  const goToStep = (nextStep: number): void => {
    setFieldErrors({});
    setCreateError(null);
    setExtensionsRefused(false);
    setStep(nextStep);
  };

  const handleNext = (): void => {
    const errors = validateStep(step);
    setFieldErrors(errors);
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      const firstKey = errorKeys[0];
      if (firstKey !== undefined) {
        fieldRefs.current[firstKey]?.focus();
      }
      return;
    }
    goToStep(Math.min(TOTAL_STEPS - 1, step + 1));
  };

  const handleBack = (): void => {
    goToStep(Math.max(0, step - 1));
  };

  const buildAnswers = (): WizardAnswers => {
    const fallback = wizardDefaultsFor(format, selectedPreset?.id);
    const minSpk = parseFiniteNumber(minSpeakerScore);
    const maxSpk = parseFiniteNumber(maxSpeakerScore);
    const stepSpk = parseFiniteNumber(stepSpeakerScore);
    const minRep = parseFiniteNumber(minReplyScore);
    const maxRep = parseFiniteNumber(maxReplyScore);
    const prelim = parseFiniteNumber(prelimRounds);
    const openSize = parseFiniteNumber(openBreakSize);
    const reserveSize = parseFiniteNumber(openReserveSize);

    return {
      name: name.trim(),
      shortName: shortName.trim(),
      slug: slug.trim(),
      directory: directory.trim(),
      format,
      presetId: selectedPreset?.id ?? fallback.presetId,
      minSpeakerScore: Number.isNaN(minSpk) ? fallback.minSpeakerScore : minSpk,
      maxSpeakerScore: Number.isNaN(maxSpk) ? fallback.maxSpeakerScore : maxSpk,
      stepSpeakerScore: Number.isNaN(stepSpk) ? fallback.stepSpeakerScore : stepSpk,
      replyScoresEnabled,
      minReplyScore: Number.isNaN(minRep) ? fallback.minReplyScore : minRep,
      maxReplyScore: Number.isNaN(maxRep) ? fallback.maxReplyScore : maxRep,
      prelimRounds: Number.isInteger(prelim) ? prelim : fallback.prelimRounds,
      drawRule,
      openBreakSize: Number.isInteger(openSize) ? openSize : fallback.openBreakSize,
      openReserveSize: Number.isInteger(reserveSize)
        ? reserveSize
        : fallback.openReserveSize,
      extraBreakCategories: extraCategories.map((extra) => ({
        name: extra.name.trim(),
        breakSize: parseFiniteNumber(extra.breakSize),
      })),
      publicDraw,
      publicResults,
      publicStandings,
      publicMotions,
      onlineAddons: { ...onlineAddons },
    };
  };

  const finish = (page: "participants" | "settings"): void => {
    if (onFinished !== undefined) onFinished(page);
    else onNavigate?.(page);
  };

  const handleCreate = async (): Promise<void> => {
    const answers = buildAnswers();
    setCreating(true);
    setCreateError(null);
    setExtensionsRefused(false);

    try {
      const createResult = await run<CreateTournamentInput, CreateTournamentActionResult>(
        createTournamentAction,
        { ...toCreateTournamentParams(answers), deferWorkspace: onFinished !== undefined },
      );
      if (!createResult.ok) {
        setExtensionsRefused(createResult.errors.some(isRefusalMessage));
        setCreateError(createResult.errors.join("; "));
        return;
      }

      const created = createResult.result;
      const followUpOps = planWizardFollowUpOps(answers, created.state);
      const onlinePatch = planWizardOnlinePatch(answers);
      const failedChoices: FailedWizardChoice[] = [];

      for (const op of followUpOps) {
        if (op.type === "settings.update") {
          const labels = describeSettingsChoiceLabels(op.payload);
          try {
            const res = await run(updateSettingsAction, {
              preferences: op.payload.preferences,
              ...(op.payload.shortName !== undefined
                ? { shortName: op.payload.shortName }
                : {}),
            });
            if (!res.ok) {
              failedChoices.push({
                labels,
                reason: res.errors.join("; "),
              });
            }
          } catch (error) {
            failedChoices.push({
              labels,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        } else if (op.type === "break.categories_save") {
          const labels = [t("setup.wizard.choiceBreakCategories")];
          try {
            const res = await run(saveBreakCategoriesAction, {
              categories: op.payload.categories,
            });
            if (!res.ok) {
              failedChoices.push({
                labels,
                reason: res.errors.join("; "),
              });
            }
          } catch (error) {
            failedChoices.push({
              labels,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        } else if (op.type === "round.create") {
          const labels = [
            t("setup.wizard.choiceEliminationRound", {
              name: op.payload.round.name,
            }),
          ];
          try {
            const res = await run(createRoundAction, {
              round: op.payload.round,
            });
            if (!res.ok) {
              failedChoices.push({
                labels,
                reason: res.errors.join("; "),
              });
            }
          } catch (error) {
            failedChoices.push({
              labels,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }

      if (onlinePatch !== null) {
        const labels = [t("setup.wizard.choiceOnlineAddons")];
        try {
          const res = await run<UpdateOnlineSettingsArgs, CredentialActionResult>(
            updateOnlineSettingsAction,
            { patch: onlinePatch },
          );
          if (!res.ok) {
            failedChoices.push({
              labels,
              reason: res.errors.join("; "),
            });
          }
        } catch (error) {
          failedChoices.push({
            labels,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }

      setOutcome({
        name: created.state.tournament.name,
        slug: created.state.tournament.slug,
        dbPath: created.dbPath,
        failedChoices,
      });
      onCreated?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isExtensionsLoadedError(message)) {
        setExtensionsRefused(true);
        setCreateError(t("extensions.refusedToHost"));
      } else {
        setCreateError(message);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleStepSubmit = (event: React.FormEvent): void => {
    event.preventDefault();
    if (step < TOTAL_STEPS - 1) {
      handleNext();
    } else {
      void handleCreate();
    }
  };

  // Compute elimination round preview for Step 5 & Review
  const previewMaxBreakSize = React.useMemo(() => {
    const sizes: number[] = [];
    const openSize = parseFiniteNumber(openBreakSize);
    if (validateBreakSize(openSize, teamsInDebate) === "") {
      sizes.push(openSize);
    }
    for (const extra of extraCategories) {
      const extraSize = parseFiniteNumber(extra.breakSize);
      if (validateBreakSize(extraSize, teamsInDebate) === "") {
        sizes.push(extraSize);
      }
    }
    return sizes.length > 0 ? Math.max(...sizes) : 0;
  }, [openBreakSize, extraCategories, teamsInDebate]);

  const elimPreviewLabels = React.useMemo(() => {
    const count = eliminationRoundCount(previewMaxBreakSize, teamsInDebate);
    return eliminationRoundLabels(count);
  }, [previewMaxBreakSize, teamsInDebate]);

  if (outcome !== null) {
    if (outcome.failedChoices.length > 0) {
      return (
        <section
          className="simpletab-section"
          aria-labelledby={`${baseId}-partial-h`}
        >
          <h2
            id={`${baseId}-partial-h`}
            ref={resultHeadingRef}
            tabIndex={-1}
            className="simpletab-subtitle"
          >
            {t("setup.wizard.partialWarningTitle")}
          </h2>
          <div className="simpletab-alert simpletab-alert-warning" role="alert">
            <p>
              {t("setup.wizard.partialWarningBody", { dbPath: outcome.dbPath })}
            </p>
            <ul className="simpletab-issue-list">
              {outcome.failedChoices.map((item, idx) => (
                <li key={idx}>
                  <strong>{item.labels.join(", ")}:</strong> {item.reason}
                </li>
              ))}
            </ul>
          </div>
          <div className="simpletab-actions">
            <button
              type="button"
              className="theia-button"
              data-action={openSettingsPageAction.id}
              onClick={() => finish("settings")}
            >
              {t("setup.wizard.openSettings")}
            </button>
          </div>
        </section>
      );
    }

    return (
      <section
        className="simpletab-section"
        aria-labelledby={`${baseId}-created-h`}
      >
        <h2
          id={`${baseId}-created-h`}
          ref={resultHeadingRef}
          tabIndex={-1}
          className="simpletab-subtitle"
        >
          {t("setup.wizard.createdTitle")}
        </h2>
        <div className="simpletab-alert simpletab-alert-success" role="status">
          {t("setup.wizard.createdBody", {
            name: outcome.name,
            slug: outcome.slug,
            dbPath: outcome.dbPath,
          })}
        </div>
        <div className="simpletab-actions">
          <button
            type="button"
            className="theia-button"
            data-action={openParticipantsPageAction.id}
            onClick={() => finish("participants")}
          >
            {t("setup.wizard.addParticipants")}
          </button>
          <button
            type="button"
            className="theia-button secondary"
            data-action={openSettingsPageAction.id}
            onClick={() => finish("settings")}
          >
            {t("setup.wizard.reviewSettings")}
          </button>
        </div>
      </section>
    );
  }

  const currentStepTitle = t(STEP_TITLE_KEYS[step] ?? "setup.wizard.stepBasics");

  return (
    <section className="simpletab-section" aria-labelledby={`${baseId}-wizard-h`}>
      <h2 id={`${baseId}-wizard-h`} className="simpletab-subtitle">
        {t("setup.wizard.title")}
      </h2>
      <p className="simpletab-hint">{t("setup.wizard.intro")}</p>

      <p className="simpletab-wizard-progress" role="status">
        {t("setup.wizard.stepProgress", {
          current: step + 1,
          total: TOTAL_STEPS,
        })}
      </p>

      <nav aria-label={t("setup.wizard.stepsLabel")}>
        <ol className="simpletab-wizard-steps">
          {STEP_TITLE_KEYS.map((titleKey, idx) => {
            const isCurrent = idx === step;
            const isCompleted = idx < step;
            const stateClass = isCurrent
              ? "is-current"
              : isCompleted
                ? "is-completed"
                : "is-upcoming";
            return (
              <li
                key={titleKey}
                className={`simpletab-wizard-step ${stateClass}`}
                aria-current={isCurrent ? "step" : undefined}
              >
                <span className="simpletab-wizard-step-marker" aria-hidden="true">
                  {isCompleted ? <span className="codicon codicon-check" /> : idx + 1}
                </span>
                <span className="simpletab-wizard-step-name">{t(titleKey)}</span>
                {isCurrent ? (
                  <span className="simpletab-sr-only">
                    {" "}
                    {t("setup.wizard.stepCurrent")}
                  </span>
                ) : isCompleted ? (
                  <span className="simpletab-sr-only">
                    {" "}
                    {t("setup.wizard.stepCompleted")}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </nav>

      <form
        className="simpletab-form"
        aria-labelledby={`${baseId}-step-h`}
        noValidate
        onSubmit={handleStepSubmit}
      >
        <h3
          id={`${baseId}-step-h`}
          ref={stepHeadingRef}
          tabIndex={-1}
          className="simpletab-subtitle"
        >
          {currentStepTitle}
        </h3>

        {step === 0 ? (
          <div className="simpletab-form-grid">
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-name`}>{t("setup.wizard.nameLabel")}</label>
              <input
                ref={registerFieldRef("name")}
                id={`${baseId}-name`}
                name="name"
                type="text"
                required
                placeholder={t("setup.wizard.namePlaceholder")}
                aria-invalid={fieldErrors.name !== undefined}
                aria-describedby={
                  fieldErrors.name !== undefined
                    ? `${baseId}-name-err`
                    : `${baseId}-name-hint`
                }
                value={name}
                onChange={(e) => {
                  const next = e.target.value;
                  setName(next);
                  clearFieldError("name");
                  if (!slugEdited) {
                    setSlug(slugify(next));
                    clearFieldError("slug");
                  }
                }}
              />
              <span id={`${baseId}-name-hint`} className="simpletab-hint">
                {t("setup.wizard.nameHint")}
              </span>
              {fieldErrors.name !== undefined ? (
                <span id={`${baseId}-name-err`} className="simpletab-field-error">
                  {fieldErrors.name}
                </span>
              ) : null}
            </div>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-short-name`}>
                {t("setup.wizard.shortNameLabel")}
              </label>
              <input
                ref={registerFieldRef("shortName")}
                id={`${baseId}-short-name`}
                name="shortName"
                type="text"
                maxLength={15}
                placeholder={t("setup.wizard.shortNamePlaceholder")}
                aria-invalid={fieldErrors.shortName !== undefined}
                aria-describedby={
                  fieldErrors.shortName !== undefined
                    ? `${baseId}-short-name-err`
                    : `${baseId}-short-name-hint`
                }
                value={shortName}
                onChange={(e) => {
                  setShortName(e.target.value);
                  clearFieldError("shortName");
                }}
              />
              <span id={`${baseId}-short-name-hint`} className="simpletab-hint">
                {t("setup.wizard.shortNameHint")}
              </span>
              {fieldErrors.shortName !== undefined ? (
                <span
                  id={`${baseId}-short-name-err`}
                  className="simpletab-field-error"
                >
                  {fieldErrors.shortName}
                </span>
              ) : null}
            </div>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-slug`}>{t("setup.wizard.slugLabel")}</label>
              <input
                ref={registerFieldRef("slug")}
                id={`${baseId}-slug`}
                name="slug"
                type="text"
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={t("setup.wizard.slugPlaceholder")}
                aria-invalid={fieldErrors.slug !== undefined}
                aria-describedby={
                  fieldErrors.slug !== undefined
                    ? `${baseId}-slug-err`
                    : `${baseId}-slug-hint`
                }
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value);
                  clearFieldError("slug");
                }}
              />
              <span id={`${baseId}-slug-hint`} className="simpletab-hint">
                {t("setup.wizard.slugHint")}
              </span>
              {fieldErrors.slug !== undefined ? (
                <span id={`${baseId}-slug-err`} className="simpletab-field-error">
                  {fieldErrors.slug}
                </span>
              ) : null}
            </div>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-dir`}>
                {t("setup.wizard.directoryLabel")}
              </label>
              <div className="simpletab-input-row">
                <input
                  id={`${baseId}-dir`}
                  name="directory"
                  type="text"
                  aria-describedby={`${baseId}-dir-hint`}
                  value={directory}
                  onChange={(e) => {
                    setDirectory(e.target.value);
                    setDirectoryNotice(null);
                  }}
                />
                <button
                  type="button"
                  className="theia-button secondary"
                  data-view-only
                  onClick={() => {
                    void handleBrowseDirectory();
                  }}
                >
                  {t("setup.browseFolder")}
                </button>
              </div>
              <span id={`${baseId}-dir-hint`} className="simpletab-hint">
                {t("setup.wizard.directoryHint")}
              </span>
              {directoryNotice !== null ? (
                <span className="simpletab-hint" role="status">
                  {directoryNotice}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <>
            <p className="simpletab-hint">{t("setup.wizard.formatIntro")}</p>
            <fieldset className="simpletab-fieldset">
              <legend>{t("setup.wizard.formatLegend")}</legend>
              <div className="simpletab-wizard-radio-list">
                {WIZARD_FORMATS.map((fmt) => {
                  const info = formatLabelAndBlurb(fmt);
                  const radioId = `${baseId}-format-${fmt}`;
                  return (
                    <div key={fmt} className="simpletab-wizard-radio-item">
                      <div className="simpletab-checkbox-item">
                        <input
                          id={radioId}
                          name="wizard-format"
                          type="radio"
                          value={fmt}
                          checked={format === fmt}
                          aria-describedby={`${radioId}-blurb`}
                          onChange={() => handleFormatChange(fmt)}
                        />
                        <label htmlFor={radioId}>{info.label}</label>
                      </div>
                      <span id={`${radioId}-blurb`} className="simpletab-hint">
                        {info.blurb}
                      </span>
                    </div>
                  );
                })}
              </div>
            </fieldset>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-preset`}>
                {t("setup.wizard.rulesPresetLabel")}
              </label>
              <select
                id={`${baseId}-preset`}
                name="presetId"
                aria-describedby={`${baseId}-preset-help ${baseId}-preset-blurb`}
                value={selectedPreset?.id ?? ""}
                onChange={(e) => handlePresetChange(e.target.value)}
              >
                {availablePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
              {selectedPreset !== undefined ? (
                <span id={`${baseId}-preset-blurb`} className="simpletab-hint">
                  {selectedPreset.blurb}
                </span>
              ) : null}
              <span id={`${baseId}-preset-help`} className="simpletab-hint">
                {t("setup.wizard.rulesPresetHelp")}
              </span>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <div className="simpletab-form-grid">
              <div className="simpletab-field">
                <label htmlFor={`${baseId}-min-spk`}>
                  {t("setup.wizard.minSpeakerScore")}
                </label>
                <input
                  ref={registerFieldRef("minSpeakerScore")}
                  id={`${baseId}-min-spk`}
                  name="minSpeakerScore"
                  type="number"
                  step="any"
                  aria-invalid={fieldErrors.minSpeakerScore !== undefined}
                  aria-describedby={
                    fieldErrors.minSpeakerScore !== undefined
                      ? `${baseId}-min-spk-err`
                      : undefined
                  }
                  value={minSpeakerScore}
                  onChange={(e) => {
                    setMinSpeakerScore(e.target.value);
                    clearFieldError("minSpeakerScore");
                  }}
                />
                {fieldErrors.minSpeakerScore !== undefined ? (
                  <span
                    id={`${baseId}-min-spk-err`}
                    className="simpletab-field-error"
                  >
                    {fieldErrors.minSpeakerScore}
                  </span>
                ) : null}
              </div>

              <div className="simpletab-field">
                <label htmlFor={`${baseId}-max-spk`}>
                  {t("setup.wizard.maxSpeakerScore")}
                </label>
                <input
                  ref={registerFieldRef("maxSpeakerScore")}
                  id={`${baseId}-max-spk`}
                  name="maxSpeakerScore"
                  type="number"
                  step="any"
                  aria-invalid={fieldErrors.maxSpeakerScore !== undefined}
                  aria-describedby={
                    fieldErrors.maxSpeakerScore !== undefined
                      ? `${baseId}-max-spk-err`
                      : undefined
                  }
                  value={maxSpeakerScore}
                  onChange={(e) => {
                    setMaxSpeakerScore(e.target.value);
                    clearFieldError("maxSpeakerScore");
                    clearFieldError("minSpeakerScore");
                  }}
                />
                {fieldErrors.maxSpeakerScore !== undefined ? (
                  <span
                    id={`${baseId}-max-spk-err`}
                    className="simpletab-field-error"
                  >
                    {fieldErrors.maxSpeakerScore}
                  </span>
                ) : null}
              </div>

              <div className="simpletab-field">
                <label htmlFor={`${baseId}-step-spk`}>
                  {t("setup.wizard.scoreStep")}
                </label>
                <input
                  ref={registerFieldRef("stepSpeakerScore")}
                  id={`${baseId}-step-spk`}
                  name="stepSpeakerScore"
                  type="number"
                  step="any"
                  aria-invalid={fieldErrors.stepSpeakerScore !== undefined}
                  aria-describedby={
                    fieldErrors.stepSpeakerScore !== undefined
                      ? `${baseId}-step-spk-err`
                      : `${baseId}-step-spk-hint`
                  }
                  value={stepSpeakerScore}
                  onChange={(e) => {
                    setStepSpeakerScore(e.target.value);
                    clearFieldError("stepSpeakerScore");
                  }}
                />
                <span id={`${baseId}-step-spk-hint`} className="simpletab-hint">
                  {t("setup.wizard.scoreStepHelp")}
                </span>
                {fieldErrors.stepSpeakerScore !== undefined ? (
                  <span
                    id={`${baseId}-step-spk-err`}
                    className="simpletab-field-error"
                  >
                    {fieldErrors.stepSpeakerScore}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="simpletab-field">
              <div className="simpletab-checkbox-item">
                <input
                  id={`${baseId}-reply-enabled`}
                  name="replyScoresEnabled"
                  type="checkbox"
                  checked={replyScoresEnabled}
                  aria-describedby={`${baseId}-reply-help`}
                  onChange={(e) => {
                    setReplyScoresEnabled(e.target.checked);
                    clearFieldError("minReplyScore");
                    clearFieldError("maxReplyScore");
                  }}
                />
                <label htmlFor={`${baseId}-reply-enabled`}>
                  {t("setup.wizard.replyScored")}
                </label>
              </div>
              <span id={`${baseId}-reply-help`} className="simpletab-hint">
                {t("setup.wizard.replyScoredHelp")}
              </span>
            </div>

            {replyScoresEnabled ? (
              <div className="simpletab-form-grid">
                <div className="simpletab-field">
                  <label htmlFor={`${baseId}-min-rep`}>
                    {t("setup.wizard.minReplyScore")}
                  </label>
                  <input
                    ref={registerFieldRef("minReplyScore")}
                    id={`${baseId}-min-rep`}
                    name="minReplyScore"
                    type="number"
                    step="any"
                    aria-invalid={fieldErrors.minReplyScore !== undefined}
                    aria-describedby={
                      fieldErrors.minReplyScore !== undefined
                        ? `${baseId}-min-rep-err`
                        : undefined
                    }
                    value={minReplyScore}
                    onChange={(e) => {
                      setMinReplyScore(e.target.value);
                      clearFieldError("minReplyScore");
                    }}
                  />
                  {fieldErrors.minReplyScore !== undefined ? (
                    <span
                      id={`${baseId}-min-rep-err`}
                      className="simpletab-field-error"
                    >
                      {fieldErrors.minReplyScore}
                    </span>
                  ) : null}
                </div>

                <div className="simpletab-field">
                  <label htmlFor={`${baseId}-max-rep`}>
                    {t("setup.wizard.maxReplyScore")}
                  </label>
                  <input
                    ref={registerFieldRef("maxReplyScore")}
                    id={`${baseId}-max-rep`}
                    name="maxReplyScore"
                    type="number"
                    step="any"
                    aria-invalid={fieldErrors.maxReplyScore !== undefined}
                    aria-describedby={
                      fieldErrors.maxReplyScore !== undefined
                        ? `${baseId}-max-rep-err`
                        : undefined
                    }
                    value={maxReplyScore}
                    onChange={(e) => {
                      setMaxReplyScore(e.target.value);
                      clearFieldError("maxReplyScore");
                      clearFieldError("minReplyScore");
                    }}
                  />
                  {fieldErrors.maxReplyScore !== undefined ? (
                    <span
                      id={`${baseId}-max-rep-err`}
                      className="simpletab-field-error"
                    >
                      {fieldErrors.maxReplyScore}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {step === 3 ? (
          <div className="simpletab-form-grid">
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-prelim-rounds`}>
                {t("setup.wizard.prelimRoundsLabel")}
              </label>
              <input
                ref={registerFieldRef("prelimRounds")}
                id={`${baseId}-prelim-rounds`}
                name="prelimRounds"
                type="number"
                min={0}
                max={20}
                step={1}
                required
                aria-invalid={fieldErrors.prelimRounds !== undefined}
                aria-describedby={
                  fieldErrors.prelimRounds !== undefined
                    ? `${baseId}-prelim-err`
                    : `${baseId}-prelim-hint`
                }
                value={prelimRounds}
                onChange={(e) => {
                  setPrelimRounds(e.target.value);
                  clearFieldError("prelimRounds");
                }}
              />
              <span id={`${baseId}-prelim-hint`} className="simpletab-hint">
                {t("setup.wizard.prelimRoundsHint")}
              </span>
              {fieldErrors.prelimRounds !== undefined ? (
                <span id={`${baseId}-prelim-err`} className="simpletab-field-error">
                  {fieldErrors.prelimRounds}
                </span>
              ) : null}
            </div>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-draw-rule`}>
                {t("setup.wizard.drawMethodLabel")}
              </label>
              <select
                id={`${baseId}-draw-rule`}
                name="drawRule"
                aria-describedby={`${baseId}-draw-rule-help`}
                value={drawRule}
                onChange={(e) => setDrawRule(e.target.value as PrelimDrawRule)}
              >
                {DRAW_RULE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
              <span id={`${baseId}-draw-rule-help`} className="simpletab-hint">
                {t("setup.wizard.drawMethodHelp")}
              </span>
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <>
            <p className="simpletab-hint">{t("setup.wizard.breaksIntro")}</p>
            <fieldset className="simpletab-fieldset">
              <legend>{t("setup.wizard.openBreakLegend")}</legend>
              <div className="simpletab-form-grid">
                <div className="simpletab-field">
                  <label htmlFor={`${baseId}-open-break-size`}>
                    {t("setup.wizard.breakSizeLabel")}
                  </label>
                  <input
                    ref={registerFieldRef("openBreakSize")}
                    id={`${baseId}-open-break-size`}
                    name="openBreakSize"
                    type="number"
                    min={teamsInDebate}
                    step={teamsInDebate === 4 ? 2 : 1}
                    aria-invalid={fieldErrors.openBreakSize !== undefined}
                    aria-describedby={
                      fieldErrors.openBreakSize !== undefined
                        ? `${baseId}-open-break-size-err`
                        : undefined
                    }
                    value={openBreakSize}
                    onChange={(e) => {
                      setOpenBreakSize(e.target.value);
                      clearFieldError("openBreakSize");
                    }}
                  />
                  {fieldErrors.openBreakSize !== undefined ? (
                    <span
                      id={`${baseId}-open-break-size-err`}
                      className="simpletab-field-error"
                    >
                      {fieldErrors.openBreakSize}
                    </span>
                  ) : null}
                </div>

                <div className="simpletab-field">
                  <label htmlFor={`${baseId}-open-reserve-size`}>
                    {t("setup.wizard.reserveSizeLabel")}
                  </label>
                  <input
                    ref={registerFieldRef("openReserveSize")}
                    id={`${baseId}-open-reserve-size`}
                    name="openReserveSize"
                    type="number"
                    min={0}
                    step={1}
                    aria-invalid={fieldErrors.openReserveSize !== undefined}
                    aria-describedby={
                      fieldErrors.openReserveSize !== undefined
                        ? `${baseId}-open-reserve-err`
                        : undefined
                    }
                    value={openReserveSize}
                    onChange={(e) => {
                      setOpenReserveSize(e.target.value);
                      clearFieldError("openReserveSize");
                    }}
                  />
                  {fieldErrors.openReserveSize !== undefined ? (
                    <span
                      id={`${baseId}-open-reserve-err`}
                      className="simpletab-field-error"
                    >
                      {fieldErrors.openReserveSize}
                    </span>
                  ) : null}
                </div>
              </div>
            </fieldset>

            <div className="simpletab-wizard-extras">
              <h4 className="simpletab-subtitle">
                {t("setup.wizard.extraCategoriesHeading")}
              </h4>
              {extraCategories.map((extra, idx) => {
                const nameErrKey = `extraName-${extra.id}`;
                const sizeErrKey = `extraSize-${extra.id}`;
                const nameErr = fieldErrors[nameErrKey];
                const sizeErr = fieldErrors[sizeErrKey];
                return (
                  <fieldset key={extra.id} className="simpletab-fieldset">
                    <legend>
                      {t("setup.wizard.extraCategoryLegend", { number: idx + 1 })}
                    </legend>
                    <div className="simpletab-wizard-extra-row">
                      <div className="simpletab-field">
                        <label htmlFor={`${baseId}-extra-name-${extra.id}`}>
                          {t("setup.wizard.breakNameLabel")}
                        </label>
                        <input
                          ref={registerFieldRef(nameErrKey)}
                          id={`${baseId}-extra-name-${extra.id}`}
                          type="text"
                          placeholder={t("setup.wizard.breakNamePlaceholder")}
                          aria-invalid={nameErr !== undefined}
                          aria-describedby={
                            nameErr !== undefined
                              ? `${baseId}-extra-name-err-${extra.id}`
                              : undefined
                          }
                          value={extra.name}
                          onChange={(e) => {
                            const nextName = e.target.value;
                            setExtraCategories((prev) =>
                              prev.map((row) =>
                                row.id === extra.id
                                  ? { ...row, name: nextName }
                                  : row,
                              ),
                            );
                            clearFieldError(nameErrKey);
                          }}
                        />
                        {nameErr !== undefined ? (
                          <span
                            id={`${baseId}-extra-name-err-${extra.id}`}
                            className="simpletab-field-error"
                          >
                            {nameErr}
                          </span>
                        ) : null}
                      </div>

                      <div className="simpletab-field">
                        <label htmlFor={`${baseId}-extra-size-${extra.id}`}>
                          {t("setup.wizard.breakSizeLabel")}
                        </label>
                        <input
                          ref={registerFieldRef(sizeErrKey)}
                          id={`${baseId}-extra-size-${extra.id}`}
                          type="number"
                          min={teamsInDebate}
                          step={teamsInDebate === 4 ? 2 : 1}
                          aria-invalid={sizeErr !== undefined}
                          aria-describedby={
                            sizeErr !== undefined
                              ? `${baseId}-extra-size-err-${extra.id}`
                              : undefined
                          }
                          value={extra.breakSize}
                          onChange={(e) => {
                            const nextSize = e.target.value;
                            setExtraCategories((prev) =>
                              prev.map((row) =>
                                row.id === extra.id
                                  ? { ...row, breakSize: nextSize }
                                  : row,
                              ),
                            );
                            clearFieldError(sizeErrKey);
                          }}
                        />
                        {sizeErr !== undefined ? (
                          <span
                            id={`${baseId}-extra-size-err-${extra.id}`}
                            className="simpletab-field-error"
                          >
                            {sizeErr}
                          </span>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        className="theia-button secondary"
                        data-view-only
                        onClick={() => {
                          setExtraCategories((prev) =>
                            prev.filter((row) => row.id !== extra.id),
                          );
                          clearFieldError(nameErrKey);
                          clearFieldError(sizeErrKey);
                        }}
                      >
                        {t("setup.wizard.removeBreak", { number: idx + 1 })}
                      </button>
                    </div>
                  </fieldset>
                );
              })}

              <div className="simpletab-actions">
                <button
                  type="button"
                  className="theia-button secondary"
                  data-view-only
                  onClick={() => {
                    const id = String(nextExtraIdRef.current++);
                    const defaultExtraSize = teamsInDebate === 4 ? "8" : "4";
                    setExtraCategories((prev) => [
                      ...prev,
                      { id, name: "", breakSize: defaultExtraSize },
                    ]);
                  }}
                >
                  {t("setup.wizard.addBreak")}
                </button>
              </div>
            </div>

            <div className="simpletab-wizard-elim-preview" role="status">
              <strong>
                {t("setup.wizard.elimPreviewHeading", {
                  count: elimPreviewLabels.length,
                })}
              </strong>
              {elimPreviewLabels.length > 0 ? (
                <p className="simpletab-hint">
                  {elimPreviewLabels
                    .map((item) => `${item.name} (${item.abbr})`)
                    .join(" → ")}
                </p>
              ) : (
                <p className="simpletab-hint">
                  {t("setup.wizard.noEliminationRounds")}
                </p>
              )}
            </div>
          </>
        ) : null}

        {step === 5 ? (
          <>
            <p className="simpletab-hint">{t("setup.wizard.publicIntro")}</p>
            <fieldset className="simpletab-fieldset">
              <legend>{t("setup.wizard.stepPublic")}</legend>
              <div className="simpletab-checkbox-row">
                <label
                  className="simpletab-checkbox-item"
                  htmlFor={`${baseId}-pub-draw`}
                >
                  <input
                    id={`${baseId}-pub-draw`}
                    name="publicDraw"
                    type="checkbox"
                    checked={publicDraw}
                    onChange={(e) => setPublicDraw(e.target.checked)}
                  />
                  <span>{t("setup.wizard.publicDraw")}</span>
                </label>
                <label
                  className="simpletab-checkbox-item"
                  htmlFor={`${baseId}-pub-results`}
                >
                  <input
                    id={`${baseId}-pub-results`}
                    name="publicResults"
                    type="checkbox"
                    checked={publicResults}
                    onChange={(e) => setPublicResults(e.target.checked)}
                  />
                  <span>{t("setup.wizard.publicResults")}</span>
                </label>
                <label
                  className="simpletab-checkbox-item"
                  htmlFor={`${baseId}-pub-standings`}
                >
                  <input
                    id={`${baseId}-pub-standings`}
                    name="publicStandings"
                    type="checkbox"
                    checked={publicStandings}
                    onChange={(e) => setPublicStandings(e.target.checked)}
                  />
                  <span>{t("setup.wizard.publicStandings")}</span>
                </label>
                <label
                  className="simpletab-checkbox-item"
                  htmlFor={`${baseId}-pub-motions`}
                >
                  <input
                    id={`${baseId}-pub-motions`}
                    name="publicMotions"
                    type="checkbox"
                    checked={publicMotions}
                    onChange={(e) => setPublicMotions(e.target.checked)}
                  />
                  <span>{t("setup.wizard.publicMotions")}</span>
                </label>
              </div>
            </fieldset>
          </>
        ) : null}

        {step === 6 ? (
          <>
            <p className="simpletab-hint">{t("setup.wizard.onlineIntro")}</p>
            <fieldset className="simpletab-fieldset">
              <legend>{t("online.addonsLegend")}</legend>
              <div className="simpletab-wizard-addon-list">
                {(
                  [
                    {
                      key: "ballotPortal" as const,
                      labelKey: "credentials.switchBallotPortal",
                      descKey: "setup.wizard.addonBallotPortalDesc",
                    },
                    {
                      key: "livePublicSite" as const,
                      labelKey: "credentials.switchLiveSite",
                      descKey: "setup.wizard.addonLiveSiteDesc",
                    },
                    {
                      key: "githubArchive" as const,
                      labelKey: "credentials.switchGithubArchive",
                      descKey: "setup.wizard.addonGithubArchiveDesc",
                    },
                    {
                      key: "onlineRegistration" as const,
                      labelKey: "credentials.switchOnlineRegistration",
                      descKey: "setup.wizard.addonOnlineRegistrationDesc",
                    },
                  ] as const
                ).map((addon) => {
                  const checked = onlineAddons[addon.key];
                  const inputId = `${baseId}-addon-${addon.key}`;
                  const descId = `${inputId}-desc`;
                  return (
                    <div key={addon.key} className="simpletab-wizard-addon-item">
                      <label className="simpletab-checkbox-item" htmlFor={inputId}>
                        <input
                          id={inputId}
                          name={addon.key}
                          type="checkbox"
                          checked={checked}
                          aria-describedby={descId}
                          onChange={(e) =>
                            setOnlineAddons((prev) => ({
                              ...prev,
                              [addon.key]: e.target.checked,
                            }))
                          }
                        />
                        <span>{t(addon.labelKey)}</span>
                        <span className="simpletab-badge">
                          {checked
                            ? t("credentials.switchOn")
                            : t("credentials.switchOff")}
                        </span>
                      </label>
                      <span id={descId} className="simpletab-hint">
                        {t(addon.descKey)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </fieldset>
            <p className="simpletab-hint">{t("setup.wizard.onlineTurnOnLater")}</p>
          </>
        ) : null}

        {step === 7 ? (
          <>
            <p className="simpletab-hint">{t("setup.wizard.reviewIntro")}</p>
            <div className="simpletab-wizard-review-list">
              {/* 1. Basics */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepBasics")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(0)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepBasics")}
                    </span>
                  </button>
                </div>
                <dl className="simpletab-wizard-summary-dl">
                  <dt>{t("setup.wizard.nameLabel")}</dt>
                  <dd>{name.trim()}</dd>
                  <dt>{t("setup.wizard.shortNameLabel")}</dt>
                  <dd>{shortName.trim() || t("common.none")}</dd>
                  <dt>{t("setup.wizard.slugLabel")}</dt>
                  <dd>{slug.trim()}</dd>
                  <dt>{t("setup.wizard.directoryLabel")}</dt>
                  <dd>
                    {directory.trim() || t("setup.wizard.reviewFolderDefault")}
                  </dd>
                </dl>
              </div>

              {/* 2. Format and rules */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepFormat")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(1)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepFormat")}
                    </span>
                  </button>
                </div>
                <dl className="simpletab-wizard-summary-dl">
                  <dt>{t("setup.wizard.formatLegend")}</dt>
                  <dd>{formatLabelAndBlurb(format).label}</dd>
                  <dt>{t("setup.wizard.rulesPresetLabel")}</dt>
                  <dd>{selectedPreset?.label ?? getFormatPreset(format).label}</dd>
                </dl>
              </div>

              {/* 3. Scoring */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepScoring")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(2)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepScoring")}
                    </span>
                  </button>
                </div>
                <p className="simpletab-hint">
                  {replyScoresEnabled
                    ? t("setup.wizard.reviewScoringSummaryReply", {
                        min: minSpeakerScore,
                        max: maxSpeakerScore,
                        step: stepSpeakerScore,
                        replyMin: minReplyScore,
                        replyMax: maxReplyScore,
                      })
                    : t("setup.wizard.reviewScoringSummary", {
                        min: minSpeakerScore,
                        max: maxSpeakerScore,
                        step: stepSpeakerScore,
                      })}
                </p>
              </div>

              {/* 4. Rounds */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepRounds")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(3)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepRounds")}
                    </span>
                  </button>
                </div>
                <p className="simpletab-hint">
                  {t("setup.wizard.reviewRoundsSummary", {
                    count: prelimRounds.trim(),
                    draw: drawRuleLabel(drawRule),
                  })}
                </p>
              </div>

              {/* 5. Break */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepBreaks")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(4)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepBreaks")}
                    </span>
                  </button>
                </div>
                <p className="simpletab-hint">
                  {t("setup.wizard.reviewBreakOpen", {
                    size: openBreakSize.trim(),
                    reserves: openReserveSize.trim(),
                  })}
                  {extraCategories.length > 0
                    ? ` · ${extraCategories
                        .map((extra) =>
                          t("setup.wizard.reviewBreakExtra", {
                            name: extra.name.trim(),
                            size: extra.breakSize.trim(),
                          }),
                        )
                        .join(" · ")}`
                    : ""}
                </p>
                {elimPreviewLabels.length > 0 ? (
                  <p className="simpletab-hint">
                    {t("setup.wizard.elimPreviewHeading", {
                      count: elimPreviewLabels.length,
                    })}
                    :{" "}
                    {elimPreviewLabels
                      .map((item) => `${item.name} (${item.abbr})`)
                      .join(" → ")}
                  </p>
                ) : null}
              </div>

              {/* 6. Public information */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepPublic")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(5)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepPublic")}
                    </span>
                  </button>
                </div>
                <dl className="simpletab-wizard-summary-dl">
                  <dt>{t("setup.wizard.publicDraw")}</dt>
                  <dd>{publicDraw ? t("common.yes") : t("common.no")}</dd>
                  <dt>{t("setup.wizard.publicResults")}</dt>
                  <dd>{publicResults ? t("common.yes") : t("common.no")}</dd>
                  <dt>{t("setup.wizard.publicStandings")}</dt>
                  <dd>{publicStandings ? t("common.yes") : t("common.no")}</dd>
                  <dt>{t("setup.wizard.publicMotions")}</dt>
                  <dd>{publicMotions ? t("common.yes") : t("common.no")}</dd>
                </dl>
              </div>

              {/* 7. Online */}
              <div className="simpletab-wizard-review-group">
                <div className="simpletab-wizard-review-header">
                  <strong>{t("setup.wizard.stepOnline")}</strong>
                  <button
                    type="button"
                    className="theia-button secondary simpletab-compact-btn"
                    data-view-only
                    onClick={() => goToStep(6)}
                  >
                    {t("setup.wizard.editStep")}
                    <span className="simpletab-sr-only">
                      {" "}
                      {t("setup.wizard.stepOnline")}
                    </span>
                  </button>
                </div>
                <dl className="simpletab-wizard-summary-dl">
                  <dt>{t("credentials.switchBallotPortal")}</dt>
                  <dd>
                    {onlineAddons.ballotPortal
                      ? t("credentials.switchOn")
                      : t("credentials.switchOff")}
                  </dd>
                  <dt>{t("credentials.switchLiveSite")}</dt>
                  <dd>
                    {onlineAddons.livePublicSite
                      ? t("credentials.switchOn")
                      : t("credentials.switchOff")}
                  </dd>
                  <dt>{t("credentials.switchGithubArchive")}</dt>
                  <dd>
                    {onlineAddons.githubArchive
                      ? t("credentials.switchOn")
                      : t("credentials.switchOff")}
                  </dd>
                  <dt>{t("credentials.switchOnlineRegistration")}</dt>
                  <dd>
                    {onlineAddons.onlineRegistration
                      ? t("credentials.switchOn")
                      : t("credentials.switchOff")}
                  </dd>
                </dl>
              </div>
            </div>
          </>
        ) : null}

        {createError !== null ? (
          <div className="simpletab-alert simpletab-alert-error" role="alert">
            <span>{createError}</span>{" "}
            {extensionsRefused ? (
              <button
                type="button"
                className="theia-button secondary"
                data-action={restartSimpleTabAction.id}
                onClick={() => {
                  void run(restartSimpleTabAction, {});
                }}
              >
                {t("extensions.restart")}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="simpletab-actions">
          {step > 0 ? (
            <button
              type="button"
              className="theia-button secondary"
              data-view-only
              disabled={creating}
              onClick={handleBack}
            >
              {t("setup.wizard.back")}
            </button>
          ) : null}

          {step < TOTAL_STEPS - 1 ? (
            <button
              type="submit"
              className="theia-button"
              data-view-only
            >
              {t("setup.wizard.next")}
            </button>
          ) : (
            <button
              type="submit"
              className="theia-button"
              data-action={createTournamentAction.id}
              disabled={creating}
            >
              {creating ? t("setup.wizard.creating") : t("setup.wizard.create")}
            </button>
          )}

          {onCancel !== undefined ? (
            <button
              type="button"
              className="theia-button secondary"
              data-view-only
              disabled={creating}
              onClick={onCancel}
            >
              {t("setup.wizard.cancel")}
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
};
