import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostEngine } from "../../packages/host/src/node/engine/engine";
import { HostServiceImpl } from "../../packages/host/src/node/host-service";
import { makeState } from "../../packages/host/src/node/publish/publish-test-fixtures";

const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages/cli");
const CLI_BIN = path.join(CLI_DIR, "bin", "simpletab.mjs");
const CLI_BUNDLE = path.join(CLI_DIR, "lib", "simpletab.js");

if (!existsSync(CLI_BUNDLE)) {
  execFileSync(process.execPath, [path.join(CLI_DIR, "scripts", "build.mjs")], { cwd: CLI_DIR, stdio: "inherit" });
}

describe("built simpletab MCP stdio bundle (e2e)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0).reverse()) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function tempDir(label: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), `simpletab-mcp-stdio-${label}-`));
    dirs.push(dir);
    return dir;
  }

  it("spawns the built bundle over stdio, lists the five tools, and closes cleanly", async () => {
    const dir = tempDir("client");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_BIN, "mcp", "--dir", dir],
      stderr: "pipe",
    });
    const stderrChunks: string[] = [];
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(String(chunk));
    });

    const client = new Client({ name: "e2e-stdio-client", version: "1.0.0" });
    await client.connect(transport);

    try {
      expect(client.getInstructions()).toContain("Proposals page");
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        "simpletab_change_types",
        "simpletab_proposals",
        "simpletab_propose_change",
        "simpletab_read",
        "simpletab_status",
      ]);

      // Unpaired stdio server reports clear pairing instructions without crashing.
      const status = await client.callTool({ name: "simpletab_status", arguments: {} });
      expect(status.isError).toBe(true);
      expect((status.content as Array<{ text: string }>)[0]!.text).toContain("simpletab pair");

      const catalog = await client.callTool({ name: "simpletab_change_types", arguments: {} });
      expect(catalog.isError).not.toBe(true);
      const parsed = JSON.parse((catalog.content as Array<{ text: string }>)[0]!.text) as { types: unknown[] };
      expect(parsed.types.length).toBeGreaterThan(20);
    } finally {
      await client.close();
      await transport.close();
    }

    expect(stderrChunks.join("")).toBe("");
  }, 30_000);

  it("exits with code 0 when stdin closes", async () => {
    const dir = tempDir("exit");
    const child = spawn(process.execPath, [CLI_BIN, "mcp", "--dir", dir], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("Built MCP process did not exit after stdin closed"));
      }, 10_000);
      child.once("error", (err) => { clearTimeout(timer); reject(err); });
      child.once("close", (code) => { clearTimeout(timer); resolve(code); });
      child.stdin.end();
    });

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
  }, 30_000);

  it("proposes a team edit over MCP without exposing or erasing its private fields", async () => {
    const hostDir = tempDir("host");
    const dbPath = path.join(hostDir, "mcp-test.simpletab.db");
    const state = makeState({ releaseResults: true });
    state.teams[0] = {
      ...state.teams[0]!,
      privateUrlKey: "PRIVATE_TEAM_LINK_KEY",
      privatePasscode: "PRIVATE_TEAM_PASSCODE",
      speakerUrlKeys: ["PRIVATE_SPEAKER_LINK_KEY"],
      speakers: state.teams[0]!.speakers.map((speaker, index) =>
        index === 0 ? { ...speaker, email: "private@example.org" } : speaker,
      ),
    };
    const seed = HostEngine.open(dbPath, { initialState: state });
    await seed.close();

    const host = new HostServiceImpl();
    host.setCollabListen({ port: 0, host: "127.0.0.1" });
    await host.openTournament(dbPath);
    const devices = await host.setDevicesEnabled(true);
    expect(devices.running).toBe(true);

    const dir = tempDir("paired-ai");
    const address = `127.0.0.1:${devices.port}`;
    const { code } = await host.issuePairingCode("ai");
    const pairing = spawn(process.execPath, [
      CLI_BIN,
      "pair",
      address,
      code,
      "--name",
      "MCP AI",
      "--dir",
      dir,
    ], { stdio: ["pipe", "pipe", "pipe"] });
    let pairingStderr = "";
    pairing.stderr.setEncoding("utf8");
    pairing.stderr.on("data", (chunk: string) => { pairingStderr += chunk; });
    const pairingExit = new Promise<void>((resolve, reject) => {
      pairing.once("error", reject);
      pairing.once("close", (exitCode) => {
        if (exitCode === 0) resolve();
        else reject(new Error(`Pairing CLI exited with ${exitCode}: ${pairingStderr}`));
      });
    });
    try {
      await vi.waitFor(async () => {
        expect((await host.getDevicesStatus()).pendingJoins).toHaveLength(1);
      }, { timeout: 10_000 });
      const join = (await host.getDevicesStatus()).pendingJoins[0]!;
      await vi.waitFor(() => expect(pairingStderr).toContain(join.words.join(" ")));
      await host.approveJoin(join.joinId);
      await pairingExit;

      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [CLI_BIN, "mcp", "--dir", dir],
        stderr: "pipe",
      });
      const client = new Client({ name: "simpletab-mcp-team-edit", version: "1.0.0" });
      await client.connect(transport);
      try {
        const read = await client.callTool({
          name: "simpletab_read",
          arguments: { area: "teams", ids: ["team-og"] },
        });
        const readText = (read.content as Array<{ text: string }>)[0]!.text;
        expect(readText).not.toContain("private@example.org");
        expect(readText).not.toContain("PRIVATE_TEAM_LINK_KEY");
        expect(readText).not.toContain("PRIVATE_TEAM_PASSCODE");
        const parsedRead = JSON.parse(readText) as {
          items: Array<Record<string, unknown>>;
          versions: Record<string, number>;
        };
        const team = parsedRead.items[0]!;
        const proposed = await client.callTool({
          name: "simpletab_propose_change",
          arguments: {
            type: "team.update",
            payload: { team: { ...team, name: "AI Renamed Team" } },
            expect: parsedRead.versions["team:team-og"] === undefined
              ? {}
              : { "team:team-og": parsedRead.versions["team:team-og"] },
          },
        });
        const proposalReply = (proposed.content as Array<{ text: string }>)[0]!.text;
        expect(proposed.isError, proposalReply).not.toBe(true);
        expect(proposalReply).not.toContain("private@example.org");
        expect(proposalReply).not.toContain("PRIVATE_TEAM_LINK_KEY");
        expect(proposalReply).not.toContain("PRIVATE_TEAM_PASSCODE");
        const proposalId = (JSON.parse(proposalReply) as { proposalId: string }).proposalId;

        const list = await client.callTool({ name: "simpletab_proposals", arguments: {} });
        const listText = (list.content as Array<{ text: string }>)[0]!.text;
        expect(listText).not.toContain("private@example.org");
        expect(listText).not.toContain("PRIVATE_TEAM_LINK_KEY");
        expect(listText).not.toContain("PRIVATE_TEAM_PASSCODE");

        expect(await host.submit({ type: "proposal.accept", payload: { proposalId } })).toMatchObject({ ok: true });
        const updated = (await host.getState())!.teams.find((item) => item.id === "team-og")!;
        expect(updated.name).toBe("AI Renamed Team");
        expect(updated.privateUrlKey).toBe("PRIVATE_TEAM_LINK_KEY");
        expect(updated.privatePasscode).toBe("PRIVATE_TEAM_PASSCODE");
        expect(updated.speakerUrlKeys).toEqual(["PRIVATE_SPEAKER_LINK_KEY"]);
        expect(updated.speakers[0]!.email).toBe("private@example.org");
      } finally {
        await client.close();
        await transport.close();
      }
    } finally {
      if (pairing.exitCode === null && pairing.signalCode === null) pairing.kill();
      await host.onStop();
    }
  }, 60_000);
});
