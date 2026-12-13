import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActionRunner } from "../actions/action";
import { updateSettingsAction } from "../actions/settings-actions";
import { createTournamentAction } from "../actions/setup-actions";
import { t } from "../i18n";
import { makeCreatedState } from "../workflow/wizard-test-state";
import { CreateTournamentWizard } from "./create-tournament-wizard";

interface RunCall {
  id: string;
  args: unknown;
}

function recordingRunner(): { run: ActionRunner; calls: RunCall[] } {
  const calls: RunCall[] = [];
  const run = (async (action: { id: string }, args: unknown) => {
    calls.push({ id: action.id, args });
    if (action.id === createTournamentAction.id) {
      return {
        ok: true,
        result: {
          dbPath: "/tmp/spring-open/spring-open.simpletab.db",
          workspaceDir: "/tmp/spring-open",
          status: { open: true, locks: [] },
          state: makeCreatedState("bp", "bp").state,
        },
      };
    }
    return { ok: true, result: { ok: true } };
  }) as unknown as ActionRunner;
  return { run, calls };
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function clickButton(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

function currentStepHeading(): string {
  return screen.getByRole("heading", { level: 3 }).textContent ?? "";
}

describe("CreateTournamentWizard", () => {
  it("stays on Basics while the slug is invalid", () => {
    const { run } = recordingRunner();
    render(<CreateTournamentWizard run={run} />);
    type(t("setup.wizard.nameLabel"), "Spring Open");
    type(t("setup.wizard.slugLabel"), "Not A Slug!");
    clickButton(t("setup.wizard.next"));

    expect(currentStepHeading()).toBe(t("setup.wizard.stepBasics"));
    expect(screen.getByLabelText(t("setup.wizard.slugLabel")).getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("fills the slug from the name and keeps answers when going Back", () => {
    const { run } = recordingRunner();
    render(<CreateTournamentWizard run={run} />);
    type(t("setup.wizard.nameLabel"), "Spring Open");
    expect((screen.getByLabelText(t("setup.wizard.slugLabel")) as HTMLInputElement).value).toBe(
      "spring-open",
    );
    clickButton(t("setup.wizard.next"));
    expect(currentStepHeading()).toBe(t("setup.wizard.stepFormat"));

    clickButton(t("setup.wizard.back"));
    expect(currentStepHeading()).toBe(t("setup.wizard.stepBasics"));
    expect((screen.getByLabelText(t("setup.wizard.nameLabel")) as HTMLInputElement).value).toBe(
      "Spring Open",
    );
  });

  it("shows the answers on Review, creates, then saves only the changed choices", async () => {
    const { run, calls } = recordingRunner();
    const onFinished = vi.fn();
    render(<CreateTournamentWizard run={run} onFinished={onFinished} />);
    type(t("setup.wizard.nameLabel"), "Spring Open");
    type(t("setup.wizard.shortNameLabel"), "SPO");
    for (let step = 0; step < 7; step += 1) {
      clickButton(t("setup.wizard.next"));
    }
    expect(currentStepHeading()).toBe(t("setup.wizard.stepReview"));
    expect(screen.getByText("Spring Open")).toBeTruthy();
    expect(screen.getByText("SPO")).toBeTruthy();

    clickButton(t("setup.wizard.create"));
    await waitFor(() => expect(screen.getByText(t("setup.wizard.createdTitle"))).toBeTruthy());

    expect(calls[0]?.id).toBe(createTournamentAction.id);
    // The wizard keeps the folder closed (opening it reloads the window) until choices are saved.
    expect(calls[0]?.args).toMatchObject({ name: "Spring Open", slug: "spring-open", deferWorkspace: true });
    const followUps = calls.slice(1);
    expect(followUps.map((call) => call.id)).toEqual([updateSettingsAction.id]);
    expect(followUps[0]?.args).toMatchObject({ shortName: "SPO" });

    clickButton(t("setup.wizard.addParticipants"));
    expect(onFinished).toHaveBeenCalledWith("participants");
  });

  it("calls onCreated once after creating a tournament", async () => {
    const { run } = recordingRunner();
    const onCreated = vi.fn();
    render(<CreateTournamentWizard run={run} onCreated={onCreated} onFinished={vi.fn()} />);
    type(t("setup.wizard.nameLabel"), "Spring Open");
    for (let step = 0; step < 7; step += 1) {
      clickButton(t("setup.wizard.next"));
    }

    clickButton(t("setup.wizard.create"));
    await waitFor(() => expect(screen.getByText(t("setup.wizard.createdTitle"))).toBeTruthy());
    expect(onCreated).toHaveBeenCalledTimes(1);
  });
});
