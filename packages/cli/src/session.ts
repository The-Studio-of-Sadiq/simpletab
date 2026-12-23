import type {
  DeviceModeStatus,
  ProjectedState,
  SubmitResult,
} from "../../host/src/common/host-protocol";
import type { StoredPairing } from "../../host/src/node/device/pairing-store";
import type { OpRequest, ProposalRecord } from "@simpletab/core/ops";

/** Only these methods of `PairingStore` are needed; a fake can stand in for it in tests. */
export interface PairingStoreLike {
  readonly directory: string;
  load(): StoredPairing | undefined;
  save(pairing: StoredPairing): void;
  clear(): void;
}

/**
 * The part of `RemoteHost` the CLI uses. Keeping it narrow lets tests drive every command with a
 * fake, without opening a socket.
 */
export interface RemoteLike {
  start(): void;
  stop(): void;
  isConnected(): boolean;
  getState(): ProjectedState | null;
  status(): DeviceModeStatus;
  submit(op: OpRequest): Promise<SubmitResult>;
}

export interface RemoteHooks {
  onChange?(reason: "state" | "locks" | "presence" | "connection" | "outbox"): void;
  onRemoved?(): void;
}

export type RemoteOpener = (pairing: StoredPairing, hooks: RemoteHooks) => RemoteLike;

export type ConnectionOutcome =
  | { kind: "connected"; state: ProjectedState }
  | { kind: "unreachable" }
  | { kind: "removed" };

export interface WaitOptions {
  timeoutMs: number;
  /** True once the host has told this device it was removed. */
  isRemoved(): boolean;
  pollMs?: number;
}

export const DEVICE_REMOVED_MESSAGE =
  "The host removed this device. Its pairing has been cleared. Run `simpletab pair` again.";

export function hostUnreachableMessage(timeoutSeconds: number): string {
  return `Cannot reach the host within ${timeoutSeconds} seconds. Check that it is on and allows devices.`;
}

export type RemoteSessionOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "removed" | "unreachable"; message: string };

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Waits until the remote host is connected *and* the first snapshot has arrived. Submitting before
 * that would queue the change only in memory, and the CLI exits at once, so it would be lost.
 */
export async function awaitConnection(
  remote: RemoteLike,
  options: WaitOptions,
): Promise<ConnectionOutcome> {
  const pollMs = options.pollMs ?? 50;
  const deadline = Date.now() + options.timeoutMs;

  for (;;) {
    if (options.isRemoved()) return { kind: "removed" };
    if (remote.isConnected()) {
      const state = remote.getState();
      if (state !== null) return { kind: "connected", state };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { kind: "unreachable" };
    await delay(Math.min(pollMs, remaining));
  }
}

/**
 * Opens one connection, waits for the snapshot, runs `task`, and always stops the connection.
 * If the host removed the device, clears the stored pairing before returning.
 */
export async function withRemoteSession<T>(options: {
  openRemote: RemoteOpener;
  store: PairingStoreLike;
  pairing: StoredPairing;
  timeoutSeconds: number;
  task: (remote: RemoteLike, state: ProjectedState) => Promise<T> | T;
}): Promise<RemoteSessionOutcome<T>> {
  let removed = false;
  const remote = options.openRemote(options.pairing, {
    onRemoved: () => {
      removed = true;
    },
  });
  try {
    // Submitting before a snapshot arrives only queues the op in memory, which is lost on stop.
    const outcome = await awaitConnection(remote, {
      timeoutMs: options.timeoutSeconds * 1000,
      isRemoved: () => removed,
    });
    if (outcome.kind === "removed") {
      options.store.clear();
      return { ok: false, kind: "removed", message: DEVICE_REMOVED_MESSAGE };
    }
    if (outcome.kind === "unreachable") {
      return {
        ok: false,
        kind: "unreachable",
        message: hostUnreachableMessage(options.timeoutSeconds),
      };
    }
    let value: T;
    try {
      value = await options.task(remote, outcome.state);
    } catch (error) {
      if (removed) {
        options.store.clear();
        return { ok: false, kind: "removed", message: DEVICE_REMOVED_MESSAGE };
      }
      throw error;
    }
    if (removed) {
      options.store.clear();
      return { ok: false, kind: "removed", message: DEVICE_REMOVED_MESSAGE };
    }
    return { ok: true, value };
  } finally {
    remote.stop();
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function pendingProposalCount(state: ProjectedState): number {
  return (state.proposals ?? []).filter((proposal) => proposal.status === "pending").length;
}

export interface StatusView {
  url: string;
  deviceName: string;
  role: {
    id: string;
    name: string;
    proposalsOnly: boolean;
  };
  connected: true;
  seq: number;
  tournament: {
    name: string;
    slug: string;
  };
  pendingProposals: number;
}

export function buildStatusView(pairing: StoredPairing, state: ProjectedState): StatusView {
  return {
    url: pairing.url,
    deviceName: pairing.deviceName,
    role: {
      id: pairing.role.id,
      name: pairing.role.name,
      proposalsOnly: pairing.role.proposalsOnly === true,
    },
    connected: true,
    seq: state.seq,
    tournament: { name: state.tournament.name, slug: state.tournament.slug },
    pendingProposals: pendingProposalCount(state),
  };
}

/** Only array areas can be narrowed to a round; a whole-state view is returned unchanged. */
export function filterByRound(value: unknown, round: string | undefined): unknown {
  if (round === undefined || !Array.isArray(value)) return value;
  return value.filter((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
    const record: Record<string, unknown> = item;
    return record["roundId"] === round;
  });
}

export function selectArea(state: ProjectedState, area: string): unknown {
  switch (area) {
    case "tournament": return state.tournament;
    case "rounds": return state.rounds;
    case "teams": return state.teams;
    case "adjudicators": return state.adjudicators;
    case "institutions": return state.institutions;
    case "venues": return state.venues;
    case "draw": return state.debates;
    case "motions": return state.motions;
    case "results": return state.ballots;
    case "feedback": return state.feedback;
    case "break": return state.breakCategories;
    case "proposals": return state.proposals ?? [];
    default: return state;
  }
}

export function proposalView(proposal: ProposalRecord): Record<string, unknown> {
  return {
    id: proposal.id,
    status: proposal.status,
    type: proposal.op.type,
    payload: proposal.op.payload,
    proposedBy: proposal.proposedBy.ref,
    createdAt: proposal.createdAt,
    ...(proposal.resolvedBy !== undefined ? { resolvedBy: proposal.resolvedBy } : {}),
    ...(proposal.reason !== undefined ? { reason: proposal.reason } : {}),
  };
}

export function listProposals(state: ProjectedState, all: boolean): Record<string, unknown>[] {
  return (state.proposals ?? [])
    .filter((proposal) => all || proposal.status === "pending")
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(proposalView);
}
