import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTournamentState, type OpRound, type TournamentState } from "@simpletab/core/ops";
import type { BallotSubmission, Debate, DebateSide, Team } from "@simpletab/core/types";
import { PairingStore } from "../../host/src/node/device/pairing-store";
import { HostEngine } from "../../host/src/node/engine/engine";
import { HostServiceImpl } from "../../host/src/node/host-service";
import { createMcpServer } from "./mcp";
import { defaultContext, run } from "./run";

function removeTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EPERM") return;
    throw error;
  }
}

function makeLargeBpState(teamCount = 108): TournamentState {
  const tournamentId = "t-mcp-e2e";
  const teams: Team[] = Array.from({ length: teamCount }, (_, i) => {
    const n = i + 1;
    return {
      id: `team-${n}`,
      tournamentId,
      name: `University ${n}`,
      shortName: `U${n}`,
      privatePasscode: `SECRET_TEAM_PASSCODE_${n}`,
      breakCategories: ["bc-open"],
      speakerCategories: [],
      speakers: [
        { id: `spk-${n}-1`, name: `Speaker ${n}A`, privatePasscode: `SECRET_SPK_${n}_1` },
        { id: `spk-${n}-2`, name: `Speaker ${n}B` },
      ],
    };
  });

  const rounds: OpRound[] = [
    {
      id: "r-1",
      tournamentId,
      seq: 1,
      name: "Round 1",
      abbreviation: "R1",
      stage: "preliminary",
      drawType: "random",
      drawStatus: "none",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      createdAt: "2026-11-24T00:00:00.000Z",
    },
    {
      id: "r-2",
      tournamentId,
      seq: 2,
      name: "Round 2",
      abbreviation: "R2",
      stage: "preliminary",
      drawType: "random",
      drawStatus: "draft",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      createdAt: "2026-11-24T01:00:00.000Z",
    },
    {
      id: "r-f",
      tournamentId,
      seq: 3,
      name: "Grand Final",
      abbreviation: "GF",
      stage: "elimination",
      drawType: "elimination",
      drawStatus: "none",
      adjudicatorsRevealed: false,
      feedbackWeight: 1,
      silent: false,
      motionsReleased: false,
      resultsReleased: false,
      completed: false,
      createdAt: "2026-11-24T02:00:00.000Z",
    },
  ];

  const adjudicators = Array.from({ length: 40 }, (_, i) => ({
    id: `adj-${i + 1}`,
    tournamentId,
    name: `Adjudicator ${i + 1}`,
    baseScore: 10 - (i % 5),
    trainee: false,
    independent: false,
    conflicts: [],
  }));

  const venues = Array.from({ length: 30 }, (_, i) => ({
    id: `venue-${i + 1}`,
    tournamentId,
    name: `Room ${101 + i}`,
    priority: 30 - i,
  }));

  return createTournamentState(
    {
      id: tournamentId,
      name: "MCP E2E Open",
      shortName: "MEO",
      slug: "mcp-e2e-open",
      format: "bp",
      active: true,
      ownerId: "host-owner",
      admins: { "host-owner": true },
      preferences: {
        teamsInDebate: 4,
        substantiveSpeakers: 2,
        replyScoresEnabled: false,
        minSpeakerScore: 50,
        maxSpeakerScore: 100,
        stepSpeakerScore: 1,
        minReplyScore: 25,
        maxReplyScore: 50,
        drawRule: "power_paired",
        sideAllocationRule: "balanced",
        ballotDoubleEntry: false,
        publicDraw: true,
        publicResults: true,
        publicStandings: true,
        publicMotions: true,
        feedbackEnabled: false,
        feedbackMinScore: 1,
        feedbackMaxScore: 5,
      },
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
    },
    {
      rounds,
      teams,
      adjudicators,
      venues,
      breakCategories: [
        {
          id: "bc-open",
          tournamentId,
          name: "Open",
          slug: "open",
          seq: 1,
          breakSize: 4,
          reserveSize: 2,
          isGeneral: true,
          priority: 1,
          qualificationRule: "standard",
        },
      ],
    },
  );
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = (result as { content: Array<{ type: string; text?: string }> }).content;
  expect(content).toHaveLength(1);
  return content[0]!.text!;
}

function jsonOf(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  expect((result as { isError?: boolean }).isError).not.toBe(true);
  return JSON.parse(textOf(result)) as Record<string, unknown>;
}

