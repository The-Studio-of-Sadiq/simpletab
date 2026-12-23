import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { OpRequest, ProposalRecord } from "@simpletab/core/ops";
import type { Role } from "@simpletab/core/permissions";
import type { Team } from "@simpletab/core/types";
import type {
  DeviceModeStatus,
  ProjectedState,
  SubmitResult,
} from "../../host/src/common/host-protocol";
import type { HostIdentity } from "../../host/src/common/collab-protocol";
import type { StoredPairing } from "../../host/src/node/device/pairing-store";
import { makeState } from "../../host/src/node/publish/publish-test-fixtures";
import { CHANGE_CATALOG } from "./change-catalog";
import { createMcpServer, MCP_SERVER_INSTRUCTIONS, serveMcpStdio } from "./mcp";
import { defaultContext, run, type PairingStoreLike } from "./run";
import type { RemoteHooks, RemoteLike } from "./session";

const FINGERPRINT = "a".repeat(64);
const HOST: HostIdentity = { hostNumber: 1, hostId: "host-1", hostRank: 1, certFingerprint: FINGERPRINT };
const AI_ROLE: Role = { id: "ai", name: "AI", permissions: [], proposalsOnly: true };
const HUMAN_ROLE: Role = { id: "tab_director", name: "Tab director", permissions: [] };

function pairingFor(role: Role): StoredPairing {
  return {
    version: 1,
    url: "wss://127.0.0.1:47820",
    deviceId: "dev-1",
    deviceName: "Test MCP",
    role,
    hostFingerprint: FINGERPRINT,
    host: HOST,
    certificate: { certPem: "SECRET_CERT_PEM", keyPem: "SECRET_KEY_PEM", fingerprint: FINGERPRINT },
    pairedAt: "2026-11-25T09:00:00.000Z",
  };
}

function stateWith(overrides: Partial<ProjectedState> = {}): ProjectedState {
  const base = makeState({ releaseResults: true });
  return {
    ...base,
    seq: 12,
    roleId: "ai",
    versions: {
      [`tournament:${base.tournament.id}`]: 5,
      "round:r-1": 2,
      "team:team-og": 3,
      "team:team-oo": 4,
      "debate:d-1": 6,
      "ballot:b-1": 7,
      "adjudicator:adj-chair": 8,
    },
    proposals: [],
    ...overrides,
  };
}

function proposal(id: string, status: ProposalRecord["status"], createdAt: string, reason?: string): ProposalRecord {
  return {
    id,
    op: { type: "release.set_gate", payload: { gate: "tab_team", released: true } },
    proposedBy: { ref: "device:dev-1", type: "ai", role: AI_ROLE, isHostOwner: false },
    createdAt,
    status,
    ...(status !== "pending" ? { resolvedBy: "host-owner" } : {}),
    ...(reason !== undefined ? { reason } : {}),
  };
}

class FakeRemote implements RemoteLike {
  readonly submitted: OpRequest[] = [];
  stopped = false;
  nextResult: SubmitResult = { ok: true, seq: 13, writes: ["proposal:proposal-1"], committedPayload: { id: "proposal-1" } };

  constructor(
    private readonly state: ProjectedState,
    readonly hooks: RemoteHooks,
    private readonly connected: boolean,
    private readonly delayMs = 0,
  ) {}

  start(): void {}
  stop(): void { this.stopped = true; }
  isConnected(): boolean { return this.connected; }
  getState(): ProjectedState | null { return this.state; }
  status(): DeviceModeStatus {
    return {
      connection: this.connected ? "connected" : "connecting",
      deviceId: "dev-1",
      hostAddress: "127.0.0.1:47820",
      deviceName: "Test MCP",
      roleId: this.state.roleId,
      roleName: "AI",
      queued: [],
      rejected: [],
      presence: [],
    };
  }
  async submit(op: OpRequest): Promise<SubmitResult> {
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    this.submitted.push(op);
    return this.nextResult;
  }
}

interface McpHarnessOptions {
  paired?: boolean;
  role?: Role;
  state?: ProjectedState;
  connected?: boolean;
  result?: SubmitResult;
  removeImmediately?: boolean;
  removeDuringSubmit?: boolean;
  timeoutSeconds?: number;
  submitDelayMs?: number;
}

