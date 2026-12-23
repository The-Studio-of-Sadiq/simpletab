import {
  CREDENTIAL_NAMES,
  type CredentialName,
  type CredentialStatusEntry,
} from "@simpletab/host/lib/common/credentials-protocol";
import {
  DEFAULT_ONLINE_SETTINGS,
  type HostStatus,
  type OnlineSettings,
  type ProjectedState,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import {
  clearCredentialSecretAction,
  credentialDescription,
  credentialLabel,
  EMPTY_SMTP_FORM,
  requestServiceKeyAction,
  serializeSecret,
  setCredentialSecretAction,
  testCredentialSecretAction,
  type CredentialActionResult,
  type SecretFormValues,
  type SmtpFormValues,
} from "../actions/credentials-actions";
import type { ActionRunner } from "../actions/action";
import { t } from "../i18n";
import { stateHasPermission } from "../lib/permissions";

import { openOnlinePageAction } from "../actions/navigation-actions";
import type { PageNavigateHandler } from "../workflow/page-navigation";

export { normalizeGithubRepo } from "../actions/credentials-actions";

export interface CredentialsViewProps {
  state: ProjectedState | null;
  status: HostStatus;
  available: boolean;
  credentialsStatus: readonly CredentialStatusEntry[];
  /** Runs the same commands the palette offers; the page never calls the host itself. */
  run: ActionRunner;
  onNavigate?: PageNavigateHandler;
}

function formatLastTested(entry: CredentialStatusEntry | undefined): string {
  if (entry?.testedAt === undefined) {
    return t("credentials.lastTestedNever");
  }
  const timestamp = t("credentials.lastTested", { testedAt: entry.testedAt });
  if (entry.ok === true) {
    return `${timestamp} — ${t("credentials.testPassed")}`;
  }
  if (entry.ok === false) {
    const failed = entry.error
      ? t("credentials.testFailed", { error: entry.error })
      : t("credentials.testFailedGeneric");
    return `${timestamp} — ${failed}`;
  }
  return timestamp;
}

function stepStateLabel(entry: CredentialStatusEntry | undefined): string {
  if (!entry?.set) {
    return t("credentials.stepIncomplete");
  }
  if (entry.ok === true) {
    return t("credentials.stepReady");
  }
  if (entry.ok === false) {
    return t("credentials.stepFailed");
  }
  return t("credentials.statusSet");
}

export const CredentialsView: React.FC<CredentialsViewProps> = ({
  state,
  status,
  available,
  credentialsStatus,
  run,
  onNavigate,
}) => {
  const baseId = React.useId();
  const requestContactRef = React.useRef<HTMLInputElement | null>(null);
  const canManage =
    state === null || stateHasPermission(state, "credentials.manage");

  const [editingName, setEditingName] = React.useState<CredentialName | null>(
    null,
  );
  const [tokenInput, setTokenInput] = React.useState("");
  const [smtpForm, setSmtpForm] = React.useState<SmtpFormValues>(EMPTY_SMTP_FORM);
  const [busyName, setBusyName] = React.useState<CredentialName | null>(null);
  const [requestContact, setRequestContact] = React.useState("");
  const [requestNote, setRequestNote] = React.useState("");
  const [requestingKey, setRequestingKey] = React.useState(false);
  const [feedbackMessage, setFeedbackMessage] = React.useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const onlineSettings: OnlineSettings =
    status.onlineSettings ?? DEFAULT_ONLINE_SETTINGS;

  const entryMap = React.useMemo(() => {
    const map = new Map<CredentialName, CredentialStatusEntry>();
    for (const entry of credentialsStatus) {
      map.set(entry.name, entry);
    }
    return map;
  }, [credentialsStatus]);

  if (!canManage) {
    return (
      <div className="simpletab-page">
        <div className="simpletab-header">
          <h2 className="simpletab-title">{t("credentials.title")}</h2>
        </div>
        <div className="simpletab-alert simpletab-alert-error" role="alert">
          <strong>{t("credentials.restrictedTitle")}: </strong>
          {t("credentials.restrictedBody")}
        </div>
      </div>
    );
  }

  const beginEdit = (name: CredentialName): void => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setTokenInput("");
    setSmtpForm(EMPTY_SMTP_FORM);
    setEditingName(name);
  };

  const cancelEdit = (): void => {
    setEditingName(null);
    setTokenInput("");
    setSmtpForm(EMPTY_SMTP_FORM);
  };

  const reportFailure = (result: CredentialActionResult): void => {
    if (!result.ok) {
      setErrorMessage(result.errors.join(" "));
    }
  };

  const handleSaveSecret = async (name: CredentialName): Promise<void> => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    const values: SecretFormValues = {
      token: tokenInput,
      smtp: { ...smtpForm },
    };
    const serialized = serializeSecret(name, values);
    if (serialized.errorKey !== undefined) {
      setErrorMessage(t(serialized.errorKey));
      return;
    }

    setBusyName(name);
    try {
      const result = await run(setCredentialSecretAction, { name, values });
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      // Clear sensitive inputs immediately after sending to electron-main.
      setTokenInput("");
      setSmtpForm(EMPTY_SMTP_FORM);
      setEditingName(null);
      setFeedbackMessage(
        t("credentials.secretSaved", { label: credentialLabel(name) }),
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyName(null);
    }
  };

  const handleClear = async (name: CredentialName): Promise<void> => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyName(name);
    try {
      const result = await run(clearCredentialSecretAction, { name });
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      if (editingName === name) {
        cancelEdit();
      }
      setFeedbackMessage(
        t("credentials.secretCleared", { label: credentialLabel(name) }),
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyName(null);
    }
  };

  const handleTest = async (name: CredentialName): Promise<void> => {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyName(name);
    try {
      const result = await run(testCredentialSecretAction, { name });
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      const test = result.test;
      if (test !== undefined && !test.ok) {
        setErrorMessage(
          `${credentialLabel(name)}: ${
            test.error
              ? t("credentials.testFailed", { error: test.error })
              : t("credentials.testFailedGeneric")
          }`,
        );
        return;
      }
      setFeedbackMessage(
        `${credentialLabel(name)}: ${t("credentials.testPassed")}`,
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyName(null);
    }
  };

  const handleRequestKey = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    setFeedbackMessage(null);
    const contact = requestContact.trim();
    if (contact.length === 0) {
      setErrorMessage(t("credentials.requestKeyContactRequired"));
      return;
    }
    setRequestingKey(true);
    try {
      const note = requestNote.trim();
      const result = await run(requestServiceKeyAction, {
        contact,
        ...(note.length > 0 ? { note } : {}),
      });
      if (!result.ok) {
        reportFailure(result);
        return;
      }
      setRequestContact("");
      setRequestNote("");
      setFeedbackMessage(
        result.requestedAt
          ? t("credentials.requestKeySentAt", { since: result.requestedAt })
          : t("credentials.requestKeySent"),
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setRequestingKey(false);
    }
  };

  const keyEntry = entryMap.get("tournamentKey");
  const cdnEntry = entryMap.get("cdnToken");
  const smtpEntry = entryMap.get("smtp");
  const githubEntry = entryMap.get("githubToken");

  const keyStepStatus = keyEntry?.set
    ? t("credentials.stepKeyReady")
    : onlineSettings.keyRequestedAt
      ? t("credentials.stepPendingSince", {
          since: onlineSettings.keyRequestedAt,
        })
      : t("credentials.stepKeyNotSet");

  return (
    <div className="simpletab-page">
      <div className="simpletab-header">
        <h2 className="simpletab-title">{t("credentials.title")}</h2>
      </div>

      {!available ? (
        <div className="simpletab-alert simpletab-alert-warning" role="alert">
          {t("credentials.unavailable")}
        </div>
      ) : null}

      {errorMessage !== null ? (
        <div className="simpletab-alert simpletab-alert-error" role="alert">
          {errorMessage}
        </div>
      ) : null}

      {feedbackMessage !== null ? (
        <div className="simpletab-alert simpletab-alert-success" role="status">
          {feedbackMessage}
        </div>
      ) : null}

      <section className="simpletab-section">
        <h3 className="simpletab-subtitle">{t("credentials.secretsTitle")}</h3>
        <p className="simpletab-hint">{t("credentials.secretsHint")}</p>

        <div className="simpletab-table-wrap">
          <table className="simpletab-table">
            <thead>
              <tr>
                <th>{t("credentials.secretsTitle")}</th>
                <th>{t("status.addonColState")}</th>
                <th>{t("credentials.lastTestedNever").split(":")[0]}</th>
                <th>{t("common.edit")}</th>
              </tr>
            </thead>
            <tbody>
              {CREDENTIAL_NAMES.map((name) => {
                const entry = entryMap.get(name);
                const isSet = Boolean(entry?.set);
                const isBusy = busyName === name;
                const isEditing = editingName === name;
                return (
                  <React.Fragment key={name}>
                    <tr>
                      <td>
                        <div>
                          <strong>{credentialLabel(name)}</strong>
                        </div>
                        <div className="simpletab-hint">
                          {credentialDescription(name)}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`simpletab-badge ${
                            isSet ? "simpletab-badge-add" : ""
                          }`}
                        >
                          {isSet
                            ? t("credentials.statusSet")
                            : t("credentials.statusNotSet")}
                        </span>
                      </td>
                      <td>{formatLastTested(entry)}</td>
                      <td>
                        <div className="simpletab-actions">
                          <button
                            type="button"
                            className="theia-button"
                            data-view-only
                            disabled={!available || isBusy}
                            onClick={() => beginEdit(name)}
                          >
                            {isSet
                              ? t("credentials.updateAction")
                              : t("credentials.setAction")}
                          </button>
                          <button
                            type="button"
                            className="theia-button secondary"
                            data-action={clearCredentialSecretAction.id}
                            disabled={!available || !isSet || isBusy}
                            onClick={() => {
                              void handleClear(name);
                            }}
                          >
                            {t("credentials.clearAction")}
                          </button>
                          <button
                            type="button"
                            className="theia-button secondary"
                            data-action={testCredentialSecretAction.id}
                            disabled={!available || isBusy}
                            onClick={() => {
                              void handleTest(name);
                            }}
                          >
                            {isBusy
                              ? t("credentials.testing")
                              : t("credentials.testAction")}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {name === "tournamentKey" ? (
                      <tr>
                        <td colSpan={4}>
                          <form
                            className="simpletab-form"
                            aria-labelledby={`${baseId}-request-key-h`}
                            onSubmit={(e) => {
                              void handleRequestKey(e);
                            }}
                          >
                            <div className="simpletab-field">
                              <strong id={`${baseId}-request-key-h`}>
                                {t("credentials.requestKeyHeading")}
                              </strong>
                              <p className="simpletab-hint">
                                {t("credentials.requestKeyHint")}
                              </p>
                              {onlineSettings.keyRequestedAt ? (
                                <p className="simpletab-hint">
                                  {t("credentials.requestKeyTimestamp", {
                                    since: onlineSettings.keyRequestedAt,
                                  })}
                                </p>
                              ) : null}
                            </div>
                            <div className="simpletab-form-grid">
                              <div className="simpletab-field">
                                <label htmlFor={`${baseId}-request-contact`}>
                                  {t("credentials.requestKeyContactLabel")}
                                </label>
                                <input
                                  ref={requestContactRef}
                                  id={`${baseId}-request-contact`}
                                  name="contact"
                                  type="text"
                                  autoComplete="email"
                                  spellCheck={false}
                                  value={requestContact}
                                  placeholder={t(
                                    "credentials.requestKeyContactPlaceholder",
                                  )}
                                  disabled={!status.open || requestingKey}
                                  onChange={(e) => {
                                    setRequestContact(e.target.value);
                                  }}
                                />
                              </div>
                              <div className="simpletab-field">
                                <label htmlFor={`${baseId}-request-note`}>
                                  {t("credentials.requestKeyNoteLabel")}
                                </label>
                                <input
                                  id={`${baseId}-request-note`}
                                  name="note"
                                  type="text"
                                  value={requestNote}
                                  placeholder={t(
                                    "credentials.requestKeyNotePlaceholder",
                                  )}
                                  disabled={!status.open || requestingKey}
                                  onChange={(e) => {
                                    setRequestNote(e.target.value);
                                  }}
                                />
                              </div>
                            </div>
                            <div className="simpletab-actions">
                              <button
                                type="submit"
                                className="theia-button secondary"
                                data-action={requestServiceKeyAction.id}
                                disabled={!status.open || requestingKey}
                              >
                                {requestingKey
                                  ? t("credentials.requestKeySubmitting")
                                  : t("credentials.requestKeyAction")}
                              </button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    ) : null}
                    {isEditing ? (
                      <tr>
                        <td colSpan={4}>
                          <form
                            className="simpletab-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleSaveSecret(name);
                            }}
                          >
                            {name === "smtp" ? (
                              <div className="simpletab-form-grid">
                                <div className="simpletab-field">
                                  <label htmlFor={`${baseId}-smtp-host`}>
                                    {t("credentials.smtpHost")}
                                  </label>
                                  <input
                                    id={`${baseId}-smtp-host`}
                                    type="text"
                                    value={smtpForm.host}
                                    onChange={(e) =>
                                      setSmtpForm((prev) => ({
                                        ...prev,
                                        host: e.target.value,
                                      }))
                                    }
                                    autoComplete="off"
                                  />
                                </div>
                                <div className="simpletab-field">
                                  <label htmlFor={`${baseId}-smtp-port`}>
                                    {t("credentials.smtpPort")}
                                  </label>
                                  <input
                                    id={`${baseId}-smtp-port`}
                                    type="number"
                                    min={1}
                                    max={65535}
                                    value={smtpForm.port}
                                    onChange={(e) =>
                                      setSmtpForm((prev) => ({
                                        ...prev,
                                        port: e.target.value,
                                      }))
                                    }
                                  />
                                </div>
                                <div className="simpletab-field">
                                  <label htmlFor={`${baseId}-smtp-user`}>
                                    {t("credentials.smtpUser")}
                                  </label>
                                  <input
                                    id={`${baseId}-smtp-user`}
                                    type="text"
                                    value={smtpForm.user}
                                    onChange={(e) =>
                                      setSmtpForm((prev) => ({
                                        ...prev,
                                        user: e.target.value,
                                      }))
                                    }
                                    autoComplete="off"
                                  />
                                </div>
                                <div className="simpletab-field">
                                  <label htmlFor={`${baseId}-smtp-password`}>
                                    {t("credentials.smtpPassword")}
                                  </label>
                                  <input
                                    id={`${baseId}-smtp-password`}
                                    type="password"
                                    value={smtpForm.password}
                                    onChange={(e) =>
                                      setSmtpForm((prev) => ({
                                        ...prev,
                                        password: e.target.value,
                                      }))
                                    }
                                    autoComplete="new-password"
                                  />
                                </div>
                                <div className="simpletab-field">
                                  <label htmlFor={`${baseId}-smtp-from`}>
                                    {t("credentials.smtpFrom")}
                                  </label>
                                  <input
                                    id={`${baseId}-smtp-from`}
                                    type="email"
                                    value={smtpForm.from}
                                    onChange={(e) =>
                                      setSmtpForm((prev) => ({
                                        ...prev,
                                        from: e.target.value,
                                      }))
                                    }
                                    autoComplete="off"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="simpletab-field">
                                <label htmlFor={`${baseId}-${name}-secret`}>
                                  {t("credentials.secretInputLabel", {
                                    label: credentialLabel(name),
                                  })}
                                </label>
                                <input
                                  id={`${baseId}-${name}-secret`}
                                  type="password"
                                  value={tokenInput}
                                  placeholder={t(
                                    "credentials.secretInputPlaceholder",
                                  )}
                                  onChange={(e) =>
                                    setTokenInput(e.target.value)
                                  }
                                  autoComplete="new-password"
                                />
                              </div>
                            )}

                            <div className="simpletab-actions">
                              <button
                                type="submit"
                                className="theia-button"
                                data-action={setCredentialSecretAction.id}
                                disabled={isBusy}
                              >
                                {isBusy
                                  ? t("credentials.saving")
                                  : t("credentials.saveAction")}
                              </button>
                              <button
                                type="button"
                                className="theia-button secondary"
                                data-view-only
                                onClick={cancelEdit}
                              >
                                {t("credentials.cancelAction")}
                              </button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="simpletab-section">
        <h3 className="simpletab-subtitle">{t("credentials.checklistTitle")}</h3>
        <div className="simpletab-alert simpletab-alert-warning" role="note">
          {t("credentials.key48hWarning")}
        </div>

        <div className="simpletab-table-wrap">
          <table className="simpletab-table">
            <tbody>
              <tr>
                <td>
                  <strong>{t("credentials.stepRequestKey")}</strong>
                  <div className="simpletab-hint">
                    {t("credentials.stepRequestKeyNote")}
                  </div>
                </td>
                <td>{keyStepStatus}</td>
                <td>
                  <div className="simpletab-actions">
                    <button
                      type="button"
                      className="theia-button secondary"
                      data-view-only
                      disabled={!status.open}
                      onClick={() => {
                        requestContactRef.current?.scrollIntoView?.({
                          block: "center",
                        });
                        requestContactRef.current?.focus();
                      }}
                    >
                      {t("credentials.stepRequestKeyAction")}
                    </button>
                    <button
                      type="button"
                      className="theia-button secondary"
                      data-action={testCredentialSecretAction.id}
                      disabled={!available || busyName === "tournamentKey"}
                      onClick={() => {
                        void handleTest("tournamentKey");
                      }}
                    >
                      {t("credentials.stepTestButton")}
                    </button>
                  </div>
                </td>
              </tr>

              <tr>
                <td>
                  <strong>{t("credentials.stepConnectCdn")}</strong>
                </td>
                <td>{stepStateLabel(cdnEntry)}</td>
                <td>
                  <button
                    type="button"
                    className="theia-button secondary"
                    data-action={testCredentialSecretAction.id}
                    disabled={!available || busyName === "cdnToken"}
                    onClick={() => {
                      void handleTest("cdnToken");
                    }}
                  >
                    {t("credentials.stepTestButton")}
                  </button>
                </td>
              </tr>

              <tr>
                <td>
                  <strong>{t("credentials.stepConnectSmtp")}</strong>
                </td>
                <td>{stepStateLabel(smtpEntry)}</td>
                <td>
                  <button
                    type="button"
                    className="theia-button secondary"
                    data-action={testCredentialSecretAction.id}
                    disabled={!available || busyName === "smtp"}
                    onClick={() => {
                      void handleTest("smtp");
                    }}
                  >
                    {t("credentials.stepTestButton")}
                  </button>
                </td>
              </tr>

              <tr>
                <td>
                  <strong>{t("credentials.stepConnectGithub")}</strong>
                </td>
                <td>{stepStateLabel(githubEntry)}</td>
                <td>
                  <button
                    type="button"
                    className="theia-button secondary"
                    data-action={testCredentialSecretAction.id}
                    disabled={!available || busyName === "githubToken"}
                    onClick={() => {
                      void handleTest("githubToken");
                    }}
                  >
                    {t("credentials.stepTestButton")}
                  </button>
                </td>
              </tr>

              <tr>
                <td>
                  <strong>{t("credentials.stepTestPublish")}</strong>
                  <div className="simpletab-hint">
                    {t("credentials.stepTestPublishNote")}
                  </div>
                </td>
                <td>{stepStateLabel(cdnEntry)}</td>
                <td>
                  <button
                    type="button"
                    className="theia-button secondary"
                    data-action={testCredentialSecretAction.id}
                    disabled={!available || busyName === "cdnToken"}
                    onClick={() => {
                      void handleTest("cdnToken");
                    }}
                  >
                    {t("credentials.stepTestButton")}
                  </button>
                </td>
              </tr>

              {onlineSettings.ballotPortal ? (
                <tr>
                  <td>
                    <strong>{t("credentials.switchBallotPortal")}</strong>
                  </td>
                  <td>{t("credentials.switchOn")}</td>
                  <td />
                </tr>
              ) : null}
              {onlineSettings.livePublicSite ? (
                <tr>
                  <td>
                    <strong>{t("credentials.switchLiveSite")}</strong>
                  </td>
                  <td>{t("credentials.switchOn")}</td>
                  <td />
                </tr>
              ) : null}
              {onlineSettings.githubArchive ? (
                <tr>
                  <td>
                    <strong>{t("credentials.switchGithubArchive")}</strong>
                  </td>
                  <td>{t("credentials.switchOn")}</td>
                  <td />
                </tr>
              ) : null}
              {onlineSettings.onlineRegistration ? (
                <tr>
                  <td>
                    <strong>{t("credentials.switchOnlineRegistration")}</strong>
                  </td>
                  <td>{t("credentials.switchOn")}</td>
                  <td />
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <p className="simpletab-hint">
          {t("credentials.onlineFeaturesHint")}{" "}
          <button
            type="button"
            className="theia-button secondary simpletab-compact-btn"
            data-action={openOnlinePageAction.id}
            onClick={() => onNavigate?.("online")}
          >
            {t("credentials.openOnlineButton")}
          </button>
        </p>
      </section>
    </div>
  );
};