describe("simpletab MCP end to end", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
    cleanups.push(() => removeTempDir(dir));
    return dir;
  }

  async function seedAndStartHost(): Promise<{ host: HostServiceImpl; address: string }> {
    const dir = tempDir("simpletab-mcp-e2e-host-");
    const dbPath = path.join(dir, "mcp-test.simpletab.db");
    const seed = HostEngine.open(dbPath, { initialState: makeLargeBpState(108) });
    await seed.close();

    const host = new HostServiceImpl();
    host.setCollabListen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => host.onStop());
    await host.openTournament(dbPath);

    // Generate & confirm round 1 so standings exist for break calculation.
    expect((await host.submit({ type: "draw.generate", payload: { roundId: "r-1", seed: 101 } })).ok).toBe(true);
    expect((await host.submit({ type: "allocation.auto", payload: { roundId: "r-1", panelSize: 1 } })).ok).toBe(true);
    expect((await host.submit({ type: "draw.release", payload: { roundId: "r-1" } })).ok).toBe(true);
    const afterR1 = await host.getState();
    const teamById = new Map(afterR1!.teams.map((t) => [t.id, t]));
    const r1Debates = afterR1!.debates.filter((d) => d.roundId === "r-1");
    for (const [idx, debate] of r1Debates.entries()) {
      const sideConfigs: Array<{ side: DebateSide; rank: number; points: number; s1: number; s2: number }> = [
        { side: "OG", rank: 1, points: 3, s1: 95 - idx, s2: 94 - idx },
        { side: "OO", rank: 2, points: 2, s1: 67, s2: 66 },
        { side: "CG", rank: 3, points: 1, s1: 64, s2: 63 },
        { side: "CO", rank: 4, points: 0, s1: 60, s2: 59 },
      ];
      const speakerScores: Record<string, Array<{ speakerId: string; speakerName: string; position: number; score: number }>> = {};
      const teamScores: Record<string, { side: DebateSide; teamId: string; points: number; totalSpeakerScore: number; rank: number }> = {};
      for (const cfg of sideConfigs) {
        const teamId = debate.teams[cfg.side]!.teamId;
        const team = teamById.get(teamId)!;
        speakerScores[cfg.side] = [
          { speakerId: team.speakers[0]!.id, speakerName: team.speakers[0]!.name, position: 1, score: cfg.s1 },
          { speakerId: team.speakers[1]!.id, speakerName: team.speakers[1]!.name, position: 2, score: cfg.s2 },
        ];
        teamScores[cfg.side] = {
          side: cfg.side,
          teamId,
          points: cfg.points,
          totalSpeakerScore: cfg.s1 + cfg.s2,
          rank: cfg.rank,
        };
      }
      const ballot = {
        id: `b-r1-${debate.id}`,
        tournamentId: afterR1!.tournament.id,
        roundId: "r-1",
        debateId: debate.id,
        version: 1,
        confirmed: true,
        discarded: false,
        submitterType: "tabroom",
        timestamp: "2026-11-24T10:00:00.000Z",
        speakerScores,
        teamScores,
      } as unknown as BallotSubmission;
      expect((await host.submit({ type: "ballot.enter", payload: { ballot } })).ok).toBe(true);
    }
    expect((await host.submit({ type: "round.set_completion", payload: { roundId: "r-1", completed: true } })).ok).toBe(true);

    // Generate & allocate round 2 (kept in draft so teams and panels can be swapped cleanly).
    expect((await host.submit({ type: "draw.generate", payload: { roundId: "r-2", seed: 303 } })).ok).toBe(true);
    expect((await host.submit({ type: "allocation.auto", payload: { roundId: "r-2", panelSize: 1 } })).ok).toBe(true);

    const devices = await host.setDevicesEnabled(true);
    expect(devices.running).toBe(true);
    return { host, address: `127.0.0.1:${devices.port}` };
  }

  async function pairCli(host: HostServiceImpl, roleId: string, address: string, dir: string, name: string): Promise<void> {
    const base = defaultContext();
    const err: string[] = [];
    const { code } = await host.issuePairingCode(roleId);
    const pairing = run(["pair", address, code, "--name", name, "--dir", dir, "--timeout", "10"], {
      ...base,
      stdout: () => {},
      stderr: (text) => err.push(text),
    });
    await vi.waitFor(
      async () => expect((await host.getDevicesStatus()).pendingJoins).toHaveLength(1),
      { timeout: 10_000, interval: 50 },
    );
    const join = (await host.getDevicesStatus()).pendingJoins[0]!;
    await vi.waitFor(() => expect(err.join("\n")).toContain(join.words.join(" ")));
    await host.approveJoin(join.joinId);
    expect(await pairing).toBe(0);
  }

  async function connectMcp(dir: string) {
    const base = defaultContext();
    let active = 0;
    let maxActive = 0;
    const server = createMcpServer({
      store: new PairingStore(dir),
      openRemote: (pairing, hooks) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const remote = base.openRemote(pairing, hooks);
        let stopped = false;
        return {
          start: () => remote.start(),
          stop: () => {
            if (!stopped) {
              stopped = true;
              active -= 1;
            }
            remote.stop();
          },
          isConnected: () => remote.isConnected(),
          getState: () => remote.getState(),
          status: () => remote.status(),
          submit: (op) => remote.submit(op),
        };
      },
      timeoutSeconds: 10,
      stderr: () => {},
    });
    const client = new Client({ name: "e2e-mcp-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanups.push(async () => {
      await client.close();
      await server.close();
    });
    return { client, getMaxActive: () => maxActive };
  }

  it("enforces pairing & role rules, reads paged state with versions, proposes across the original 5 categories, handles stale expect, and serializes parallel calls", async () => {
    const { host, address } = await seedAndStartHost();

    // 1. Not paired
    const unpairedDir = tempDir("simpletab-mcp-e2e-unpaired-");
    const unpaired = await connectMcp(unpairedDir);
    const unpairedRes = await unpaired.client.callTool({ name: "simpletab_status", arguments: {} });
    expect(unpairedRes.isError).toBe(true);
    expect(textOf(unpairedRes)).toContain("simpletab pair");

    // 2. Wrong role refused (human tab_director role)
    const directorDir = tempDir("simpletab-mcp-e2e-director-");
    await pairCli(host, "tab_director", address, directorDir, "Director");
    const director = await connectMcp(directorDir);
    const wrongRole = await director.client.callTool({ name: "simpletab_status", arguments: {} });
    expect(wrongRole.isError).toBe(true);
    expect(textOf(wrongRole)).toContain("human role");
    expect(textOf(wrongRole)).toContain("AI role");

    // 3. Pair as AI
    const aiDir = tempDir("simpletab-mcp-e2e-ai-");
    await pairCli(host, "ai", address, aiDir, "AI agent");
    const ai = await connectMcp(aiDir);

    const status = jsonOf(await ai.client.callTool({ name: "simpletab_status", arguments: {} }));
    expect(status).toMatchObject({
      connected: true,
      role: { id: "ai", proposalsOnly: true },
      tournament: { slug: "mcp-e2e-open" },
      pendingProposals: 0,
    });
    expect(textOf(await ai.client.callTool({ name: "simpletab_status", arguments: {} }))).not.toContain("keyPem");

    // 4. Read with versions & paging (108 teams -> 100 then 8)
    const page1 = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "teams" } }));
    expect(page1).toMatchObject({ area: "teams", total: 108, offset: 0, limit: 100, hasMore: true, nextOffset: 100 });
    expect((page1["items"] as unknown[]).length).toBe(100);
    expect(Object.keys(page1["versions"] as Record<string, number>).length).toBe(100);
    expect(JSON.stringify(page1)).not.toContain("SECRET_TEAM_PASSCODE");

    const page2 = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "teams", offset: 100 } }));
    expect(page2).toMatchObject({ area: "teams", total: 108, offset: 100, hasMore: false });
    expect((page2["items"] as unknown[]).length).toBe(8);
    expect(Object.keys(page2["versions"] as Record<string, number>).length).toBe(8);

    // Read draw for round 2 with versions
    const drawR2 = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "draw", round: "r-2" } }));
    const debatesR2 = drawR2["items"] as Debate[];
    const debateVersions = drawR2["versions"] as Record<string, number>;
    expect(debatesR2.length).toBeGreaterThan(2);
    const debateA = debatesR2[0]!;
    const debateB = debatesR2[1]!;
    const debateC = debatesR2[2]!;
    expect(typeof debateVersions[`debate:${debateA.id}`]).toBe("number");

    // 5. Person-only type refused locally
    const forbidden = await ai.client.callTool({
      name: "simpletab_propose_change",
      arguments: { type: "roles.update", payload: {} },
    });
    expect(forbidden.isError).toBe(true);
    expect(textOf(forbidden)).toContain("release.set_gate");

    // 6. Propose examples from the original categories -> person accepts -> state changed
    async function inspectExample(type: string): Promise<Record<string, unknown>> {
      const info = jsonOf(await ai.client.callTool({ name: "simpletab_change_types", arguments: { type } }));
      return info["example"] as Record<string, unknown>;
    }

    async function proposeAndAccept(
      type: string,
      payload: Record<string, unknown>,
      expectMap?: Record<string, number>,
    ): Promise<void> {
      const res = jsonOf(
        await ai.client.callTool({
          name: "simpletab_propose_change",
          arguments: { type, payload, ...(expectMap ? { expect: expectMap } : {}) },
        }),
      );
      const proposalId = res["proposalId"] as string;
      expect(proposalId).toMatch(/^proposal-/);
      expect(res["message"]).toContain("Proposals page");
      const accepted = await host.submit({ type: "proposal.accept", payload: { proposalId } });
      expect(accepted, `${type} accept: ${accepted.ok ? "" : accepted.errors.join("; ")}`).toMatchObject({ ok: true });
    }

    // 6a. draw: draw.swap_teams
    const swapExample = await inspectExample("draw.swap_teams");
    expect(swapExample).toHaveProperty("slotA");
    await proposeAndAccept(
      "draw.swap_teams",
      {
        slotA: { debateId: debateA.id, side: "OG" },
        slotB: { debateId: debateB.id, side: "CO" },
      },
      {
        [`debate:${debateA.id}`]: debateVersions[`debate:${debateA.id}`]!,
        [`debate:${debateB.id}`]: debateVersions[`debate:${debateB.id}`]!,
      },
    );

    // 6b. allocation: allocation.swap_rooms (re-read debate versions after draw.swap_teams bumped them!)
    const drawAfterSwap = jsonOf(await ai.client.callTool({
      name: "simpletab_read",
      arguments: { area: "draw", ids: [debateA.id, debateB.id] },
    }));
    const freshDebateVersions = drawAfterSwap["versions"] as Record<string, number>;
    const allocExample = await inspectExample("allocation.swap_rooms");
    expect(allocExample).toHaveProperty("debateIdA");
    await proposeAndAccept(
      "allocation.swap_rooms",
      { debateIdA: debateA.id, debateIdB: debateB.id },
      {
        [`debate:${debateA.id}`]: freshDebateVersions[`debate:${debateA.id}`]!,
        [`debate:${debateB.id}`]: freshDebateVersions[`debate:${debateB.id}`]!,
      },
    );

    // 6c. ballot: ballot.enter on debateC
    const ballotTemplate = (await inspectExample("ballot.enter"))["ballot"] as Record<string, unknown>;
    const stateBeforeBallot = await host.getState();
    const targetC = stateBeforeBallot!.debates.find((d) => d.id === debateC.id)!;
    const teamById = new Map(stateBeforeBallot!.teams.map((t) => [t.id, t]));
    const scoresBySide = (side: "OG" | "OO" | "CG" | "CO", baseScore: number) => {
      const team = teamById.get(targetC.teams[side]!.teamId)!;
      return [
        { speakerId: team.speakers[0]!.id, speakerName: team.speakers[0]!.name, position: 1, score: baseScore },
        { speakerId: team.speakers[1]!.id, speakerName: team.speakers[1]!.name, position: 2, score: baseScore - 1 },
      ];
    };
    const teamScore = (side: "OG" | "OO" | "CG" | "CO", points: number, rank: number, total: number) => ({
      side,
      teamId: targetC.teams[side]!.teamId,
      points,
      totalSpeakerScore: total,
      rank,
    });
    const ballotId = `ballot-${debateC.id}-v1`;
    await proposeAndAccept(
      "ballot.enter",
      {
        ballot: {
          ...ballotTemplate,
          id: ballotId,
          tournamentId: stateBeforeBallot!.tournament.id,
          roundId: "r-2",
          debateId: debateC.id,
          version: 1,
          confirmed: true,
          speakerScores: {
            OG: scoresBySide("OG", 78),
            OO: scoresBySide("OO", 76),
            CG: scoresBySide("CG", 74),
            CO: scoresBySide("CO", 72),
          },
          teamScores: {
            OG: teamScore("OG", 3, 1, 155),
            OO: teamScore("OO", 2, 2, 151),
            CG: teamScore("CG", 1, 3, 147),
            CO: teamScore("CO", 0, 4, 143),
          },
        },
      },
      { [`debate:${debateC.id}`]: debateVersions[`debate:${debateC.id}`]! },
    );

    // 6d. break: break.compute
    const breakRead = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "break" } }));
    const tournamentRead = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "tournament" } }));
    const breakVersion = (breakRead["versions"] as Record<string, number>)["breakCategory:bc-open"]!;
    const tourneyKey = `tournament:${stateBeforeBallot!.tournament.id}`;
    const tourneyVersion = (tournamentRead["versions"] as Record<string, number>)[tourneyKey]!;
    const breakExample = await inspectExample("break.compute");
    await proposeAndAccept(
      "break.compute",
      {
        categoryId: breakExample["categoryId"] as string,
        override: { reason: "Provisional break with round 2 in progress" },
      },
      { [tourneyKey]: tourneyVersion, "breakCategory:bc-open": breakVersion },
    );

    // 6e. releases: release.set_gate
    const releaseExample = await inspectExample("release.set_gate");
    const tourneyBeforeRelease = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "tournament" } }));
    const releaseExpectVersion = (tourneyBeforeRelease["versions"] as Record<string, number>)[tourneyKey]!;
    await proposeAndAccept(
      "release.set_gate",
      releaseExample,
      { [tourneyKey]: releaseExpectVersion },
    );

    // Verify all 5 accepted changes actually modified host state
    const afterAll = (await host.getState())!;
    const newA = afterAll.debates.find((d) => d.id === debateA.id)!;
    const newB = afterAll.debates.find((d) => d.id === debateB.id)!;
    expect(newA.teams.OG?.teamId).toBe(debateB.teams.CO?.teamId);
    expect(newB.teams.CO?.teamId).toBe(debateA.teams.OG?.teamId);
    expect(newA.adjudicators.chairId).toBe(debateB.adjudicators.chairId);
    expect(newB.adjudicators.chairId).toBe(debateA.adjudicators.chairId);
    expect(afterAll.ballots.find((b) => b.id === ballotId)).toMatchObject({ confirmed: true, discarded: false });
    expect(afterAll.breakCategories[0]!.generatedBreak?.breakingTeamIds).toHaveLength(4);
    expect(afterAll.tournament.preferences.releaseTeamTab).toBe(true);

    // 7. Stale expect refused on accept -> reject -> visible via simpletab_proposals
    const staleTourney = jsonOf(await ai.client.callTool({ name: "simpletab_read", arguments: { area: "tournament" } }));
    const staleVer = (staleTourney["versions"] as Record<string, number>)[tourneyKey]!;
    const staleProp = jsonOf(
      await ai.client.callTool({
        name: "simpletab_propose_change",
        arguments: {
          type: "release.set_gate",
          payload: { gate: "tab_speaker", released: true },
          expect: { [tourneyKey]: staleVer },
        },
      }),
    );
    const staleId = staleProp["proposalId"] as string;
    expect((await host.submit({ type: "release.set_gate", payload: { gate: "tab_motions", released: true } })).ok).toBe(true);
    const conflict = await host.submit({ type: "proposal.accept", payload: { proposalId: staleId } });
    expect(conflict).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect((await host.submit({ type: "proposal.reject", payload: { proposalId: staleId, reason: "Outdated version" } })).ok).toBe(true);

    const listedAll = jsonOf(await ai.client.callTool({ name: "simpletab_proposals", arguments: { all: true } })) as unknown as Array<Record<string, unknown>>;
    expect(listedAll.find((p) => p["id"] === staleId)).toMatchObject({
      status: "rejected",
      reason: "Outdated version",
    });

    // 8. Parallel calls serialized against the real host (one connection at a time)
    const parallel = await Promise.all([
      ai.client.callTool({ name: "simpletab_status", arguments: {} }),
      ai.client.callTool({ name: "simpletab_read", arguments: { area: "teams", limit: 5 } }),
      ai.client.callTool({ name: "simpletab_read", arguments: { area: "draw", round: "r-2" } }),
      ai.client.callTool({ name: "simpletab_proposals", arguments: {} }),
    ]);
    for (const res of parallel) expect(res.isError).not.toBe(true);
    expect(ai.getMaxActive()).toBe(1);
  }, 120_000);
});
