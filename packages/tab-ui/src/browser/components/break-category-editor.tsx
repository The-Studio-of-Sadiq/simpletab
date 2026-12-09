import {
  getBreakCategoryDeletionBlocker,
  upsertBreakCategory,
  validateBreakCategoryDraft,
  type BreakCategoryDraft,
} from "@simpletab/core/features/tournament/application/breaks";
import {
  isGeneratedBreakStale,
  type BreakCategoryResult,
} from "@simpletab/core/lib/breakqual/calculator";
import { teamsInDebateFor } from "@simpletab/core/lib/debateSides";
import type {
  BreakCategory,
  BreakQualificationRule,
} from "@simpletab/core/types";
import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { saveBreakCategoriesAction } from "../actions/break-actions";
import { t } from "../i18n";
import { InlineOpError, type InlineOpErrorData } from "./inline-op-error";

export interface BreakCategoryEditorProps {
  state: ProjectedState;
  canEdit: boolean;
  run: ActionRunner;
  breakResults?: readonly BreakCategoryResult[];
}

interface EditorErrorEntry {
  error: InlineOpErrorData;
  retry?: () => void;
}

export function qualificationRuleLabel(rule: BreakQualificationRule): string {
  switch (rule) {
    case "standard":
      return t("break.ruleStandard");
    case "aida_1996":
      return t("break.ruleAida1996");
    case "aida_2016_australs":
      return t("break.ruleAida2016Australs");
    case "aida_2016_easters":
      return t("break.ruleAida2016Easters");
    case "aida_2019_australs_open":
      return t("break.ruleAida2019AustralsOpen");
  }
}

function defaultDraft(teamsInDebate: number): BreakCategoryDraft {
  return {
    name: "",
    breakSize: teamsInDebate === 4 ? 8 : 4,
    reserveSize: 0,
    priority: 1,
    isGeneral: false,
    maxPerInstitution: 0,
    qualificationRule: "standard",
    limit: 0,
  };
}

