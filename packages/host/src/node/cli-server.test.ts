import { defaultRegistry } from "@simpletab/core/ops";
import { describe, expect, it } from "vitest";
import {
  AI_PROPOSABLE_CATEGORIES,
  AI_REFUSED_CHANGE_TYPES,
  wrapAsProposal,
} from "./cli-server";

const registry = defaultRegistry();
const fixedId = () => "proposal-1";

const NEWLY_PROPOSABLE_TYPES = [
  "team.create",
  "team.update",
  "team.delete",
  "adjudicator.create",
  "adjudicator.update",
  "adjudicator.delete",
  "institution.create",
  "institution.update",
  "institution.delete",
  "venue.create",
  "venue.update",
  "venue.delete",
  "motion.create",
  "motion.update",
  "motion.delete",
  "motion.set_round_status",
  "settings.update",
];

describe("wrapAsProposal", () => {
  it("allows all requested setup, motion, venue, and settings operations", () => {
    for (const type of NEWLY_PROPOSABLE_TYPES) {
      const def = registry.get(type);
      expect(def, type).toBeDefined();
      expect(AI_PROPOSABLE_CATEGORIES.has(def!.category), type).toBe(true);
      expect(
        wrapAsProposal({ type, payload: {} }, registry, fixedId),
        type,
      ).toMatchObject({
        ok: true,
        request: { type: "proposal.create" },
      });
    }
  });

  it("refuses explicitly person-only operations by type, directly and when wrapped", () => {
    for (const [type, refusal] of AI_REFUSED_CHANGE_TYPES) {
      const direct = wrapAsProposal({ type, payload: {} }, registry, fixedId);
      expect(direct).toMatchObject({ ok: false, errors: [expect.stringContaining(refusal.reason)] });

      const wrapped = wrapAsProposal(
        { type: "proposal.create", payload: { id: "mine", op: { type, payload: {} } } },
        registry,
        fixedId,
      );
      expect(wrapped).toMatchObject({ ok: false, errors: [expect.stringContaining(refusal.reason)] });
    }
  });

  it("keeps refusing one operation from every closed category, directly and when wrapped", () => {
    const closedByCategory = new Map(
      registry
        .list()
        .filter((def) => !AI_PROPOSABLE_CATEGORIES.has(def.category))
        .map((def) => [def.category, def.type]),
    );
    expect(closedByCategory.size).toBeGreaterThan(0);
    for (const [category, type] of closedByCategory) {
      const direct = wrapAsProposal({ type, payload: {} }, registry, fixedId);
      expect(direct, `${category} direct`).toMatchObject({ ok: false });
      const wrapped = wrapAsProposal(
        { type: "proposal.create", payload: { id: "mine", op: { type, payload: {} } } },
        registry,
        fixedId,
      );
      expect(wrapped, `${category} wrapped`).toMatchObject({ ok: false });
    }
  });

  it("checks a hand-made proposal.create by its inner change and keeps its id", () => {
    const inner = { type: "release.set_gate", payload: { gate: "tab_team", released: true } };
    expect(wrapAsProposal({ type: "proposal.create", payload: { id: "mine", op: inner } }, registry, fixedId)).toEqual({
      ok: true,
      request: { type: "proposal.create", payload: { id: "mine", op: inner } },
    });
    expect(wrapAsProposal({ type: "proposal.create", payload: { id: "x" } }, registry)).toMatchObject({ ok: false });
  });

  it("keeps expected versions inside the proposal, to be checked when it is accepted", () => {
    const op = {
      type: "release.set_gate",
      payload: { gate: "tab_team", released: true },
      expectedVersions: { "tournament:t-1": 4 },
    };
    expect(wrapAsProposal(op, registry, fixedId)).toEqual({
      ok: true,
      request: { type: "proposal.create", payload: { id: "proposal-1", op } },
    });
  });

  it("never lets the AI accept or reject, and refuses unknown changes", () => {
    expect(wrapAsProposal({ type: "proposal.accept", payload: { proposalId: "p" } }, registry)).toMatchObject({
      ok: false,
      errors: ["Only a person can accept or reject proposals."],
    });
    expect(wrapAsProposal({ type: "nope.op", payload: {} }, registry)).toMatchObject({ ok: false });
  });
});