async function setupMcp(options: McpHarnessOptions = {}) {
  let stored: StoredPairing | undefined =
    options.paired === false ? undefined : pairingFor(options.role ?? AI_ROLE);
  const state = options.state ?? stateWith();
  const stderr: string[] = [];
  const remotes: FakeRemote[] = [];
  let active = 0;
  let maxActive = 0;

  const store: PairingStoreLike = {
    directory: "/fake/mcp",
    load: vi.fn(() => stored),
    save: vi.fn((value) => { stored = value; }),
    clear: vi.fn(() => { stored = undefined; }),
  };

  const openRemote = vi.fn((_pairing: StoredPairing, hooks: RemoteHooks) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    const base = new FakeRemote(state, hooks, options.connected ?? true, options.submitDelayMs ?? 0);
    const wrapped: RemoteLike = {
      start: () => base.start(),
      stop: () => {
        if (!base.stopped) active -= 1;
        base.stop();
      },
      isConnected: () => base.isConnected(),
      getState: () => base.getState(),
      status: () => base.status(),
      submit: async (op) => {
        const res = await base.submit(op);
        if (options.removeDuringSubmit) hooks.onRemoved?.();
        return res;
      },
    };
    if (options.result !== undefined) base.nextResult = options.result;
    if (options.removeImmediately) hooks.onRemoved?.();
    remotes.push(base);
    return wrapped;
  });

  const server = createMcpServer({
    store,
    openRemote,
    timeoutSeconds: options.timeoutSeconds ?? 1,
    stderr: (text) => stderr.push(text),
  });
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    client,
    server,
    store,
    stderr,
    remotes,
    openRemote,
    setPairing(next: StoredPairing | undefined) { stored = next; },
    get pairing() { return stored; },
    get maxActive() { return maxActive; },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = (result as { content: Array<{ type: string; text?: string }> }).content;
  expect(content).toHaveLength(1);
  expect(content[0]!.type).toBe("text");
  return content[0]!.text!;
}

function jsonOf(result: Awaited<ReturnType<Client["callTool"]>>): unknown {
  expect((result as { isError?: boolean }).isError).not.toBe(true);
  return JSON.parse(textOf(result)) as unknown;
}

