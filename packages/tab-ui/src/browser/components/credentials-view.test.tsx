import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import {
  CREDENTIAL_NAMES,
  type CredentialName,
  type CredentialStatusEntry,
  type CredentialTestResult,
} from "@simpletab/host/lib/common/credentials-protocol";
import {
  DEFAULT_ONLINE_SETTINGS,
  type HostStatus,
  type OnlineSettings,
  type ProjectedState,
} from "@simpletab/host/lib/common/host-protocol";
import * as React from "react";
import {
  clearCredentialSecretAction,
  requestServiceKeyAction,
  setCredentialSecretAction,
  testCredentialSecretAction,
  type ClearSecretArgs,
  type RequestServiceKeyArgs,
  type SecretFormValues,
  type SetSecretArgs,
  type TestSecretArgs,
} from "../actions/credentials-actions";
import type { ActionRunner } from "../actions/action";
import { t } from "../i18n";
import { CredentialsView } from "./credentials-view";

function makeState(role: (typeof BUILT_IN_ROLES)[keyof typeof BUILT_IN_ROLES]): ProjectedState {
  return {
    seq: 5,
    roleId: role.id,
    permissions: role.permissions,
    versions: { "tournament:t-1": 1 },
    tournament: {
      id: "t-1",
      name: "Creds Test",
      shortName: "CT",
      slug: "creds-test",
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
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    },
    rounds: [],
    teams: [],
    adjudicators: [],
    institutions: [],
    venues: [],
    debates: [],
    motions: [],
    ballots: [],
    feedback: [],
    breakCategories: [],
  };
}

function makeStatus(onlineSettings: OnlineSettings = { ...DEFAULT_ONLINE_SETTINGS }): HostStatus {
  return {
    open: true,
    slug: "creds-test",
    headSeq: 5,
    integrityOk: true,
    canSync: true,
    locks: [],
    onlineSettings,
  };
}

function initialCredentials(): CredentialStatusEntry[] {
  return CREDENTIAL_NAMES.map((name) => ({ name, set: false }));
}

interface RunnerHandlers {
  set?: (name: CredentialName, values: SecretFormValues) => void;
  clear?: (name: CredentialName) => void;
  test?: (name: CredentialName) => CredentialTestResult;
  requestKey?: (args: RequestServiceKeyArgs) => { ok: true; requestedAt: string } | { ok: false; error: string };
}

function testRunner(handlers: RunnerHandlers): ActionRunner {
  return (async (action: { id: string }, args: unknown) => {
    switch (action.id) {
      case setCredentialSecretAction.id: {
        const { name, values } = args as SetSecretArgs;
        handlers.set?.(name, values);
        return { ok: true, status: [] };
      }
      case clearCredentialSecretAction.id: {
        const { name } = args as ClearSecretArgs;
        handlers.clear?.(name);
        return { ok: true, status: [] };
      }
      case testCredentialSecretAction.id: {
        const { name } = args as TestSecretArgs;
        const test = handlers.test?.(name) ?? { ok: true };
        return test.ok
          ? { ok: true, status: [], test }
          : {
              ok: false,
              status: [],
              test,
              errors: [test.error ?? t("credentials.testFailedGeneric")],
            };
      }
      case requestServiceKeyAction.id: {
        const reqArgs = args as RequestServiceKeyArgs;
        const res = handlers.requestKey?.(reqArgs) ?? {
          ok: true,
          requestedAt: "2026-11-24T09:00:00.000Z",
        };
        return res.ok
          ? { ok: true, status: [], requestedAt: res.requestedAt }
          : { ok: false, errors: [res.error] };
      }
      default:
        throw new Error(`Unexpected action ${action.id}`);
    }
  }) as ActionRunner;
}

function okRunner(): ActionRunner {
  return testRunner({});
}

