import type { ProjectedState } from "@simpletab/host/lib/common/host-protocol";

/** One changed field of a proposal; `before`/`after` are undefined when the field is absent. */
export interface ProposalChange {
  path: string;
  before?: string;
  after?: string;
}

export interface ProposalSummary {
  /** Name of the record the proposal touches, when it is known. */
  subject?: string;
  /** What would change, compared with the record as it is now; undefined when it can't be listed. */
  changes?: ProposalChange[];
}

type Plain = Record<string, unknown>;

/** Never shown on the Proposals page, which may be open on a shared screen. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "privateUrlKey",
  "privatePasscode",
  "speakerUrlKeys",
]);

const RECORDS: Readonly<Record<string, { list: string; field: string; idField: string }>> = {
  team: { list: "teams", field: "team", idField: "teamId" },
  adjudicator: { list: "adjudicators", field: "adjudicator", idField: "adjudicatorId" },
  institution: { list: "institutions", field: "institution", idField: "institutionId" },
  motion: { list: "motions", field: "motion", idField: "motionId" },
  venue: { list: "venues", field: "venue", idField: "venueId" },
};

function isPlain(value: unknown): value is Plain {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function show(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "string" ? value : JSON.stringify(withoutSecrets(value));
}

/** A copy without link keys and passcodes. */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!isPlain(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET_KEYS.has(key))
      .map(([key, entry]) => [key, withoutSecrets(entry)]),
  );
}

function labelOf(value: Plain): string | undefined {
  for (const key of ["name", "text", "id"]) {
    if (typeof value[key] === "string" && value[key] !== "") return value[key];
  }
  return undefined;
}

function idsOf(list: unknown[]): boolean {
  return list.length > 0 && list.every((item) => isPlain(item) && typeof item.id === "string");
}

function compare(before: unknown, after: unknown, path: string, out: ProposalChange[]): void {
  if (isPlain(before) && isPlain(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (SECRET_KEYS.has(key)) continue;
      compare(before[key], after[key], path === "" ? key : `${path} › ${key}`, out);
    }
    return;
  }
  if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    (idsOf(before) || before.length === 0) &&
    (idsOf(after) || after.length === 0)
  ) {
    const old = new Map((before as Plain[]).map((item) => [item.id, item]));
    const next = new Map((after as Plain[]).map((item) => [item.id, item]));
    for (const [id, item] of old) {
      compare(item, next.get(id), `${path} › ${labelOf(item) ?? String(id)}`, out);
    }
    for (const [id, item] of next) {
      if (!old.has(id)) compare(undefined, item, `${path} › ${labelOf(item) ?? String(id)}`, out);
    }
    return;
  }
  const shownBefore = show(before);
  const shownAfter = show(after);
  if (shownBefore !== shownAfter) {
    out.push({
      path,
      ...(shownBefore !== undefined ? { before: shownBefore } : {}),
      ...(shownAfter !== undefined ? { after: shownAfter } : {}),
    });
  }
}

/** Describes a proposal against the tournament as it is now, for the person deciding on it. */
export function summarizeProposal(
  state: ProjectedState,
  op: { type: string; payload: unknown },
): ProposalSummary {
  if (!isPlain(op.payload)) return {};
  const [kind = "", verb = ""] = op.type.split(".");
  if (op.type === "settings.update") {
    const tournament = state.tournament as unknown as Plain;
    const changes: ProposalChange[] = [];
    const current = isPlain(tournament.preferences) ? tournament.preferences : {};
    for (const [key, value] of Object.entries(isPlain(op.payload.preferences) ? op.payload.preferences : {})) {
      compare(current[key], value, key, changes);
    }
    for (const key of Array.isArray(op.payload.removePreferenceKeys) ? op.payload.removePreferenceKeys : []) {
      compare(current[String(key)], undefined, String(key), changes);
    }
    for (const key of ["name", "shortName", "format"]) {
      if (op.payload[key] !== undefined) compare(tournament[key], op.payload[key], key, changes);
    }
    if (isPlain(op.payload.simpletab)) {
      const extension = isPlain(tournament.simpletab) ? tournament.simpletab : {};
      for (const [key, value] of Object.entries(op.payload.simpletab)) compare(extension[key], value, key, changes);
    } else if (op.payload.simpletab === null) {
      compare(tournament.simpletab, undefined, "simpletab", changes);
    }
    return { changes };
  }
  const record = RECORDS[kind];
  if (record === undefined) return {};
  const list = (state as unknown as Plain)[record.list];
  const find = (id: unknown): Plain | undefined =>
    Array.isArray(list) ? list.find((item): item is Plain => isPlain(item) && item.id === id) : undefined;
  const sent = op.payload[record.field];
  if (verb === "delete") {
    const existing = find(op.payload[record.idField]);
    return existing === undefined ? {} : { subject: labelOf(existing) };
  }
  if (!isPlain(sent)) return {};
  if (verb === "create") return { subject: labelOf(sent) };
  const existing = verb === "update" ? find(sent.id) : undefined;
  if (existing === undefined) return { subject: labelOf(sent) };
  const changes: ProposalChange[] = [];
  compare(existing, sent, "", changes);
  return { subject: labelOf(existing), changes };
}