describe("MCP server (unit tests with InMemoryTransport)", () => {
  it("exposes instructions, the five tools with truthful annotations, and no accept/reject/undo tools", async () => {
    const h = await setupMcp();
    try {
      expect(h.client.getInstructions()).toBe(MCP_SERVER_INSTRUCTIONS);
      const { tools } = await h.client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        "simpletab_change_types",
        "simpletab_proposals",
        "simpletab_propose_change",
        "simpletab_read",
        "simpletab_status",
      ]);

      const byName = new Map(tools.map((t) => [t.name, t]));
      for (const ro of ["simpletab_status", "simpletab_read", "simpletab_change_types", "simpletab_proposals"]) {
        expect(byName.get(ro)!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      }
      expect(byName.get("simpletab_propose_change")!.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
    } finally {
      await h.close();
    }
  });

  it("returns status without exposing secrets or fingerprints", async () => {
    const state = stateWith({
      proposals: [
        proposal("p-1", "pending", "2026-11-25T09:00:00.000Z"),
        proposal("p-2", "accepted", "2026-11-25T08:00:00.000Z"),
      ],
    });
    const h = await setupMcp({ state });
    try {
      const res = await h.client.callTool({ name: "simpletab_status", arguments: {} });
      expect(jsonOf(res)).toEqual({
        url: "wss://127.0.0.1:47820",
        deviceName: "Test MCP",
        role: { id: "ai", name: "AI", proposalsOnly: true },
        connected: true,
        seq: 12,
        tournament: { name: "Publish Test Open", slug: "publish-test" },
        pendingProposals: 1,
      });
      const raw = textOf(res);
      expect(raw).not.toContain("SECRET_KEY_PEM");
      expect(raw).not.toContain("SECRET_CERT_PEM");
      expect(raw).not.toContain(FINGERPRINT);
      expect(h.remotes[0]!.stopped).toBe(true);
    } finally {
      await h.close();
    }
  });

  it("reads array areas with matching versions, round/ids filters, paging, and non-array objects", async () => {
    const base = stateWith();
    const manyTeams: Team[] = Array.from({ length: 125 }, (_, i) => ({
      id: `team-${i + 1}`,
      tournamentId: base.tournament.id,
      name: `Team ${i + 1}`,
      breakCategories: [],
      speakerCategories: [],
      speakers: [],
    }));
    const versions: Record<string, number> = {
      ...base.versions,
      ...Object.fromEntries(manyTeams.map((team, idx) => [`team:${team.id}`, idx + 10])),
    };
    const otherDebate = { ...base.debates[0]!, id: "d-2", roundId: "r-2", roundSeq: 2 };
    const state = stateWith({
      teams: manyTeams,
      debates: [...base.debates, otherDebate],
      versions: { ...versions, "debate:d-2": 99 },
    });

    const h = await setupMcp({ state });
    try {
      // Default limit 100
      const page1 = jsonOf(
        await h.client.callTool({ name: "simpletab_read", arguments: { area: "teams" } }),
      ) as Record<string, unknown>;
      expect(page1).toMatchObject({
        seq: 12,
        area: "teams",
        total: 125,
        offset: 0,
        limit: 100,
        hasMore: true,
        nextOffset: 100,
      });
      expect(page1["note"]).toContain("125");
      expect((page1["items"] as unknown[]).length).toBe(100);
      expect(Object.keys(page1["versions"] as Record<string, number>).length).toBe(100);
      expect((page1["versions"] as Record<string, number>)["team:team-1"]).toBe(10);
      expect((page1["versions"] as Record<string, number>)["team:team-101"]).toBeUndefined();
      expect((page1["versions"] as Record<string, number>)["debate:d-1"]).toBeUndefined();

      // Second page
      const page2 = jsonOf(
        await h.client.callTool({ name: "simpletab_read", arguments: { area: "teams", offset: 100 } }),
      ) as Record<string, unknown>;
      expect(page2).toMatchObject({ total: 125, offset: 100, hasMore: false });
      expect((page2["items"] as unknown[]).length).toBe(25);
      expect(Object.keys(page2["versions"] as Record<string, number>).length).toBe(25);
      expect((page2["versions"] as Record<string, number>)["team:team-125"]).toBe(134);

      // ids filter
      const byIds = jsonOf(
        await h.client.callTool({ name: "simpletab_read", arguments: { area: "teams", ids: ["team-5", "team-120"] } }),
      ) as Record<string, unknown>;
      expect(byIds).toMatchObject({
        total: 2,
        versions: { "team:team-5": 14, "team:team-120": 129 },
      });

      // round filter
      const byRound = jsonOf(
        await h.client.callTool({ name: "simpletab_read", arguments: { area: "draw", round: "r-2" } }),
      ) as Record<string, unknown>;
      expect(byRound).toMatchObject({
        total: 1,
        items: [otherDebate],
        versions: { "debate:d-2": 99 },
      });

      // non-array area
      const tournament = jsonOf(
        await h.client.callTool({ name: "simpletab_read", arguments: { area: "tournament" } }),
      ) as Record<string, unknown>;
      expect(tournament).toEqual({
        seq: 12,
        area: "tournament",
        item: state.tournament,
        versions: { [`tournament:${state.tournament.id}`]: 5 },
      });
    } finally {
      await h.close();
    }
  });

  it("lists change types and returns full field details + examples for individual types", async () => {
    const h = await setupMcp();
    try {
      const list = jsonOf(
        await h.client.callTool({ name: "simpletab_change_types", arguments: {} }),
      ) as { types: Array<{ type: string; category: string; summary: string }> };
      expect(list.types).toHaveLength(CHANGE_CATALOG.length);
      expect(list.types.every((t) => t.summary.length > 0 && !t.summary.includes("\n"))).toBe(true);

      const single = jsonOf(
        await h.client.callTool({ name: "simpletab_change_types", arguments: { type: "draw.swap_teams" } }),
      ) as Record<string, unknown>;
      expect(single).toMatchObject({
        type: "draw.swap_teams",
        category: "draw",
        example: { slotA: expect.any(Object), slotB: expect.any(Object) },
      });
      expect(Array.isArray(single["fields"])).toBe(true);

      const excluded = await h.client.callTool({
        name: "simpletab_change_types",
        arguments: { type: "draw.restore" },
      });
      expect(excluded.isError).toBe(true);
      expect(textOf(excluded)).toContain("excluded");
      expect(textOf(excluded)).toContain("draw.swap_teams");
      expect(h.openRemote).not.toHaveBeenCalled();
    } finally {
      await h.close();
    }
  });

  it("proposes valid changes with expect, rejects invalid types locally, and handles host refusals and QUEUED", async () => {
    const h = await setupMcp();
    try {
      const proposed = await h.client.callTool({
        name: "simpletab_propose_change",
        arguments: {
          type: "release.set_gate",
          payload: { gate: "tab_team", released: true },
          expect: { "tournament:t-publish": 5 },
        },
      });
      expect(jsonOf(proposed)).toMatchObject({
        ok: true,
        proposalId: "proposal-1",
        seq: 13,
        type: "release.set_gate",
        status: "pending",
      });
      expect(textOf(proposed)).toContain("Proposals page");
      expect(h.remotes[0]!.submitted).toEqual([
        {
          type: "release.set_gate",
          payload: { gate: "tab_team", released: true },
          expectedVersions: { "tournament:t-publish": 5 },
        },
      ]);

      // Invalid/forbidden type does not connect to host
      const callsBefore = h.openRemote.mock.calls.length;
      const badType = await h.client.callTool({
        name: "simpletab_propose_change",
        arguments: { type: "roles.update", payload: {} },
      });
      expect(badType.isError).toBe(true);
      expect(textOf(badType)).toContain("release.set_gate");
      expect(h.openRemote.mock.calls.length).toBe(callsBefore);

      // Invalid expect key format does not connect
      const badExpect = await h.client.callTool({
        name: "simpletab_propose_change",
        arguments: { type: "release.set_gate", payload: { gate: "tab_team", released: true }, expect: { badkey: 1 } },
      });
      expect(badExpect.isError).toBe(true);
      expect(h.openRemote.mock.calls.length).toBe(callsBefore);
    } finally {
      await h.close();
    }

    const queued = await setupMcp({
      result: { ok: false, code: "QUEUED", errors: ["Host out of reach"] },
    });
    try {
      const res = await queued.client.callTool({
        name: "simpletab_propose_change",
        arguments: { type: "release.set_gate", payload: { gate: "tab_team", released: true } },
      });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("NOT sent");
      expect(queued.remotes[0]!.stopped).toBe(true);
    } finally {
      await queued.close();
    }

    const refused = await setupMcp({
      result: { ok: false, code: "INVALID", errors: ["Round r-99 does not exist."] },
    });
    try {
      const res = await refused.client.callTool({
        name: "simpletab_propose_change",
        arguments: { type: "draw.lock", payload: { roundId: "r-99" } },
      });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("Round r-99 does not exist.");
    } finally {
      await refused.close();
    }
  });

  it("lists proposals pending oldest-first and all proposals with resolution details", async () => {
    const state = stateWith({
      proposals: [
        proposal("p-2", "pending", "2026-11-25T10:00:00.000Z"),
        proposal("p-0", "rejected", "2026-11-25T08:00:00.000Z", "Wait"),
        proposal("p-1", "pending", "2026-11-25T09:00:00.000Z"),
      ],
    });
    const h = await setupMcp({ state });
    try {
      const pending = jsonOf(
        await h.client.callTool({ name: "simpletab_proposals", arguments: {} }),
      ) as Array<{ id: string }>;
      expect(pending.map((p) => p.id)).toEqual(["p-1", "p-2"]);

      const all = jsonOf(
        await h.client.callTool({ name: "simpletab_proposals", arguments: { all: true } }),
      ) as Array<{ id: string; status: string; reason?: string }>;
      expect(all.map((p) => p.id)).toEqual(["p-0", "p-1", "p-2"]);
      expect(all[0]).toMatchObject({ status: "rejected", reason: "Wait" });
    } finally {
      await h.close();
    }
  });

  it("starts unpaired, returns clear pairing instructions, and picks up pairing once paired", async () => {
    const h = await setupMcp({ paired: false });
    try {
      for (const [name, args] of [
        ["simpletab_status", {}],
        ["simpletab_read", { area: "teams" }],
        ["simpletab_propose_change", { type: "release.set_gate", payload: { gate: "tab_team", released: true } }],
        ["simpletab_proposals", {}],
      ] as const) {
        const res = await h.client.callTool({ name, arguments: args });
        expect(res.isError).toBe(true);
        expect(textOf(res)).toContain("simpletab pair");
      }
      expect(h.openRemote).not.toHaveBeenCalled();

      // Now pair while MCP server is running: next call works immediately.
      h.setPairing(pairingFor(AI_ROLE));
      const status = await h.client.callTool({ name: "simpletab_status", arguments: {} });
      expect(jsonOf(status)).toMatchObject({ connected: true, role: { id: "ai" } });
    } finally {
      await h.close();
    }
  });

  it("refuses every tool when paired with a human role", async () => {
    const h = await setupMcp({ role: HUMAN_ROLE });
    try {
      for (const [name, args] of [
        ["simpletab_status", {}],
        ["simpletab_read", { area: "teams" }],
        ["simpletab_change_types", {}],
        ["simpletab_propose_change", { type: "release.set_gate", payload: { gate: "tab_team", released: true } }],
        ["simpletab_proposals", {}],
      ] as const) {
        const res = await h.client.callTool({ name, arguments: args });
        expect(res.isError, name).toBe(true);
        expect(textOf(res), name).toContain("human role");
        expect(textOf(res), name).toContain("AI role");
      }
      expect(h.openRemote).not.toHaveBeenCalled();
    } finally {
      await h.close();
    }
  });

  it("clears the pairing when the host removed the device and reports unreachable hosts", async () => {
    const removed = await setupMcp({ removeImmediately: true });
    try {
      const res = await removed.client.callTool({ name: "simpletab_status", arguments: {} });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("removed this device");
      expect(removed.store.clear).toHaveBeenCalled();
      expect(removed.pairing).toBeUndefined();
    } finally {
      await removed.close();
    }

    const removedMidCall = await setupMcp({ removeDuringSubmit: true });
    try {
      const res = await removedMidCall.client.callTool({
        name: "simpletab_propose_change",
        arguments: { type: "release.set_gate", payload: { gate: "tab_team", released: true } },
      });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("removed this device");
      expect(removedMidCall.pairing).toBeUndefined();
    } finally {
      await removedMidCall.close();
    }

    const offline = await setupMcp({ connected: false, timeoutSeconds: 0.01 });
    try {
      const res = await offline.client.callTool({ name: "simpletab_status", arguments: {} });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("Cannot reach the host");
      expect(offline.remotes[0]!.stopped).toBe(true);
    } finally {
      await offline.close();
    }
  });

  it("serializes parallel tool calls so only one connection is open at a time", async () => {
    const h = await setupMcp({ submitDelayMs: 15 });
    try {
      const results = await Promise.all([
        h.client.callTool({
          name: "simpletab_propose_change",
          arguments: { type: "release.set_gate", payload: { gate: "tab_team", released: true } },
        }),
        h.client.callTool({ name: "simpletab_status", arguments: {} }),
        h.client.callTool({ name: "simpletab_read", arguments: { area: "teams" } }),
        h.client.callTool({
          name: "simpletab_propose_change",
          arguments: { type: "release.set_gate", payload: { gate: "tab_speaker", released: true } },
        }),
      ]);
      for (const res of results) {
        expect(res.isError).not.toBe(true);
      }
      expect(h.maxActive).toBe(1);
      expect(h.remotes.every((r) => r.stopped)).toBe(true);
    } finally {
      await h.close();
    }
  });
});

