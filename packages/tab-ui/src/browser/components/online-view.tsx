import {
  DEFAULT_ONLINE_SETTINGS,
  type ArchiveStatus,
  type BallotCollectionMode,
  type HostStatus,
  type OnlineSettings,
  type ProjectedState,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import {
  closeOnlineBallotsAction,
  updateOnlineSettingsAction,
  type CredentialActionResult,
} from "../actions/credentials-actions";
import { openSetupPageAction } from "../actions/navigation-actions";
import { t } from "../i18n";
import { stateHasPermission } from "../lib/permissions";
import type { PageNavigateHandler } from "../workflow/page-navigation";
import { ArchivePanel } from "./archive-panel";
import { EmptyState } from "./empty-state";

export interface OnlineViewProps {
  state: ProjectedState | null;
  status: HostStatus;
  run: ActionRunner;
  loadArchiveStatus?: () => Promise<ArchiveStatus>;
  /** Asks the user to confirm permanently closing online ballots; tests pass a stub. */
  confirmCloseOnline?: () => boolean;
  onNavigate?: PageNavigateHandler;
}

const DEFAULT_LOAD_ARCHIVE_STATUS = async (): Promise<ArchiveStatus> => ({
  state: "idle",
});

export const OnlineView: React.FC<OnlineViewProps> = ({
  state,
  status,
  run,
  loadArchiveStatus = DEFAULT_LOAD_ARCHIVE_STATUS,
  confirmCloseOnline = () => window.confirm(t("online.closeConfirm")),
  onNavigate,
}) => {
  const baseId = React.useId();
  const canManageOnline =
    state === null || stateHasPermission(state, "credentials.manage");
  const canManageReleases = stateHasPermission(state, "releases.manage");
  const onlineSettings: OnlineSettings =
    status.onlineSettings ?? DEFAULT_ONLINE_SETTINGS;
  const isClosedOnline = onlineSettings.closedAt !== undefined;

  const [onlineBusy, setOnlineBusy] = React.useState(false);
  const [closingOnline, setClosingOnline] = React.useState(false);
  const [feedbackMessage, setFeedbackMessage] = React.useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const [cdnHostInput, setCdnHostInput] = React.useState<string>(
    onlineSettings.cdnHost ?? "",
  );
  React.useEffect(() => {
    setCdnHostInput(onlineSettings.cdnHost ?? "");
  }, [onlineSettings.cdnHost]);

  const [ballotsOriginInput, setBallotsOriginInput] = React.useState<string>(
    onlineSettings.ballotsOrigin ?? "",
  );
  React.useEffect(() => {
    setBallotsOriginInput(onlineSettings.ballotsOrigin ?? "");
  }, [onlineSettings.ballotsOrigin]);

  const [accountIdInput, setAccountIdInput] = React.useState<string>(
    onlineSettings.cloudflareAccountId ?? "",
  );
  const [pagesProjectInput, setPagesProjectInput] = React.useState<string>(
    onlineSettings.pagesProject ?? "",
  );
  React.useEffect(() => {
    setAccountIdInput(onlineSettings.cloudflareAccountId ?? "");
    setPagesProjectInput(onlineSettings.pagesProject ?? "");
  }, [onlineSettings.cloudflareAccountId, onlineSettings.pagesProject]);

  const [githubRepoInput, setGithubRepoInput] = React.useState<string>(
    onlineSettings.githubRepo ?? "",
  );
  React.useEffect(() => {
    setGithubRepoInput(onlineSettings.githubRepo ?? "");
  }, [onlineSettings.githubRepo]);

  if (!canManageOnline) {
    return (
      <div className="simpletab-page">
        <div className="simpletab-header">
          <h1 className="simpletab-title">{t("online.title")}</h1>
        </div>
        <div className="simpletab-alert simpletab-alert-error" role="alert">
          <strong>{t("credentials.restrictedTitle")}: </strong>
          {t("credentials.restrictedBody")}
        </div>
      </div>
    );
  }

  const reportFailure = (result: CredentialActionResult): void => {
    if (!result.ok) {
      setErrorMessage(result.errors.join(" "));
    }
  };

  const handleOnlinePatch = async (
    patch: Partial<OnlineSettings>,
  ): Promise<void> => {
    if (!status.open) {
      return;
    }
    setErrorMessage(null);
    setFeedbackMessage(null);
    setOnlineBusy(true);
    try {
      const result = await run(updateOnlineSettingsAction, { patch });
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      setFeedbackMessage(t("credentials.onlineSaved"));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleSaveCdnHost = async (
    event: React.FormEvent,
  ): Promise<void> => {
    event.preventDefault();
    await handleOnlinePatch({ cdnHost: cdnHostInput.trim().toLowerCase() });
  };

  const handleSaveBallotsOrigin = async (
    event: React.FormEvent,
  ): Promise<void> => {
    event.preventDefault();
    await handleOnlinePatch({ ballotsOrigin: ballotsOriginInput.trim() });
  };

  const handleSavePages = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    await handleOnlinePatch({
      cloudflareAccountId: accountIdInput.trim().toLowerCase(),
      pagesProject: pagesProjectInput.trim().toLowerCase(),
    });
  };

  const handleSaveGithubRepo = async (
    event: React.FormEvent,
  ): Promise<void> => {
    event.preventDefault();
    await handleOnlinePatch({ githubRepo: githubRepoInput.trim() });
  };

  const handleCloseOnlineBallots = async (): Promise<void> => {
    if (!status.open || isClosedOnline) {
      return;
    }
    if (!confirmCloseOnline()) {
      return;
    }
    setErrorMessage(null);
    setFeedbackMessage(null);
    setOnlineBusy(true);
    setClosingOnline(true);
    try {
      const result = await run(closeOnlineBallotsAction, {});
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      setFeedbackMessage(
        t("online.closedAt", { closedAt: result.closedAt ?? "" }),
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setClosingOnline(false);
      setOnlineBusy(false);
    }
  };

  return (
    <div className="simpletab-page">
      <div className="simpletab-header">
        <h1 className="simpletab-title">{t("online.title")}</h1>
      </div>

      {feedbackMessage !== null ? (
        <div className="simpletab-alert simpletab-alert-success" role="status">
          {feedbackMessage}
        </div>
      ) : null}

      {errorMessage !== null ? (
        <div className="simpletab-alert simpletab-alert-error" role="alert">
          {errorMessage}
        </div>
      ) : null}

      <section
        className="simpletab-section"
        aria-labelledby={`${baseId}-online-h`}
      >
        <h2 id={`${baseId}-online-h`} className="simpletab-subtitle">
          {t("credentials.onlineSectionTitle")}
        </h2>
        <p className="simpletab-hint">{t("credentials.onlineSectionHint")}</p>
        {!status.open ? (
          <EmptyState
            message={t("credentials.noTournamentOnline")}
            actionLabel={
              onNavigate ? t("common.createOrOpenTournament") : undefined
            }
            onAction={onNavigate ? () => onNavigate("setup") : undefined}
            actionId={openSetupPageAction.id}
          />
        ) : null}

        <div className="simpletab-form">
          <fieldset
            className="simpletab-fieldset"
            disabled={!status.open || onlineBusy}
          >
            <legend>{t("online.addonsLegend")}</legend>

            <label
              className="simpletab-checkbox-item"
              htmlFor={`${baseId}-ballot-portal`}
            >
              <input
                id={`${baseId}-ballot-portal`}
                type="checkbox"
                checked={onlineSettings.ballotPortal}
                disabled={isClosedOnline}
                onChange={(e) => {
                  void handleOnlinePatch({ ballotPortal: e.target.checked });
                }}
              />
              <span>{t("credentials.switchBallotPortal")}</span>
              <span className="simpletab-badge">
                {onlineSettings.ballotPortal
                  ? t("credentials.switchOn")
                  : t("credentials.switchOff")}
              </span>
            </label>

            <label
              className="simpletab-checkbox-item"
              htmlFor={`${baseId}-live-site`}
            >
              <input
                id={`${baseId}-live-site`}
                type="checkbox"
                checked={onlineSettings.livePublicSite}
                onChange={(e) => {
                  void handleOnlinePatch({ livePublicSite: e.target.checked });
                }}
              />
              <span>{t("credentials.switchLiveSite")}</span>
              <span className="simpletab-badge">
                {onlineSettings.livePublicSite
                  ? t("credentials.switchOn")
                  : t("credentials.switchOff")}
              </span>
            </label>

            <label
              className="simpletab-checkbox-item"
              htmlFor={`${baseId}-github-archive`}
            >
              <input
                id={`${baseId}-github-archive`}
                type="checkbox"
                checked={onlineSettings.githubArchive}
                onChange={(e) => {
                  void handleOnlinePatch({ githubArchive: e.target.checked });
                }}
              />
              <span>{t("credentials.switchGithubArchive")}</span>
              <span className="simpletab-badge">
                {onlineSettings.githubArchive
                  ? t("credentials.switchOn")
                  : t("credentials.switchOff")}
              </span>
            </label>

            <label
              className="simpletab-checkbox-item"
              htmlFor={`${baseId}-online-reg`}
            >
              <input
                id={`${baseId}-online-reg`}
                type="checkbox"
                checked={onlineSettings.onlineRegistration}
                onChange={(e) => {
                  void handleOnlinePatch({
                    onlineRegistration: e.target.checked,
                  });
                }}
              />
              <span>{t("credentials.switchOnlineRegistration")}</span>
              <span className="simpletab-badge">
                {onlineSettings.onlineRegistration
                  ? t("credentials.switchOn")
                  : t("credentials.switchOff")}
              </span>
            </label>
          </fieldset>

          <fieldset
            className="simpletab-fieldset"
            disabled={!status.open || onlineBusy}
          >
            <legend>{t("online.ballotsLegend")}</legend>

            <div className="simpletab-field">
              <label htmlFor={`${baseId}-ballot-collection`}>
                {t("online.ballotCollectionModeLabel")}
              </label>
              <select
                id={`${baseId}-ballot-collection`}
                value={onlineSettings.ballotCollection}
                onChange={(e) => {
                  void handleOnlinePatch({
                    ballotCollection: e.target.value as BallotCollectionMode,
                  });
                }}
              >
                <option value="online">
                  {t("credentials.collectionOnline")}
                </option>
                <option value="online_qr">
                  {t("credentials.collectionOnlineQr")}
                </option>
                <option value="qr_only">
                  {t("credentials.collectionQrOnly")}
                </option>
              </select>
            </div>

            <label
              className="simpletab-checkbox-item"
              htmlFor={`${baseId}-trust-signed`}
            >
              <input
                id={`${baseId}-trust-signed`}
                type="checkbox"
                checked={onlineSettings.trustSignedBallots}
                onChange={(e) => {
                  void handleOnlinePatch({
                    trustSignedBallots: e.target.checked,
                  });
                }}
              />
              <span>{t("credentials.switchTrustSignedBallots")}</span>
              <span className="simpletab-badge">
                {onlineSettings.trustSignedBallots
                  ? t("credentials.switchOn")
                  : t("credentials.switchOff")}
              </span>
            </label>
          </fieldset>

          <form
            className="simpletab-field"
            onSubmit={(e) => {
              void handleSaveCdnHost(e);
            }}
          >
            <label htmlFor={`${baseId}-cdn-host`}>
              {t("credentials.cdnHostLabel")}
            </label>
            <div className="simpletab-actions">
              <input
                id={`${baseId}-cdn-host`}
                name="cdnHost"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={cdnHostInput}
                placeholder={t("credentials.cdnHostPlaceholder")}
                disabled={!status.open || onlineBusy}
                onChange={(e) => {
                  setCdnHostInput(e.target.value);
                }}
              />
              <button
                type="submit"
                className="theia-button secondary"
                data-action={updateOnlineSettingsAction.id}
                disabled={!status.open || onlineBusy}
              >
                {t("credentials.cdnHostSave")}
              </button>
            </div>
            <p className="simpletab-hint">{t("credentials.cdnHostHint")}</p>
          </form>

          <form
            className="simpletab-field"
            onSubmit={(e) => {
              void handleSaveBallotsOrigin(e);
            }}
          >
            <label htmlFor={`${baseId}-ballots-origin`}>
              {t("credentials.ballotsOriginLabel")}
            </label>
            <div className="simpletab-actions">
              <input
                id={`${baseId}-ballots-origin`}
                name="ballotsOrigin"
                type="text"
                autoComplete="off"
                spellCheck={false}
                aria-describedby={`${baseId}-ballots-origin-hint ${baseId}-ballots-origin-key-warn`}
                value={ballotsOriginInput}
                placeholder={t("credentials.ballotsOriginPlaceholder")}
                disabled={!status.open || onlineBusy}
                onChange={(e) => {
                  setBallotsOriginInput(e.target.value);
                }}
              />
              <button
                type="submit"
                className="theia-button secondary"
                data-action={updateOnlineSettingsAction.id}
                disabled={!status.open || onlineBusy}
              >
                {t("credentials.ballotsOriginSave")}
              </button>
            </div>
            <p id={`${baseId}-ballots-origin-hint`} className="simpletab-hint">
              {t("credentials.ballotsOriginHint")}
            </p>
            <p id={`${baseId}-ballots-origin-key-warn`} className="simpletab-hint">
              {t("credentials.ballotsOriginKeyWarning")}
            </p>
          </form>

          <form
            className="simpletab-field"
            onSubmit={(e) => {
              void handleSavePages(e);
            }}
          >
            <label htmlFor={`${baseId}-pages-account`}>
              {t("credentials.pagesAccountLabel")}
            </label>
            <input
              id={`${baseId}-pages-account`}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={accountIdInput}
              placeholder="0123456789abcdef0123456789abcdef"
              disabled={!status.open || onlineBusy}
              onChange={(e) => {
                setAccountIdInput(e.target.value);
              }}
            />
            <label htmlFor={`${baseId}-pages-project`}>
              {t("credentials.pagesProjectLabel")}
            </label>
            <div className="simpletab-actions">
              <input
                id={`${baseId}-pages-project`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={pagesProjectInput}
                placeholder="wudc2027"
                disabled={!status.open || onlineBusy}
                onChange={(e) => {
                  setPagesProjectInput(e.target.value);
                }}
              />
              <button
                type="submit"
                className="theia-button secondary"
                data-action={updateOnlineSettingsAction.id}
                disabled={!status.open || onlineBusy}
              >
                {t("credentials.pagesSave")}
              </button>
            </div>
            <p className="simpletab-hint">{t("credentials.pagesHint")}</p>
          </form>

          <form
            className="simpletab-field"
            onSubmit={(e) => {
              void handleSaveGithubRepo(e);
            }}
          >
            <label htmlFor={`${baseId}-github-repo`}>
              {t("credentials.githubRepoLabel")}
            </label>
            <div className="simpletab-actions">
              <input
                id={`${baseId}-github-repo`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={githubRepoInput}
                placeholder="debate-society/wudc2027-archive"
                disabled={!status.open || onlineBusy}
                onChange={(e) => {
                  setGithubRepoInput(e.target.value);
                }}
              />
              <button
                type="submit"
                className="theia-button secondary"
                data-action={updateOnlineSettingsAction.id}
                disabled={!status.open || onlineBusy}
              >
                {t("credentials.githubRepoSave")}
              </button>
            </div>
            <p className="simpletab-hint">{t("credentials.githubRepoHint")}</p>
          </form>
        </div>
      </section>

      <section
        className="simpletab-section"
        aria-labelledby={`${baseId}-close-online-h`}
      >
        <h2 id={`${baseId}-close-online-h`} className="simpletab-subtitle">
          {t("online.closeSectionTitle")}
        </h2>
        <p className="simpletab-hint">{t("online.closeSectionHint")}</p>
        {onlineSettings.closedAt !== undefined ? (
          <p className="simpletab-alert" role="status">
            {t("online.closedAt", { closedAt: onlineSettings.closedAt })}
          </p>
        ) : null}
        <div className="simpletab-actions">
          <button
            type="button"
            className="theia-button secondary"
            data-action={closeOnlineBallotsAction.id}
            disabled={!status.open || onlineBusy || isClosedOnline}
            onClick={() => {
              void handleCloseOnlineBallots();
            }}
          >
            {closingOnline
              ? t("online.closingButton")
              : t("online.closeButton")}
          </button>
        </div>
      </section>

      <ArchivePanel
        open={status.open}
        canManage={canManageReleases}
        onlineSettings={onlineSettings}
        loadStatus={loadArchiveStatus}
        run={run}
      />
    </div>
  );
};
