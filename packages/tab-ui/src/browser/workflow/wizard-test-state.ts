import {
  buildBreakCategories,
  buildRounds,
  defaultPreferences,
  getRulesPreset,
  rulesPresetPreferences,
} from "@simpletab/core/lib/setup/presets";
import {
  createTournamentState,
  type OpTournament,
  type TournamentState,
} from "@simpletab/core/ops";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import type { WizardFormatId } from "./wizard-plan";

/**
 * Test helper: the state a freshly created tournament has (what HostService.createTournament
 * builds from a rules preset), for the wizard's plan and component tests.
 */
export function makeCreatedState(
  format: WizardFormatId,
  presetId: string,
  prelimRounds = 4,
): { state: ProjectedState; rawState: TournamentState } {
  const preset = getRulesPreset(presetId)!;
  const preferences = {
    ...defaultPreferences(preset.format),
    ...rulesPresetPreferences(preset),
  };
  const tournamentId = "t-test-event";
  const createdAt = "2026-12-09T00:00:00.000Z";
  const tournament: OpTournament = {
    id: tournamentId,
    name: "Test Event",
    shortName: "Test Event",
    slug: "test-event",
    format: preset.format,
    active: true,
    ownerId: "host-owner",
    admins: { "host-owner": true },
    preferences,
    createdAt,
    updatedAt: createdAt,
  };
  const defaultBreakSize = preferences.teamsInDebate === 4 ? 8 : 4;
  const rounds = buildRounds({
    tournamentId,
    prelimRounds,
    maxBreakSize: defaultBreakSize,
    teamsInDebate: preferences.teamsInDebate,
    drawRule: preferences.drawRule === "bracket" ? "random" : preferences.drawRule,
    firstPrelimDrawType: preset.firstPrelimDrawType,
  }).map((r) => ({ ...r, createdAt }));
  const breakCategories = buildBreakCategories(tournamentId, [
    {
      key: "open",
      name: "Open",
      breakSize: defaultBreakSize,
      reserveSize: 0,
      isGeneral: true,
    },
  ]);

  const rawState = createTournamentState(tournament, {
    rounds,
    breakCategories,
  });
  const state: ProjectedState = {
    ...rawState,
    seq: 1,
    roleId: "host_owner",
    permissions: BUILT_IN_ROLES.host_owner.permissions,
  };
  return { state, rawState };
}
