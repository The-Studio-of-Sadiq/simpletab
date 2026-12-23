import { describe, expect, it } from "vitest";
import { recordKey } from "@simpletab/core/ops";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import { project } from "@simpletab/core/projection";
import type { Institution, Team } from "@simpletab/core/types";
import { makeState } from "../publish/publish-test-fixtures";
import { prepareAiProposal, restoreHiddenRecordData } from "./hidden-fields";

describe("hidden record fields", () => {
  const role = BUILT_IN_ROLES.ai;

  it("keeps team and speaker secrets, masked fields, and omitted contacts while allowing explicit contacts", () => {
    const state = makeState();
    state.teams[0] = {
      ...state.teams[0]!,
      shortName: "UU",
      privateUrlKey: "TEAM_KEY",
      privatePasscode: "TEAM_PASSCODE",
      speakerUrlKeys: ["SPEAKER_KEY"],
      speakers: [
        {
          ...state.teams[0]!.speakers[0]!,
          email: "alice@old.example",
          phone: "+880100000001",
          privateUrlKey: "SPEAKER_KEY",
          privatePasscode: "SPEAKER_PASSCODE",
        },
        state.teams[0]!.speakers[1]!,
      ],
    };
    const stored = state.teams[0]!;
    const visible = project(state, role).teams.find((team) => team.id === stored.id)!;
    expect(JSON.stringify(visible)).not.toContain("TEAM_PASSCODE");
    const { shortName: _removed, ...sent } = visible;
    const op = prepareAiProposal(
      {
        type: "team.update",
        payload: {
          team: {
            ...sent,
            name: "Renamed",
            privateUrlKey: "ATTACKER_KEY",
            privatePasscode: "ATTACKER_PASSCODE",
            speakerUrlKeys: ["ATTACKER_SPEAKER_KEY"],
            speakers: [
              {
                ...sent.speakers[0]!,
                name: "Alice Renamed",
                email: "alice@new.example",
                phone: "+880100000099",
                privateUrlKey: "ATTACKER_SPEAKER_KEY",
                privatePasscode: "ATTACKER_SPEAKER_PASSCODE",
              },
              {
                id: "spk-new",
                name: "New Speaker",
                privateUrlKey: "NEW_KEY",
                privatePasscode: "NEW_PASSCODE",
              },
            ],
          },
        },
      },
      state,
      role,
    );
    expect(op.ok).toBe(true);
    if (!op.ok) return;
    const team = (op.op.payload as { team: Team }).team as Team & { privatePasscode?: string; speakerUrlKeys?: string[] };
    expect(team).toMatchObject({
      name: "Renamed",
      privateUrlKey: "TEAM_KEY",
      privatePasscode: "TEAM_PASSCODE",
      speakerUrlKeys: ["SPEAKER_KEY"],
    });
    expect("shortName" in team).toBe(false);
    expect(team.speakers[0]).toMatchObject({
      name: "Alice Renamed",
      email: "alice@new.example",
      phone: "+880100000099",
      privateUrlKey: "SPEAKER_KEY",
      privatePasscode: "SPEAKER_PASSCODE",
    });
    expect(team.speakers.map((speaker) => speaker.id)).toEqual(["spk-1", "spk-new"]);
    expect(team.speakers[1]).not.toHaveProperty("privateUrlKey");
    expect(team.speakers[1]).not.toHaveProperty("privatePasscode");
    expect(op.op.expectedVersions?.[recordKey("team", stored.id)]).toBe(state.versions[recordKey("team", stored.id)] ?? 0);

    const regularDeviceOp = restoreHiddenRecordData(
      { type: "team.update", payload: { team: visible } },
      state,
      role,
    );
    expect((regularDeviceOp.payload as { team: Team & { privatePasscode?: string } }).team.privatePasscode).toBe("TEAM_PASSCODE");
  });

  it("always retains hidden adjudicator scores and link secrets", () => {
    const state = makeState();
    state.adjudicators[0] = {
      ...state.adjudicators[0]!,
      email: "judge@example.org",
      phone: "+880100000002",
      baseScore: 9,
      testScore: 7,
      scoreHistory: [{ field: "baseScore", timestamp: "2026-11-24T00:00:00.000Z", value: 8 }],
      privateUrlKey: "ADJ_KEY",
      privatePasscode: "ADJ_PASSCODE",
    };
    const visible = project(state, role).adjudicators[0]!;
    expect(visible.baseScore).toBe(0);
    const prepared = prepareAiProposal(
      {
        type: "adjudicator.update",
        payload: {
          adjudicator: {
            ...visible,
            name: "Judge Renamed",
            baseScore: 999,
            testScore: 999,
            scoreHistory: [],
            privateUrlKey: "ATTACKER_KEY",
            privatePasscode: "ATTACKER_PASSCODE",
            email: "judge-new@example.org",
            phone: "+880100000099",
          },
        },
      },
      state,
      role,
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const adjudicator = (prepared.op.payload as { adjudicator: typeof state.adjudicators[number] }).adjudicator;
    expect(adjudicator).toMatchObject({
      name: "Judge Renamed",
      email: "judge-new@example.org",
      phone: "+880100000099",
      baseScore: 9,
      testScore: 7,
      scoreHistory: [{ field: "baseScore", value: 8 }],
      privateUrlKey: "ADJ_KEY",
      privatePasscode: "ADJ_PASSCODE",
    });

    state.adjudicators[0] = { ...state.adjudicators[0]!, baseScore: 0 };
    const sameAsHiddenProjection = project(state, role).adjudicators[0]!;
    const zeroScore = prepareAiProposal(
      {
        type: "adjudicator.update",
        payload: { adjudicator: { ...sameAsHiddenProjection, baseScore: 999 } },
      },
      state,
      role,
    );
    expect(zeroScore.ok).toBe(true);
    if (zeroScore.ok) {
      expect((zeroScore.op.payload as { adjudicator: typeof state.adjudicators[number] }).adjudicator.baseScore).toBe(0);
    }
  });

  it("matches institution coaches by id and restores hidden coach emails", () => {
    const state = makeState();
    state.institutions = [
      {
        id: "inst-1",
        tournamentId: state.tournament.id,
        name: "University",
        code: "U",
        coaches: [{ id: "coach-1", name: "Coach", email: "coach@example.org" }],
      } satisfies Institution,
    ];
    const participantRole = {
      ...role,
      permissions: [...role.permissions, "participants.edit" as const],
    };
    const visible = project(state, participantRole).institutions[0]!;
    expect(visible.coaches?.[0]?.email).toBeUndefined();
    const prepared = prepareAiProposal(
      {
        type: "institution.update",
        payload: {
          institution: {
            ...visible,
            name: "Renamed University",
            coaches: [{ ...visible.coaches![0]!, name: "Coach Renamed" }],
          },
        },
      },
      state,
      participantRole,
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect((prepared.op.payload as { institution: Institution }).institution).toMatchObject({
      name: "Renamed University",
      coaches: [{ id: "coach-1", name: "Coach Renamed", email: "coach@example.org" }],
    });
  });

  it("refuses an older expected record version and strips restricted fields from creates", () => {
    const state = makeState();
    const key = recordKey("team", "team-og");
    state.versions[key] = 4;
    expect(
      prepareAiProposal(
        {
          type: "team.update",
          payload: { team: project(state, role).teams[0] },
          expectedVersions: { [key]: 3 },
        },
        state,
        role,
      ),
    ).toMatchObject({
      ok: false,
      code: "VERSION_CONFLICT",
      errors: [`Version conflict on ${key}: expected 3, current is 4.`],
    });

    const created = prepareAiProposal(
      {
        type: "adjudicator.create",
        payload: {
          adjudicator: {
            id: "adj-new",
            name: "New Judge",
            baseScore: 99,
            testScore: 99,
            scoreHistory: [{ baseScore: 99 }],
            privateUrlKey: "NEW_KEY",
            privatePasscode: "NEW_PASSCODE",
          },
        },
      },
      state,
      role,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.op.payload).toMatchObject({
      adjudicator: { baseScore: 5 },
    });
    expect(JSON.stringify(created.op.payload)).not.toMatch(/NEW_KEY|NEW_PASSCODE|testScore|scoreHistory/);
  });
});
