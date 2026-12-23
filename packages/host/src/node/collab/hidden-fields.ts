import {
  mergeProjectedRecord,
  project,
  stripRestrictedCreateFields,
} from "@simpletab/core/projection";
import { DEFAULT_ADJUDICATOR_SCORE } from "@simpletab/core/lib/csv/importer";
import { recordKey, type OpRequest, type RecordKey, type TournamentState } from "@simpletab/core/ops";
import { hasPermission, type Role } from "@simpletab/core/permissions";

type RecordKind = "team" | "adjudicator" | "institution" | "motion" | "venue";
type RecordField = "team" | "adjudicator" | "institution" | "motion" | "venue";
type RecordCollections = Pick<TournamentState, "teams" | "adjudicators" | "institutions" | "motions" | "venues">;

const UPDATE_RECORDS: Readonly<Record<string, { field: RecordField; kind: RecordKind }>> = {
  "team.update": { field: "team", kind: "team" },
  "adjudicator.update": { field: "adjudicator", kind: "adjudicator" },
  "institution.update": { field: "institution", kind: "institution" },
  "motion.update": { field: "motion", kind: "motion" },
  "venue.update": { field: "venue", kind: "venue" },
};

const CREATE_RECORDS: Readonly<Record<string, RecordField>> = {
  "team.create": "team",
  "adjudicator.create": "adjudicator",
  "institution.create": "institution",
  "motion.create": "motion",
  "venue.create": "venue",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function recordsFor(state: RecordCollections, kind: RecordKind): readonly unknown[] {
  switch (kind) {
    case "team": return state.teams;
    case "adjudicator": return state.adjudicators;
    case "institution": return state.institutions;
    case "motion": return state.motions;
    case "venue": return state.venues;
  }
}

function findRecord(records: readonly unknown[], id: string): Record<string, unknown> | undefined {
  return records.find(
    (item): item is Record<string, unknown> =>
      isRecord(item) && item.id === id,
  );
}

function indexRecords(state: object): Map<string, Record<string, unknown>> {
  const index = new Map<string, Record<string, unknown>>();
  for (const value of Object.values(state)) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (isRecord(item) && typeof item.id === "string" && !index.has(item.id)) {
        index.set(item.id, item);
      }
    }
  }
  return index;
}

function restoreIndexedRecords(
  value: unknown,
  stored: ReadonlyMap<string, Record<string, unknown>>,
  visible: ReadonlyMap<string, Record<string, unknown>>,
  baseScoreHidden: boolean,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => restoreIndexedRecords(item, stored, visible, baseScoreHidden));
  }
  if (!isRecord(value)) return value;
  if (typeof value.id === "string" && stored.has(value.id)) {
    return mergeProjectedRecord(value, stored.get(value.id)!, visible.get(value.id) ?? {}, {
      baseScoreHidden,
    });
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = restoreIndexedRecords(entry, stored, visible, baseScoreHidden);
  }
  return out;
}

export type AiProposalPreparation =
  | { ok: true; op: OpRequest<unknown> }
  | { ok: false; code: "VERSION_CONFLICT"; errors: string[]; current: Record<RecordKey, number> };

/** Restores fields omitted or masked by a device role's projection on whole-record updates. */
export function restoreHiddenRecordData(
  op: OpRequest<unknown>,
  state: TournamentState,
  role: Role,
): OpRequest<unknown> {
  const update = UPDATE_RECORDS[op.type];
  const projected = project(state, role);
  const baseScoreHidden = !hasPermission(role, "feedback.view");
  if (update !== undefined && isRecord(op.payload)) {
    const submitted = op.payload[update.field];
    if (isRecord(submitted) && typeof submitted.id === "string") {
      const stored = findRecord(recordsFor(state, update.kind), submitted.id);
      if (stored !== undefined) {
        const visible = findRecord(recordsFor(projected, update.kind), submitted.id) ?? {};
        return {
          ...op,
          payload: {
            ...op.payload,
            [update.field]: mergeProjectedRecord(submitted, stored, visible, {
              baseScoreHidden,
            }),
          },
        };
      }
    }
  }
  if (!isRecord(op.payload)) return op;
  return {
    ...op,
    payload: restoreIndexedRecords(
      op.payload,
      indexRecords(state),
      indexRecords(projected),
      baseScoreHidden,
    ),
  };
}

/**
 * Preserves hidden record data in AI updates and binds each whole-record update to the version
 * used for the merge. Create payloads cannot introduce link secrets or hidden scores.
 */
export function prepareAiProposal(
  op: OpRequest<unknown>,
  state: TournamentState,
  role: Role,
): AiProposalPreparation {
  const createField = CREATE_RECORDS[op.type];
  if (createField !== undefined && isRecord(op.payload)) {
    const stripBaseScore = !hasPermission(role, "feedback.view");
    const payload = stripRestrictedCreateFields(op.payload, stripBaseScore);
    if (
      op.type === "adjudicator.create" &&
      stripBaseScore &&
      isRecord(payload["adjudicator"])
    ) {
      payload["adjudicator"]["baseScore"] = DEFAULT_ADJUDICATOR_SCORE;
    }
    return { ok: true, op: { ...op, payload } };
  }

  const update = UPDATE_RECORDS[op.type];
  if (update === undefined || !isRecord(op.payload)) return { ok: true, op };
  const restored = restoreHiddenRecordData(op, state, role);
  const submitted = (restored.payload as Record<string, unknown>)[update.field];
  if (!isRecord(submitted) || typeof submitted.id !== "string") {
    return { ok: true, op: restored };
  }

  const stored = findRecord(recordsFor(state, update.kind), submitted.id);
  if (stored === undefined) return { ok: true, op: restored };
  const key = recordKey(update.kind, submitted.id);
  const currentVersion = state.versions[key] ?? 0;
  const sentVersions = restored.expectedVersions;
  const sentVersion = sentVersions?.[key];

  if (sentVersion !== undefined && sentVersion < currentVersion) {
    return {
      ok: false,
      code: "VERSION_CONFLICT",
      errors: [`Version conflict on ${key}: expected ${sentVersion}, current is ${currentVersion}.`],
      current: { [key]: currentVersion },
    };
  }

  return {
    ok: true,
    op: {
      ...op,
      payload: restored.payload,
      expectedVersions: {
        ...sentVersions,
        [key]: sentVersion ?? currentVersion,
      },
    },
  };
}
