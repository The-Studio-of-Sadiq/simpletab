import type { Readable, Writable } from "node:stream";
import type { OpRequest, RecordKind, RecordKey } from "@simpletab/core/ops";
import { recordKey } from "@simpletab/core/ops";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ProjectedState } from "../../host/src/common/host-protocol";
import type { StoredPairing } from "../../host/src/node/device/pairing-store";
import {
  getChangeCatalogEntry,
  getExcludedChangeType,
  listChangeSummaries,
  VALID_CHANGE_TYPES,
} from "./change-catalog";
import {
  buildStatusView,
  describeError,
  filterByRound,
  listProposals,
  selectArea,
  withRemoteSession,
  type PairingStoreLike,
  type RemoteOpener,
} from "./session";
import { AREA_LIST, type AreaName } from "./usage";

const DEFAULT_READ_LIMIT = 100;

export const MCP_SERVER_INSTRUCTIONS = [
  "Read tournament state first (simpletab_status, simpletab_read) before proposing any change.",
  "For whole-record edits, read that record first and send the full record; hidden fields are preserved automatically.",
  "Inspect valid change types, required fields, and examples with simpletab_change_types before proposing.",
  "Propose small, focused changes so a person can verify each one easily.",
  "Pass expect record versions from simpletab_read whenever a change depends on records staying unchanged.",
  "Never retry a refused or conflicted change blindly: read the current state again and check what changed.",
  "Every proposed change becomes a pending proposal; always tell the person the proposal id so they can accept it on the Proposals page.",
].join(" ");

const AREA_RECORD_KIND: Readonly<Partial<Record<AreaName, RecordKind>>> = {
  rounds: "round",
  teams: "team",
  adjudicators: "adjudicator",
  institutions: "institution",
  venues: "venue",
  draw: "debate",
  motions: "motion",
  results: "ballot",
  feedback: "feedback",
  break: "breakCategory",
  proposals: "proposal",
};

export interface McpServerDeps {
  store: PairingStoreLike;
  openRemote: RemoteOpener;
  timeoutSeconds: number;
  stderr(text: string): void;
}

export interface McpStdioOptions {
  stdin?: Readable;
  stdout?: Writable;
}

/**
 * Serializes async tasks one after another so a single paired device never opens two simultaneous
 * connections to the host, even when an MCP client dispatches tool calls in parallel.
 */