describe("CredentialsView", () => {
  it("hides credentials, online switches, and checklist for non-host-owner roles", () => {
    for (const role of [
      BUILT_IN_ROLES.tab_director,
      BUILT_IN_ROLES.tab_assistant,
      BUILT_IN_ROLES.display,
    ]) {
      const { unmount } = render(
        <CredentialsView
          state={makeState(role)}
          status={makeStatus()}
          available={true}
          credentialsStatus={initialCredentials()}
          run={okRunner()}
        />,
      );

      expect(screen.getByRole("alert").textContent).toContain("Host owner only");
      expect(screen.queryByText("Tournament key")).toBeNull();
      expect(screen.queryByText("Setup checklist")).toBeNull();
      expect(screen.queryByLabelText("Private ballot portal")).toBeNull();
      unmount();
    }
  });

  it("sends secret once without rendering it, shows set/not-set and Test results, and links to Online without rendering switches", async () => {
    let creds = initialCredentials();
    const secret = "my-ultra-secret-cdn-token-value-42";
    const onNavigate = vi.fn();

    const Harness: React.FC = () => {
      const [credState, setCredState] = React.useState(creds);
      const statusState = React.useMemo(() => makeStatus(), []);

      return (
        <CredentialsView
          state={makeState(BUILT_IN_ROLES.host_owner)}
          status={statusState}
          available={true}
          credentialsStatus={credState}
          onNavigate={onNavigate}
          run={testRunner({
            set: (name) => {
              creds = credState.map((entry) =>
                entry.name === name ? { name, set: true } : entry,
              );
              setCredState(creds);
            },
            clear: (name) => {
              creds = credState.map((entry) =>
                entry.name === name ? { name, set: false } : entry,
              );
              setCredState(creds);
            },
            test: (name) => {
              const ok = name === "cdnToken";
              const error = ok ? undefined : "Credential is not set.";
              creds = credState.map((entry) =>
                entry.name === name
                  ? {
                      ...entry,
                      testedAt: "2026-11-24T05:00:00.000Z",
                      ok,
                      ...(error ? { error } : {}),
                    }
                  : entry,
              );
              setCredState(creds);
              return ok ? { ok: true } : { ok: false, error };
            },
          })}
        />
      );
    };

    const { container } = render(<Harness />);

    // Initially all 5 credentials report "Not set"; online switches moved to Online page
    expect(screen.getAllByText("Not set")).toHaveLength(5);
    expect(screen.queryByLabelText(/Private ballot portal/i)).toBeNull();
    expect(screen.queryByLabelText(/Live public site/i)).toBeNull();
    expect(screen.queryByLabelText(/GitHub archive/i)).toBeNull();
    expect(screen.queryByLabelText(/Online registration/i)).toBeNull();
    expect(screen.queryByLabelText("Ballot collection")).toBeNull();
    expect(screen.queryByLabelText("Public site host name")).toBeNull();

    // Checklist shows 48h warning, truthful step notes, and Online features link
    expect(screen.getByText(/at least 48 hours before your event/i)).toBeTruthy();
    expect(
      screen.getByText(/Use the key request form under Tournament key above/i),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Test checks locally that the stored CDN token decrypts and has a valid format/i,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/use the Releases page/i)).toBeTruthy();
    expect(screen.getByText(/Online features are switched on in Online/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Online" }));
    expect(onNavigate).toHaveBeenCalledWith("online");

    // Set CDN token via masked input; secret must never appear in DOM text
    const setButtons = screen.getAllByRole("button", { name: "Set" });
    fireEvent.click(setButtons[1]!);

    const secretInput = screen.getByLabelText(
      /New secret value for CDN API token/i,
    ) as HTMLInputElement;
    expect(secretInput.type).toBe("password");
    fireEvent.change(secretInput, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save secret" }));

    await waitFor(() => {
      expect(screen.getAllByText("Set").length).toBeGreaterThanOrEqual(1);
    });
    expect(container.textContent).not.toContain(secret);

    // Run Test on CDN token
    const testButtons = screen.getAllByRole("button", { name: "Test" });
    fireEvent.click(testButtons[1]!);
    await waitFor(() => {
      expect(screen.getByText(/Last tested: 2026-11-24T05:00:00.000Z — Passed/)).toBeTruthy();
    });
    expect(container.textContent).not.toContain(secret);

    // Run Test on unset tournamentKey -> renders failure
    fireEvent.click(testButtons[0]!);
    await waitFor(() => {
      expect(screen.getByText(/Failed: Credential is not set\./)).toBeTruthy();
    });
  });

  it("renders approval pending timestamp and enabled add-on rows in setup checklist", () => {
    render(
      <CredentialsView
        state={makeState(BUILT_IN_ROLES.host_owner)}
        status={makeStatus({
          ...DEFAULT_ONLINE_SETTINGS,
          ballotPortal: true,
          githubArchive: true,
          keyRequestedAt: "2026-11-20T10:00:00.000Z",
        })}
        available={true}
        credentialsStatus={initialCredentials()}
        run={okRunner()}
      />,
    );

    expect(
      screen.getByText("Approval pending since 2026-11-20T10:00:00.000Z"),
    ).toBeTruthy();
    expect(
      screen.getByText("Requested at 2026-11-20T10:00:00.000Z"),
    ).toBeTruthy();
    expect(screen.getByText("Private ballot portal")).toBeTruthy();
    expect(screen.getByText("GitHub archive")).toBeTruthy();
  });

  it("submits a tournament key request form by Tournament key and shows instructions", async () => {
    const requests: RequestServiceKeyArgs[] = [];
    const Harness: React.FC = () => {
      const [online, setOnline] = React.useState<OnlineSettings>({
        ...DEFAULT_ONLINE_SETTINGS,
      });
      return (
        <CredentialsView
          state={makeState(BUILT_IN_ROLES.host_owner)}
          status={makeStatus(online)}
          available={true}
          credentialsStatus={initialCredentials()}
          run={testRunner({
            requestKey: (args) => {
              requests.push(args);
              const requestedAt = "2026-11-24T11:22:33.000Z";
              setOnline((prev) => ({ ...prev, keyRequestedAt: requestedAt }));
              return { ok: true, requestedAt };
            },
          })}
        />
      );
    };

    render(<Harness />);

    expect(
      screen.getByText(/Your contact is sent to the ballot service/i),
    ).toBeTruthy();
    expect(screen.getByText(/paste it under "Tournament key"/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Contact"), {
      target: { value: "organizer@example.org" },
    });
    fireEvent.change(screen.getByLabelText("Note (optional)"), {
      target: { value: "120 teams" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request key" }));

    await waitFor(() => {
      expect(screen.getByText("Requested at 2026-11-24T11:22:33.000Z")).toBeTruthy();
    });
    expect(requests).toEqual([
      { contact: "organizer@example.org", note: "120 teams" },
    ]);
  });

  it("moves focus from checklist step 1 button to the key request contact field when open, and disables it when closed", () => {
    const { rerender } = render(
      <CredentialsView
        state={makeState(BUILT_IN_ROLES.host_owner)}
        status={makeStatus()}
        available={true}
        credentialsStatus={initialCredentials()}
        run={okRunner()}
      />,
    );

    const jumpBtn = screen.getByRole("button", {
      name: "Request tournament key",
    }) as HTMLButtonElement;
    expect(jumpBtn.disabled).toBe(false);

    const contactInput = screen.getByLabelText("Contact") as HTMLInputElement;
    expect(document.activeElement).not.toBe(contactInput);
    fireEvent.click(jumpBtn);
    expect(document.activeElement).toBe(contactInput);

    rerender(
      <CredentialsView
        state={makeState(BUILT_IN_ROLES.host_owner)}
        status={{ ...makeStatus(), open: false }}
        available={true}
        credentialsStatus={initialCredentials()}
        run={okRunner()}
      />,
    );

    expect(
      (
        screen.getByRole("button", {
          name: "Request tournament key",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