describe("MCP CLI entry and stdio lifetime", () => {
  it("handles mcp usage errors and --help cleanly without writing to stdout on errors", async () => {
    const base = defaultContext();
    for (const [argv, expectedErr] of [
      [["mcp", "extra"], "Usage:"],
      [["mcp", "--bogus"], "Unknown option --bogus."],
    ] as const) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await run([...argv], {
        ...base,
        stdout: (t) => out.push(t),
        stderr: (t) => err.push(t),
      });
      expect(code).toBe(2);
      expect(out).toEqual([]);
      expect(err.join("\n")).toContain(expectedErr);
    }

    const out: string[] = [];
    const err: string[] = [];
    const helpCode = await run(["mcp", "--help"], {
      ...base,
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
    });
    expect(helpCode).toBe(0);
    expect(out[0]).toContain("simpletab mcp");
    expect(err).toEqual([]);
  });

  it("stays alive until stdin closes and then resolves cleanly", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let settled = false;
    const store: PairingStoreLike = {
      directory: "/fake",
      load: () => undefined,
      save: () => {},
      clear: () => {},
    };
    const serving = serveMcpStdio(
      {
        store,
        openRemote: () => {
          throw new Error("Should not connect when unpaired");
        },
        timeoutSeconds: 1,
        stderr: () => {},
      },
      { stdin, stdout },
    ).then(() => {
      settled = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);

    stdin.end();
    await serving;
    expect(settled).toBe(true);
  });
});