class SerialQueue {
  private tail: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  drain(): Promise<void> {
    return this.tail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResult(value: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}

function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

const NOT_PAIRED_MESSAGE =
  "This CLI is not paired with a SimpleTab host. On the host, open Devices, turn on devices, and issue an AI pairing code; then run `simpletab pair <address> <code> --name \"AI agent\"` (or pass --dir to match your pairing folder).";

function wrongRoleMessage(roleName: string): string {
  return `Refused: this pairing uses the "${roleName}" role, which is a human role for a person at the command line. Pair with the AI role (proposalsOnly: true) to use the MCP server.`;
}

type PairingCheck =
  | { ok: true; pairing: StoredPairing }
  | { ok: false; message: string };

function requireAiPairing(store: PairingStoreLike): PairingCheck {
  const pairing = store.load();
  if (pairing === undefined) {
    return { ok: false, message: NOT_PAIRED_MESSAGE };
  }
  if (pairing.role.proposalsOnly !== true) {
    return { ok: false, message: wrongRoleMessage(pairing.role.name) };
  }
  return { ok: true, pairing };
}

function extractVersionsForItems(
  state: ProjectedState,
  area: AreaName,
  items: readonly unknown[],
): Record<string, number> {
  const kind = AREA_RECORD_KIND[area];
  if (kind === undefined) return {};
  const versions: Record<string, number> = {};
  for (const item of items) {
    if (!isRecord(item) || typeof item["id"] !== "string") continue;
    const key = recordKey(kind, item["id"]);
    const version = state.versions[key];
    if (version !== undefined) versions[key] = version;
  }
  return versions;
}

function buildReadResponse(
  state: ProjectedState,
  area: AreaName,
  args: {
    round?: string;
    ids?: string[];
    limit?: number;
    offset?: number;
  },
): Record<string, unknown> {
  const selected = filterByRound(selectArea(state, area), args.round);
  if (!Array.isArray(selected)) {
    if (area === "tournament") {
      const key = recordKey("tournament", state.tournament.id);
      const version = state.versions[key];
      return {
        seq: state.seq,
        area,
        item: selected,
        versions: version !== undefined ? { [key]: version } : {},
      };
    }
    return {
      seq: state.seq,
      area,
      item: selected,
      versions: { ...state.versions },
    };
  }

  let filtered: unknown[] = selected;
  if (args.ids !== undefined) {
    const idSet = new Set(args.ids);
    filtered = selected.filter(
      (item) => isRecord(item) && typeof item["id"] === "string" && idSet.has(item["id"]),
    );
  }
  const total = filtered.length;
  const offset = args.offset ?? 0;
  const limit = args.limit ?? DEFAULT_READ_LIMIT;
  const items = filtered.slice(offset, offset + limit);
  const versions = extractVersionsForItems(state, area, items);
  const nextOffset = offset + items.length;
  const hasMore = nextOffset < total;

  return {
    seq: state.seq,
    area,
    total,
    offset,
    limit,
    items,
    versions,
    hasMore,
    ...(hasMore
      ? {
          nextOffset,
          note: `Showing ${items.length} of ${total} items (offset ${offset}). Pass offset=${nextOffset} to read more.`,
        }
      : {}),
  };
}

function parseExpectationsRecord(
  expect: Record<string, number> | undefined,
): { ok: true; value?: Record<RecordKey, number> } | { ok: false; message: string } {
  if (expect === undefined) return { ok: true };
  const entries = Object.entries(expect);
  if (entries.length === 0) return { ok: true };
  const out: Record<RecordKey, number> = {};
  for (const [key, version] of entries) {
    if (!/^[^:]+:.+$/.test(key) || !Number.isInteger(version) || version < 0) {
      return {
        ok: false,
        message: `Invalid expect entry "${key}=${String(version)}". Record keys must look like "team:t1" and versions must be non-negative integers.`,
      };
    }
    out[key as RecordKey] = version;
  }
  return { ok: true, value: out };
}

export interface CreatedMcpServer {
  server: McpServer;
  drain(): Promise<void>;
}

/**
 * Creates the SimpleTab MCP server with the five AI tools (read-only state/catalog/proposals
 * tools plus proposal submission). Never exposes tools to accept, reject, or undo proposals.
 */
export function createMcpServerInstance(deps: McpServerDeps): CreatedMcpServer {
  const queue = new SerialQueue();
  const server = new McpServer(
    { name: "simpletab", version: "0.0.0" },
    { instructions: MCP_SERVER_INSTRUCTIONS },
  );

  async function withHostConnection<T>(
    task: (
      remote: Parameters<Parameters<typeof withRemoteSession<T>>[0]["task"]>[0],
      state: ProjectedState,
      pairing: StoredPairing,
    ) => Promise<T> | T,
  ): Promise<{ ok: true; value: T } | { ok: false; result: CallToolResult }> {
    return queue.run(async () => {
      const pairingCheck = requireAiPairing(deps.store);
      if (!pairingCheck.ok) {
        return { ok: false, result: errorResult(pairingCheck.message) };
      }
      const session = await withRemoteSession({
        openRemote: deps.openRemote,
        store: deps.store,
        pairing: pairingCheck.pairing,
        timeoutSeconds: deps.timeoutSeconds,
        task: (remote, state) => task(remote, state, pairingCheck.pairing),
      });
      if (!session.ok) {
        return { ok: false, result: errorResult(session.message) };
      }
      return { ok: true, value: session.value };
    });
  }

  server.registerTool(
    "simpletab_status",
    {
      description:
        "Show the host connection status, paired AI role, sequence number, tournament name/slug, and pending proposal count.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const outcome = await withHostConnection((_remote, state, pairing) =>
        buildStatusView(pairing, state),
      );
      return outcome.ok ? jsonResult(outcome.value) : outcome.result;
    },
  );

  server.registerTool(
    "simpletab_read",
    {
      description:
        "Read one area of the host's role-filtered tournament state along with record versions (for expect). Array areas default to limit 100 and report hasMore when truncated.",
      inputSchema: {
        area: z.enum(AREA_LIST).describe("Canonical tournament area name to read."),
        round: z.string().min(1).optional().describe("Optional round ID to filter items with roundId (e.g. draw, results, feedback)."),
        ids: z.array(z.string().min(1)).optional().describe("Optional list of item IDs to return from an array area."),
        limit: z.number().int().min(1).optional().describe("Maximum array items to return (default 100)."),
        offset: z.number().int().min(0).optional().describe("Starting index for paging an array area (default 0)."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const outcome = await withHostConnection((_remote, state) =>
        buildReadResponse(state, args.area, args),
      );
      return outcome.ok ? jsonResult(outcome.value) : outcome.result;
    },
  );

  server.registerTool(
    "simpletab_change_types",
    {
      description:
        "Without type: list every change type the AI may propose with a one-line summary. With type: return the full caller field specification, expected record keys, and a realistic example payload.",
      inputSchema: {
        type: z.string().min(1).optional().describe("Optional change type (e.g. 'draw.swap_teams' or 'release.set_gate')."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      // Refuse if a pairing exists and belongs to a human role; allow static lookup when unpaired.
      const existing = deps.store.load();
      if (existing !== undefined && existing.role.proposalsOnly !== true) {
        return errorResult(wrongRoleMessage(existing.role.name));
      }
      if (args.type === undefined) {
        return jsonResult({ types: listChangeSummaries() });
      }
      const entry = getChangeCatalogEntry(args.type);
      if (entry === undefined) {
        const excluded = getExcludedChangeType(args.type);
        const prefix =
          excluded !== undefined
            ? `Change type "${args.type}" is excluded from AI proposals (${excluded.reason})`
            : `Unknown or forbidden change type "${args.type}".`;
        return errorResult(`${prefix} Valid types: ${VALID_CHANGE_TYPES.join(", ")}.`);
      }
      return jsonResult(entry);
    },
  );

  server.registerTool(
    "simpletab_propose_change",
    {
      description:
        "Submit a proposed tournament change for a person to review and accept on the Proposals page. Validates the type locally against the catalogue first.",
      inputSchema: {
        type: z.string().min(1).describe("Change type from simpletab_change_types."),
        payload: z.record(z.unknown()).describe("Payload object matching the fields documented by simpletab_change_types."),
        expect: z
          .record(z.string(), z.number().int().min(0))
          .optional()
          .describe("Optional map of recordKey (e.g. 'team:t1') to integer version from simpletab_read."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const pairingCheck = requireAiPairing(deps.store);
      if (!pairingCheck.ok) return errorResult(pairingCheck.message);

      const entry = getChangeCatalogEntry(args.type);
      if (entry === undefined) {
        const excluded = getExcludedChangeType(args.type);
        const prefix =
          excluded !== undefined
            ? `Change type "${args.type}" cannot be proposed by an AI (${excluded.reason})`
            : `Invalid change type "${args.type}".`;
        return errorResult(`${prefix} Valid types: ${VALID_CHANGE_TYPES.join(", ")}.`);
      }

      const expectParsed = parseExpectationsRecord(args.expect);
      if (!expectParsed.ok) return errorResult(expectParsed.message);

      const op: OpRequest = {
        type: args.type,
        payload: args.payload,
        ...(expectParsed.value !== undefined ? { expectedVersions: expectParsed.value } : {}),
      };

      const outcome = await withHostConnection((remote) => remote.submit(op));
      if (!outcome.ok) return outcome.result;

      const submitResult = outcome.value;
      if (!submitResult.ok) {
        if (submitResult.code === "QUEUED") {
          return errorResult(
            `The change was NOT sent (${submitResult.errors.join("; ")}). The connection was closed, so nothing will be sent later. Try again when the host is reachable.`,
          );
        }
        return errorResult(
          `Host refused ${args.type} (${submitResult.code}): ${submitResult.errors.join("; ")}`,
        );
      }

      const committed = isRecord(submitResult.committedPayload)
        ? submitResult.committedPayload
        : {};
      const proposalId = typeof committed["id"] === "string" ? committed["id"] : "";
      return jsonResult({
        ok: true,
        proposalId,
        seq: submitResult.seq,
        writes: submitResult.writes,
        type: args.type,
        status: "pending",
        message: `Proposal ${proposalId} is waiting for a person to accept it on the Proposals page.`,
      });
    },
  );

  server.registerTool(
    "simpletab_proposals",
    {
      description:
        "List pending proposals oldest first, or pass all=true to include accepted and rejected proposals with reasons.",
      inputSchema: {
        all: z.boolean().optional().describe("Include decided (accepted/rejected) proposals as well as pending ones."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const outcome = await withHostConnection((_remote, state) =>
        listProposals(state, args.all === true),
      );
      return outcome.ok ? jsonResult(outcome.value) : outcome.result;
    },
  );

  return { server, drain: () => queue.drain() };
}

export function createMcpServer(deps: McpServerDeps): McpServer {
  return createMcpServerInstance(deps).server;
}

/**
 * Serves the MCP protocol over stdio until stdin closes, then stops cleanly.
 */
export async function serveMcpStdio(
  deps: McpServerDeps,
  stdio: McpStdioOptions = {},
): Promise<void> {
  const stdin = stdio.stdin ?? process.stdin;
  const stdout = stdio.stdout ?? process.stdout;
  const transport = new StdioServerTransport(stdin, stdout);
  const { server, drain } = createMcpServerInstance(deps);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let closing: Promise<void> | null = null;
    const isProcessStdio = stdin === process.stdin;

    const cleanup = (): void => {
      stdin.off("end", onCloseRequested);
      stdin.off("close", onCloseRequested);
      if (isProcessStdio) {
        process.off("SIGINT", onCloseRequested);
        process.off("SIGTERM", onCloseRequested);
      }
    };

    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err !== undefined) reject(err);
      else resolve();
    };

    const shutdown = (): Promise<void> => {
      if (closing !== null) return closing;
      closing = (async () => {
        try {
          await drain();
        } catch {
          // Tool-call failures are reported to the client or handled cleanly.
        }
        try {
          await server.close();
        } catch (error) {
          deps.stderr(`MCP close error: ${describeError(error)}`);
        }
      })();
      return closing;
    };

    const onCloseRequested = (): void => {
      void shutdown().then(() => finish(), finish);
    };

    server.server.onclose = () => {
      finish();
    };
    server.server.onerror = (error) => {
      deps.stderr(`MCP error: ${describeError(error)}`);
    };

    stdin.once("end", onCloseRequested);
    stdin.once("close", onCloseRequested);
    if (isProcessStdio) {
      process.once("SIGINT", onCloseRequested);
      process.once("SIGTERM", onCloseRequested);
    }

    server.connect(transport).then(
      () => {
        if (stdin.readableEnded || stdin.destroyed) {
          onCloseRequested();
        }
      },
      (error) => {
        cleanup();
        void server.close().catch(() => undefined).finally(() => finish(error));
      },
    );
  });
}
