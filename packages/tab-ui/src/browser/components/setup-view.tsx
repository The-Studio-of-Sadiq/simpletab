import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { isExtensionsLoadedError, restartSimpleTabAction } from "../actions/extensions-actions";
import { openTournamentAction, type OpenTournamentActionResult } from "../actions/setup-actions";
import { t } from "../i18n";
import type { PageNavigateHandler } from "../workflow/page-navigation";
import { CreateTournamentWizard } from "./create-tournament-wizard";

export interface SetupViewProps {
  state: ProjectedState | null;
  status: HostStatus;
  run: ActionRunner;
  onPickDirectory?: () => Promise<string | undefined>;
  onPickDbFile?: () => Promise<string | undefined>;
  onNavigate?: PageNavigateHandler;
  /** Called once the wizard creates a tournament; see CreateTournamentWizardProps.onCreated. */
  onCreated?: () => void;
  /** Opens the new tournament's folder, then a page; see CreateTournamentWizardProps.onFinished. */
  onFinishCreate?: (page: "participants" | "settings") => void;
}

export const SetupView: React.FC<SetupViewProps> = ({ state, status, run, onPickDirectory, onPickDbFile, onNavigate, onCreated, onFinishCreate }) => {
  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [extensionsRefused, setExtensionsRefused] = React.useState(false);

  const openExisting = async (): Promise<void> => {
    if (!onPickDbFile) { setError(t("setup.fileDialogUnavailable")); return; }
    const dbPath = await onPickDbFile();
    if (!dbPath) return;
    setError(null);
    try {
      const result = await run<{ dbPath: string }, OpenTournamentActionResult>(openTournamentAction, { dbPath });
      if (!result.ok) { setExtensionsRefused(result.errors.some((message) => message === t("extensions.refusedToHost"))); setError(result.errors.join("; ")); }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setExtensionsRefused(isExtensionsLoadedError(message));
      setError(isExtensionsLoadedError(message) ? t("extensions.refusedToHost") : message);
    }
  };

  const rounds = state?.rounds.filter((round) => round.cancelled !== true).length ?? 0;
  const folder = status.workspaceDir ?? state?.tournament.slug ?? "";
  return (
    <div className="simpletab-page">
      <div className="simpletab-header">
        <h1 className="simpletab-title">{t("setup.title")}</h1>
        <div className="simpletab-actions">
          <button type="button" className="theia-button secondary" data-action={openTournamentAction.id} onClick={() => { void openExisting(); }}>{t("setup.openExisting")}</button>
        </div>
      </div>
      {status.open && status.device === undefined && (status.extensionsLoaded?.length ?? 0) > 0 ? (
        <div className="simpletab-alert simpletab-alert-warning" role="alert"><span>{t("extensions.hostWarning")}</span>{" "}<button type="button" className="theia-button secondary" data-action={restartSimpleTabAction.id} onClick={() => { void run(restartSimpleTabAction, {}); }}>{t("extensions.restart")}</button></div>
      ) : null}
      {error !== null ? <div className="simpletab-alert simpletab-alert-error" role="alert"><span>{error}</span>{extensionsRefused ? <button type="button" className="theia-button secondary" data-action={restartSimpleTabAction.id} onClick={() => { void run(restartSimpleTabAction, {}); }}>{t("extensions.restart")}</button> : null}</div> : null}
      {state !== null && !wizardOpen ? (
        <section className="simpletab-section" aria-labelledby="setup-current-heading">
          <h2 id="setup-current-heading" className="simpletab-subtitle">{state.tournament.name}</h2>
          <p>{t("setup.wizard.tournamentSummary", { format: state.tournament.format.toUpperCase(), rounds, folder })}</p>
          <div className="simpletab-actions">
            <button type="button" className="theia-button" data-action="simpletab.settings.open" onClick={() => onNavigate?.("settings")}>{t("setup.wizard.openSettings")}</button>
            <button type="button" className="theia-button secondary" data-view-only onClick={() => setWizardOpen(true)}>{t("setup.wizard.createAnother")}</button>
          </div>
        </section>
      ) : null}
      {state === null && !wizardOpen ? (
        <section className="simpletab-section"><h2 className="simpletab-subtitle">{t("setup.createSectionTitle")}</h2><p className="simpletab-hint">{t("setup.wizard.intro")}</p><button type="button" className="theia-button" data-view-only onClick={() => { setError(null); setWizardOpen(true); }}>{t("setup.wizard.start")}</button></section>
      ) : null}
      {wizardOpen ? (
        <CreateTournamentWizard
          run={run}
          onPickDirectory={onPickDirectory}
          onNavigate={onNavigate}
          {...(onCreated !== undefined ? { onCreated } : {})}
          {...(onFinishCreate !== undefined
            ? {
                onFinished: (page) => {
                  setWizardOpen(false);
                  onFinishCreate(page);
                },
              }
            : {})}
          onCancel={() => setWizardOpen(false)}
        />
      ) : null}
    </div>
  );
};
