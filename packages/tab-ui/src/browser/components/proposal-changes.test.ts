import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import { describe, expect, it } from "vitest";
import { summarizeProposal, withoutSecrets } from "./proposal-changes";

const team = {
  id: "t1",
  name: "Dhaka A",
  privatePasscode: "hidden-pass",
  speakers: [
    { id: "s1", name: "Mahin", email: "mahin@example.org" },
    { id: "s2", name: "Nila" },
  ],
};
const state = {
  tournament: { name: "Open", preferences: { publicDraw: false, minTeams: 4 } },
  teams: [team],
  venues: [{ id: "v1", name: "Room 1", priority: 1 }],
} as unknown as ProjectedState;

describe("summarizeProposal", () => {
  it("lists only what an update changes, down to one speaker, and never secrets", () => {
    const sent = {
      ...team,
      name: "Dhaka Alpha",
      privatePasscode: "other",
      speakers: [{ ...team.speakers[0], name: "Mahin S." }, { id: "s3", name: "New" }],
    };
    const summary = summarizeProposal(state, { type: "team.update", payload: { team: sent } });
    expect(summary.subject).toBe("Dhaka A");
    expect(summary.changes).toEqual([
      { path: "name", before: "Dhaka A", after: "Dhaka Alpha" },
      { path: "speakers › Mahin › name", before: "Mahin", after: "Mahin S." },
      { path: "speakers › Nila", before: '{"id":"s2","name":"Nila"}' },
      { path: "speakers › New", after: '{"id":"s3","name":"New"}' },
    ]);
    expect(JSON.stringify(withoutSecrets({ team: sent }))).not.toContain("other");
  });

  it("compares a settings patch with the current settings", () => {
    expect(
      summarizeProposal(state, {
        type: "settings.update",
        payload: { preferences: { publicDraw: true, minTeams: 4 }, removePreferenceKeys: ["minTeams"] },
      }).changes,
    ).toEqual([
      { path: "publicDraw", before: "false", after: "true" },
      { path: "minTeams", before: "4" },
    ]);
  });

  it("names the record a delete or create is about, and leaves other changes to the details", () => {
    expect(summarizeProposal(state, { type: "venue.delete", payload: { venueId: "v1" } })).toEqual({ subject: "Room 1" });
    expect(summarizeProposal(state, { type: "venue.create", payload: { venue: { id: "v2", name: "Room 2" } } })).toEqual({ subject: "Room 2" });
    expect(summarizeProposal(state, { type: "draw.generate", payload: { roundId: "r1" } })).toEqual({});
  });
});