function createCategoryId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `bc-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  }
  return `bc-${Date.now()}`;
}

export const BreakCategoryEditor: React.FC<BreakCategoryEditorProps> = ({
  state,
  canEdit,
  run,
  breakResults,
}) => {
  const baseId = React.useId();
  const [editingCategoryId, setEditingCategoryId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<BreakCategoryDraft>(() =>
    defaultDraft(teamsInDebateFor(state.tournament)),
  );
  const [categoriesError, setCategoriesError] = React.useState<EditorErrorEntry | null>(null);
  const [categoriesSuccess, setCategoriesSuccess] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (editingCategoryId === null) {
      setDraft(defaultDraft(teamsInDebateFor(state.tournament)));
    }
  }, [state.tournament.id, state.tournament.format, editingCategoryId]);

  const teamsInDebate = teamsInDebateFor(state.tournament);
  const isBp = state.tournament.format === "bp";

  const availableRules: readonly BreakQualificationRule[] = isBp
    ? ["standard", "aida_1996"]
    : [
        "standard",
        "aida_1996",
        "aida_2016_australs",
        "aida_2016_easters",
        "aida_2019_australs_open",
      ];

  const submitCategoriesSave = async (categories: BreakCategory[]): Promise<boolean> => {
    setCategoriesError(null);
    setCategoriesSuccess(null);
    const res = await run(saveBreakCategoriesAction, { categories });
    if (!res.ok) {
      setCategoriesError({
        error: { code: res.code, errors: res.errors, current: res.current },
        retry: () => {
          void submitCategoriesSave(categories);
        },
      });
      return false;
    }
    setCategoriesSuccess(t("break.categoriesSaved"));
    return true;
  };

  const handleSaveCategoryDraft = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setCategoriesError(null);
    setCategoriesSuccess(null);

    const validationError = validateBreakCategoryDraft(
      draft,
      state.breakCategories,
      teamsInDebate,
      editingCategoryId ?? undefined,
    );
    if (validationError.length > 0) {
      setCategoriesError({ error: { code: "INVALID", errors: [validationError] } });
      return;
    }

    const nextCategories = upsertBreakCategory(
      state.breakCategories,
      draft,
      state.tournament.id,
      editingCategoryId ?? undefined,
      createCategoryId,
    );
    const ok = await submitCategoriesSave(nextCategories);
    if (ok) {
      setEditingCategoryId(null);
      setDraft(defaultDraft(teamsInDebate));
    }
  };

  const handleStartEditCategory = (cat: BreakCategory): void => {
    setEditingCategoryId(cat.id);
    setDraft({
      name: cat.name,
      breakSize: cat.breakSize,
      reserveSize: cat.reserveSize,
      priority: cat.priority,
      isGeneral: cat.isGeneral,
      maxPerInstitution: cat.maxPerInstitution ?? 0,
      qualificationRule: cat.qualificationRule ?? "standard",
      limit: cat.limit ?? 0,
    });
    setCategoriesError(null);
    setCategoriesSuccess(null);
  };

  const handleDeleteCategory = async (cat: BreakCategory): Promise<void> => {
    const nextCategories = state.breakCategories.filter((item) => item.id !== cat.id);
    const ok = await submitCategoriesSave(nextCategories);
    if (ok && editingCategoryId === cat.id) {
      setEditingCategoryId(null);
      setDraft(defaultDraft(teamsInDebate));
    }
  };

  return (
    <>
      {state.breakCategories.length === 0 ? (
        <p className="simpletab-hint" role="status">
          {t("break.noCategories")}
        </p>
      ) : (
        <div className="simpletab-table-wrap">
          <table className="simpletab-table">
            <caption>{t("break.categoriesTableCaption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("break.colName")}</th>
                <th scope="col">{t("break.colBreakSize")}</th>
                <th scope="col">{t("break.colReserveSize")}</th>
                <th scope="col">{t("break.colPriority")}</th>
                <th scope="col">{t("break.colScope")}</th>
                <th scope="col">{t("break.colRule")}</th>
                <th scope="col">{t("break.colCap")}</th>
                <th scope="col">{t("break.colLimit")}</th>
                <th scope="col">{t("break.colStatus")}</th>
                {canEdit ? <th scope="col">{t("break.colActions")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {state.breakCategories.map((cat) => {
                const res = breakResults?.find((item) => item.category.id === cat.id);
                const stale = res !== undefined && isGeneratedBreakStale(res);
                const statusLabel = cat.generatedBreak
                  ? stale
                    ? t("break.statusStale")
                    : t("break.statusGenerated")
                  : t("break.statusPreview");
                const blocker = getBreakCategoryDeletionBlocker(
                  cat,
                  state.teams,
                  state.rounds,
                );

                return (
                  <tr key={cat.id}>
                    <td>{cat.name}</td>
                    <td>{cat.breakSize}</td>
                    <td>{cat.reserveSize}</td>
                    <td>{cat.priority}</td>
                    <td>
                      {cat.isGeneral ? t("break.scopeGeneral") : t("break.scopeCategory")}
                    </td>
                    <td>
                      {qualificationRuleLabel(cat.qualificationRule ?? "standard")}
                    </td>
                    <td>
                      {cat.maxPerInstitution ? String(cat.maxPerInstitution) : t("break.noLimit")}
                    </td>
                    <td>{cat.limit ? String(cat.limit) : t("break.noLimit")}</td>
                    <td>
                      <span
                        className={`simpletab-badge ${
                          cat.generatedBreak
                            ? stale
                              ? "simpletab-badge-conflict"
                              : "simpletab-badge-add"
                            : ""
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </td>
                    {canEdit ? (
                      <td>
                        <div className="simpletab-actions">
                          <button
                            type="button"
                            className="theia-button secondary simpletab-compact-btn"
                            data-view-only
                            onClick={() => handleStartEditCategory(cat)}
                          >
                            {t("common.edit")}
                          </button>
                          <button
                            type="button"
                            className="theia-button secondary simpletab-compact-btn"
                            data-action={saveBreakCategoriesAction.id}
                            disabled={blocker.length > 0}
                            title={blocker || undefined}
                            onClick={() => {
                              void handleDeleteCategory(cat);
                            }}
                          >
                            {t("common.delete")}
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit ? (
        <form
          className="simpletab-form"
          onSubmit={(e) => {
            void handleSaveCategoryDraft(e);
          }}
        >
          <h3 className="simpletab-subtitle">
            {editingCategoryId !== null
              ? t("break.editCategoryTitle", { name: draft.name })
              : t("break.addCategoryTitle")}
          </h3>
          <div className="simpletab-form-grid">
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-name`}>{t("break.fieldName")}</label>
              <input
                id={`${baseId}-cat-name`}
                type="text"
                value={draft.name}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, name: e.target.value }))
                }
              />
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-size`}>{t("break.fieldBreakSize")}</label>
              <input
                id={`${baseId}-cat-size`}
                type="number"
                min={2}
                step={1}
                value={draft.breakSize}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    breakSize: Number(e.target.value),
                  }))
                }
              />
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-res`}>{t("break.fieldReserveSize")}</label>
              <input
                id={`${baseId}-cat-res`}
                type="number"
                min={0}
                step={1}
                value={draft.reserveSize}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    reserveSize: Number(e.target.value),
                  }))
                }
              />
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-prio`}>{t("break.fieldPriority")}</label>
              <input
                id={`${baseId}-cat-prio`}
                type="number"
                step={1}
                value={draft.priority}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    priority: Number(e.target.value),
                  }))
                }
              />
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-rule`}>{t("break.fieldRule")}</label>
              <select
                id={`${baseId}-cat-rule`}
                value={draft.qualificationRule}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    qualificationRule: e.target.value as BreakQualificationRule,
                  }))
                }
              >
                {availableRules.map((rule) => (
                  <option key={rule} value={rule}>
                    {qualificationRuleLabel(rule)}
                  </option>
                ))}
              </select>
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-cap`}>
                {t("break.fieldMaxPerInstitution")}
              </label>
              <input
                id={`${baseId}-cat-cap`}
                type="number"
                min={0}
                step={1}
                value={draft.maxPerInstitution}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    maxPerInstitution: Number(e.target.value),
                  }))
                }
              />
            </div>
            <div className="simpletab-field">
              <label htmlFor={`${baseId}-cat-limit`}>{t("break.fieldPublicLimit")}</label>
              <input
                id={`${baseId}-cat-limit`}
                type="number"
                min={0}
                step={1}
                value={draft.limit ?? 0}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    limit: Number(e.target.value),
                  }))
                }
              />
            </div>
          </div>

          <div className="simpletab-checkbox-row">
            <label className="simpletab-checkbox-item" htmlFor={`${baseId}-cat-general`}>
              <input
                id={`${baseId}-cat-general`}
                type="checkbox"
                checked={draft.isGeneral}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, isGeneral: e.target.checked }))
                }
              />
              <span>{t("break.fieldGeneral")}</span>
            </label>
          </div>

          <div className="simpletab-actions">
            <button
              type="submit"
              className="theia-button"
              data-action={saveBreakCategoriesAction.id}
            >
              {editingCategoryId !== null
                ? t("break.updateCategoryButton")
                : t("break.addCategoryButton")}
            </button>
            {editingCategoryId !== null ? (
              <button
                type="button"
                className="theia-button secondary"
                data-view-only
                onClick={() => {
                  setEditingCategoryId(null);
                  setDraft(defaultDraft(teamsInDebate));
                }}
              >
                {t("break.cancelEditButton")}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {categoriesSuccess !== null ? (
        <div className="simpletab-alert simpletab-alert-success" role="status">
          {categoriesSuccess}
        </div>
      ) : null}
      {categoriesError !== null ? (
        <InlineOpError
          error={categoriesError.error}
          onRetry={categoriesError.retry}
          onDismiss={() => setCategoriesError(null)}
        />
      ) : null}
    </>
  );
};
