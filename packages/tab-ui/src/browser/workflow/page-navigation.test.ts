import type { CommandService } from "@theia/core/lib/common";
import { describe, expect, it, vi } from "vitest";
import { ALL_ACTION_IDS } from "../actions/all-actions";
import type { TournamentStore } from "../store/tournament-store";
import {
  PAGE_COMMANDS,
  PAGE_WIDGET_IDS,
  PageNavigator,
  pageFromWidgetId,
  type SimpleTabPage,
} from "./page-navigation";

describe("PageNavigator", () => {
  it("sets selectedRoundId when roundId is passed and executes the mapped command", async () => {
    const setSelectedRoundId = vi.fn();
    const executeCommand = vi.fn(async () => undefined);
    const store = { setSelectedRoundId } as unknown as TournamentStore;
    const commands = { executeCommand } as unknown as CommandService;

    const navigator = new PageNavigator(store, commands);
    await navigator.openPage("draw", { roundId: "r2" });

    expect(setSelectedRoundId).toHaveBeenCalledWith("r2");
    expect(executeCommand).toHaveBeenCalledWith("simpletab.draw.open", {});
  });

  it("opens pages without changing selectedRoundId when roundId is omitted", async () => {
    const setSelectedRoundId = vi.fn();
    const executeCommand = vi.fn(async () => undefined);
    const store = { setSelectedRoundId } as unknown as TournamentStore;
    const commands = { executeCommand } as unknown as CommandService;

    const navigator = new PageNavigator(store, commands);
    await navigator.openPage("setup");

    expect(setSelectedRoundId).not.toHaveBeenCalled();
    expect(executeCommand).toHaveBeenCalledWith("simpletab.setup.open", {});
  });

  it("maps every page to a registered command and back from widget IDs", () => {
    const pages = Object.keys(PAGE_COMMANDS) as SimpleTabPage[];
    expect(pages).toHaveLength(22);
    expect(pages).toContain("settings");
    expect(pages).toContain("online");
    for (const page of pages) {
      expect(ALL_ACTION_IDS.has(PAGE_COMMANDS[page])).toBe(true);
      expect(pageFromWidgetId(PAGE_WIDGET_IDS[page])).toBe(page);
    }
    expect(pageFromWidgetId("unknown-widget")).toBeNull();
    expect(pageFromWidgetId(undefined)).toBeNull();
  });
});
