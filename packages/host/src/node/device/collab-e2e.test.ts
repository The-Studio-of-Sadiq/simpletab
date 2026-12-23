import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeedbackSubmission } from "@simpletab/core/types";
import type { HostServiceClient } from "../../common/host-protocol";
import { deriveKeys, encodeQrBallot } from "@simpletab/core/crypto";
import { HostEngine } from "../engine/engine";
import { HostServiceImpl } from "../host-service";
import { DEBATE_ID, makeState, ROUND_ID } from "../publish/publish-test-fixtures";
import { DeviceMode } from "./device-mode";
import { PairingStore } from "./pairing-store";

const SECRET = "SECRET_FEEDBACK_TEXT";

/**
 * Design section 4.1 end to end: a real host service and two laptops in device mode, talking over
 * real TLS on 127.0.0.1. Covers pairing, snapshots, an edit made on a device reaching the other
 * device, role filtering (Equity never receives feedback), the offline outbox and removal.
 */
describe("live collaboration end to end", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  async function makeHost(options: { withLink?: boolean } = {}) {
    const dir = tempDir("simpletab-e2e-host-");
    const dbPath = path.join(dir, "publish-test.simpletab.db");
    const base = makeState({
        releaseResults: true,
        feedback: [
          {
            id: "fb-1",
            tournamentId: "t-publish",
            roundId: ROUND_ID,
            debateId: DEBATE_ID,
            sourceType: "team",
            sourceId: "team-oo",
            targetType: "adjudicator",
            targetAdjudicatorId: "adj-chair",
            score: 3,
            answers: { comment: SECRET },
            confirmed: true,
            timestamp: "2026-11-24T11:00:00.000Z",
          } as unknown as FeedbackSubmission,
        ],
      });
    const seed = HostEngine.open(dbPath, {
      initialState: {
        ...base,
        // A link secret (16 zero bytes in base32) so QR ballots can be checked on the host.
        links: options.withLink === true
          ? [{ lookupId: "a123456789012", entityId: "adj-chair", secret: "aaaaaaaaaaaaaaaaaaaaaaaaaa" }]
          : base.links,
      } as typeof base,
    });
    await seed.close();
    const host = new HostServiceImpl();
    host.setCollabListen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => host.onStop());
    await host.openTournament(dbPath);
    const devices = await host.setDevicesEnabled(true);
    expect(devices.running).toBe(true);
    return { host, address: `127.0.0.1:${devices.port}` };
  }

  async function makeDevice(host: HostServiceImpl, address: string, roleId: string, name: string) {
    const service = new HostServiceImpl();
    const events: string[] = [];
    const client: HostServiceClient = { onStateChanged: (event) => events.push(event.type) };
    service.setClient(client);
    const store = new PairingStore(tempDir("simpletab-e2e-device-"));
    service.setDeviceMode(new DeviceMode({ store, onChange: () => events.push("change") }));
    cleanups.push(() => service.onStop());

    const { code } = await host.issuePairingCode(roleId);
    await service.startJoin({ address, code, deviceName: name });
    await vi.waitFor(async () => {
      expect((await host.getDevicesStatus()).pendingJoins).toHaveLength(1);
    });
    const join = (await host.getDevicesStatus()).pendingJoins[0]!;
    const progress = await service.getJoinProgress();
    expect(progress.words).toEqual(join.words);
    await host.approveJoin(join.joinId);
    await vi.waitFor(async () => {
      expect((await service.getJoinProgress()).state).toBe("joined");
      expect((await service.status()).open).toBe(true);
    });
    return { service, store, events };
  }

  it("turns an AI device's changes into proposals that a person accepts or rejects (M6)", async () => {
    const { host, address } = await makeHost();
    const ai = await makeDevice(host, address, "ai", "AI agent");
    const equity = await makeDevice(host, address, "equity", "Equity laptop");

    // The AI reads like Adjudication core without feedback.
    expect((await ai.service.getState())?.feedback).toEqual([]);

    // A release change becomes a pending proposal, recorded as the AI; nothing is released yet.
    const gate = { type: "release.set_gate", payload: { gate: "tab_team", released: true } };
    const before = (await host.getState())?.tournament;
    const proposed = await ai.service.submit(gate);
    expect(proposed).toMatchObject({ ok: true });
    const proposalId = (proposed.ok ? (proposed.committedPayload as { id: string }).id : "") as string;
    expect(proposalId).toMatch(/^proposal-/);
    expect((await host.getState())?.tournament).toEqual(before);
    const entry = (await host.getChangelog()).at(-1)!.entry;
    expect(entry).toMatchObject({ opType: "proposal.create", actorType: "ai" });
    expect(entry.actorRef).toMatch(/^device:dev-/);
    await vi.waitFor(async () => {
      expect((await ai.service.getState())?.proposals?.map((p) => [p.id, p.status])).toEqual([[proposalId, "pending"]]);
    });
    // Equity cannot see release changes in the changelog either, so it does not see this proposal.
    expect((await equity.service.getState())?.proposals).toEqual([]);

    // A team edit is proposed, preserves the hidden passcode, and changes only after acceptance.
    const team = (await ai.service.getState())!.teams[0]!;
    const teamProposal = await ai.service.submit({
      type: "team.update",
      payload: { team: { ...team, name: "AI Team Rename" } },
    });
    expect(teamProposal).toMatchObject({ ok: true });
    const teamProposalPayload = teamProposal.ok ? JSON.stringify(teamProposal.committedPayload) : "";
    expect(teamProposalPayload).not.toContain("PRIVATE_PASSCODE_VALUE");
    const teamProposalId = teamProposal.ok
      ? (teamProposal.committedPayload as { id: string }).id
      : "";
    expect((await host.getState())?.teams.find((item) => item.id === team.id)?.name).toBe(team.name);
    expect(await host.submit({ type: "proposal.accept", payload: { proposalId: teamProposalId } })).toMatchObject({ ok: true });
    const acceptedTeam = (await host.getState())?.teams.find((item) => item.id === team.id)!;
    expect(acceptedTeam.name).toBe("AI Team Rename");
    expect(acceptedTeam.privatePasscode).toBe("PRIVATE_PASSCODE_VALUE");
    const teamKey = `team:${team.id}` as const;
    const teamVersion = (await host.getState())!.versions[teamKey] ?? 0;
    const staleTeamUpdate = await ai.service.submit({
      type: "team.update",
      payload: { team },
      expectedVersions: { [teamKey]: teamVersion - 1 },
    });
    expect(staleTeamUpdate).toMatchObject({
      ok: false,
      code: "VERSION_CONFLICT",
      errors: [expect.stringContaining(teamKey)],
    });

    // Closed and person-only areas are still refused; the AI cannot accept, reject or undo.
    expect(await ai.service.submit({ type: "checkin.set_venue", payload: {} })).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
      errors: [expect.stringMatching(/only propose changes/)],
    });
    for (const [type, payload] of [
      ["roles.update", { customGroups: [] }],
      ["adjudicator.update_scores", { adjudicatorId: "adj-chair", baseScore: 8 }],
      ["settings.resave_ballots", { changedKeys: [] }],
    ] as const) {
      expect(await ai.service.submit({ type, payload })).toMatchObject({
        ok: false,
        code: "FORBIDDEN",
        errors: [expect.stringContaining(type)],
      });
    }
    expect(await ai.service.submit({ type: "proposal.accept", payload: { proposalId } })).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    expect(await ai.service.undo(1)).toMatchObject({ ok: false, code: "FORBIDDEN", errors: ["Only a person can undo changes."] });

    // A person accepts it: the change is applied and the proposal is marked accepted.
    expect(await host.submit({ type: "proposal.accept", payload: { proposalId } })).toMatchObject({ ok: true });
    const accepted = (await host.getState())?.proposals?.find((p) => p.id === proposalId);
    expect(accepted).toMatchObject({ status: "accepted" });
    const acceptEntry = (await host.getChangelog()).at(-1)!.entry;
    expect(acceptEntry).toMatchObject({ opType: "proposal.accept", actorType: "human" });

    // A proposal made against a version that has changed since is refused when a person accepts it.
    const tournamentKey = `tournament:${(await host.getState())!.tournament.id}` as const;
    const stale = await ai.service.submit({
      type: "release.set_gate",
      payload: { gate: "tab_team", released: false },
      expectedVersions: { [tournamentKey]: ((await host.getState())!.versions[tournamentKey] ?? 0) - 1 },
    });
    const staleId = (stale.ok ? (stale.committedPayload as { id: string }).id : "") as string;
    expect(staleId).toMatch(/^proposal-/);
    const staleAccept = await host.submit({ type: "proposal.accept", payload: { proposalId: staleId } });
    expect(staleAccept).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect((await host.getState())?.proposals?.find((p) => p.id === staleId)?.status).toBe("pending");
    expect(await host.submit({ type: "proposal.reject", payload: { proposalId: staleId, reason: "Out of date" } })).toMatchObject({
      ok: true,
    });

    // A second proposal is rejected with a reason, and nothing changes.
    const second = await ai.service.submit({ type: "release.set_gate", payload: { gate: "tab_team", released: false } });
    const secondId = (second.ok ? (second.committedPayload as { id: string }).id : "") as string;
    const beforeReject = (await host.getState())?.tournament;
    expect(await host.submit({ type: "proposal.reject", payload: { proposalId: secondId, reason: "Not yet" } })).toMatchObject({
      ok: true,
    });
    expect((await host.getState())?.tournament).toEqual(beforeReject);
    await vi.waitFor(async () => {
      expect((await ai.service.getState())?.proposals?.find((p) => p.id === secondId)).toMatchObject({
        status: "rejected",
        reason: "Not yet",
      });
    });
  });

  it("streams role views, carries edits between devices, and keeps feedback from Equity", async () => {
    const { host, address } = await makeHost();
    const director = await makeDevice(host, address, "tab_director", "Director laptop");
    const equity = await makeDevice(host, address, "equity", "Equity laptop");

    const directorState = await director.service.getState();
    const equityState = await equity.service.getState();
    expect(directorState?.feedback.map((f) => f.id)).toEqual(["fb-1"]);
    expect(equityState?.feedback).toEqual([]);
    expect(JSON.stringify(equityState)).not.toContain(SECRET);
    expect(Object.keys(equityState?.versions ?? {}).some((key) => key.startsWith("feedback:"))).toBe(false);

    const status = await director.service.status();
    expect(status.device).toMatchObject({ connection: "connected", roleId: "tab_director" });

    // An edit on the director's laptop commits on the host as that device, and reaches Equity.
    const team = directorState!.teams.find((t) => t.id === "team-oo")!;
    const result = await director.service.submit({
      type: "team.update",
      payload: { team: { ...team, name: "Cambridge Renamed" } },
    });
    expect(result).toMatchObject({ ok: true });
    const hostState = await host.getState();
    expect(hostState?.teams.find((t) => t.id === "team-oo")?.name).toBe("Cambridge Renamed");
    // The device's own change has already arrived when submit returns.
    expect((await director.service.getState())?.teams.find((t) => t.id === "team-oo")?.name).toBe("Cambridge Renamed");
    await vi.waitFor(async () => {
      const seen = await equity.service.getState();
      expect(seen?.teams.find((t) => t.id === "team-oo")?.name).toBe("Cambridge Renamed");
      expect(seen?.seq).toBe(hostState?.seq);
    });
    const changelog = await host.getChangelog();
    expect(changelog.at(-1)?.entry.actorRef).toMatch(/^device:dev-/);

    // Equity's copy still has no feedback after the update.
    expect(JSON.stringify(await equity.service.getState())).not.toContain(SECRET);

    // Host-only actions are refused on a device, in words.
    await expect(director.service.publishNow()).rejects.toThrow(/joined to the host/);
  });

  it("queues edits while the host is unreachable and sends them in order when it is back", async () => {
    const { host, address } = await makeHost();
    const director = await makeDevice(host, address, "tab_director", "Director laptop");

    await host.setDevicesEnabled(false);
    await vi.waitFor(async () => {
      expect((await director.service.status()).device?.connection).not.toBe("connected");
    });
    const team = (await director.service.getState())!.teams.find((t) => t.id === "team-oo")!;
    const queued = await director.service.submit({
      type: "team.update",
      payload: { team: { ...team, name: "Offline Rename" } },
    });
    expect(queued).toMatchObject({ ok: false, code: "QUEUED" });
    expect((await director.service.status()).queuedOps).toBe(1);

    // Back on the same port, so the device's stored address still works.
    const port = Number(address.split(":")[1]);
    host.setCollabListen({ port, host: "127.0.0.1" });
    await host.setDevicesEnabled(true);
    await vi.waitFor(
      async () => {
        expect((await host.getState())?.teams.find((t) => t.id === "team-oo")?.name).toBe("Offline Rename");
        expect((await director.service.status()).queuedOps).toBe(0);
      },
      { timeout: 15_000, interval: 100 },
    );
  }, 30_000);

  it("wipes a removed device's copy and pairing", async () => {
    const { host, address } = await makeHost();
    const director = await makeDevice(host, address, "tab_director", "Director laptop");
    const deviceId = (await director.service.status()).device!.deviceId;
    expect(director.store.load()).toBeDefined();

    await host.removeDevice(deviceId);
    await vi.waitFor(
      async () => {
        expect((await director.service.status()).device?.connection).toBe("removed");
      },
      { timeout: 15_000, interval: 100 },
    );
    expect(await director.service.getState()).toBeNull();
    expect(director.store.load()).toBeUndefined();
  }, 30_000);

  it("promotes a tab director's copy when the host is down, and the old host steps down", async () => {
    // Created first so it is removed last, after the promoted laptop has closed its database.
    const newDir = tempDir("simpletab-e2e-promoted-");
    const { host, address } = await makeHost();
    const director = await makeDevice(host, address, "tab_director", "Director laptop");
    const equity = await makeDevice(host, address, "equity", "Equity laptop");

    // The director's full copy follows every commit.
    const team = (await host.getState())!.teams.find((t) => t.id === "team-og")!;
    expect(await host.submit({ type: "team.update", payload: { team: { ...team, name: "Before Failure" } } })).toMatchObject({ ok: true });
    const sharedSeq = (await host.status()).headSeq!;
    await vi.waitFor(async () => {
      expect((await director.service.status()).device?.copy?.lastSeq).toBe(sharedSeq);
    }, { timeout: 15_000, interval: 100 });

    // Promotion is refused while the host is reachable.
    await expect(director.service.promoteToHost({ directory: newDir })).rejects.toThrow(/still reachable/);

    // The host "dies" for the devices, but keeps working on its own: that op is divergent.
    await host.setDevicesEnabled(false);
    await vi.waitFor(async () => {
      expect((await director.service.status()).device?.connection).not.toBe("connected");
    });
    const team2 = (await host.getState())!.teams.find((t) => t.id === "team-og")!;
    expect(await host.submit({ type: "team.update", payload: { team: { ...team2, name: "Divergent Name" } } })).toMatchObject({ ok: true });

    const promoted = await director.service.promoteToHost({ directory: newDir });
    expect(promoted.open).toBe(true);
    expect(promoted.device).toBeUndefined();
    expect(promoted.hostNumber).toBe(2);
    expect(promoted.headSeq).toBe(sharedSeq + 1);
    const newState = await director.service.getState();
    expect(newState?.teams.find((t) => t.id === "team-og")?.name).toBe("Before Failure");
    const changelog = await director.service.getChangelog();
    expect(changelog.at(-1)?.entry.opType).toBe("host.promote");

    // A device that already knows the new host reaches the old one: the old host steps down.
    equity.store.saveBestHost({ hostNumber: 2, hostId: "promoted-host", hostRank: 1, certFingerprint: "", promotedFromSeq: sharedSeq });
    const port = Number(address.split(":")[1]);
    host.setCollabListen({ port, host: "127.0.0.1" });
    await host.setDevicesEnabled(true);
    await vi.waitFor(async () => {
      expect((await host.status()).replacedBy).toMatchObject({ hostNumber: 2, forkSeq: sharedSeq });
    }, { timeout: 20_000, interval: 100 });
    const replaced = (await host.status()).replacedBy!;
    expect(replaced.divergentFile).toMatch(/\.divergent\.simpletab$/);
    expect(existsSync(replaced.divergentFile!)).toBe(true);
    expect((await equity.service.status()).device?.connection).toBe("superseded");
    const refused = await host.submit({ type: "team.update", payload: { team: { ...team2, name: "Too Late" } } });
    expect(refused).toMatchObject({ ok: false, code: "FORBIDDEN" });
  }, 60_000);

  it.skipIf(typeof globalThis.CompressionStream !== "function")(
    "lets a tab assistant's device scan a QR ballot that only the host can check",
    async () => {
      const { host, address } = await makeHost({ withLink: true });
      const assistant = await makeDevice(host, address, "tab_assistant", "Ballot desk");
      // The assistant's role never receives link secrets, so it could not check a code itself.
      expect(JSON.stringify((await assistant.service.getState())?.links ?? [])).not.toContain("aaaaaaaa");

      const { qrKey } = await deriveKeys(new Uint8Array(16), "publish-test");
      const codes = await encodeQrBallot(qrKey, {
        sid: "desk-scan-1",
        slug: "publish-test",
        lid: "a123456789012",
        rnd: ROUND_ID,
        type: "ballot",
        payload: { id: "qr-desk-1", debateId: DEBATE_ID, roundId: ROUND_ID, speakerScores: {}, teamScores: {} },
      });
      // The signature checks out on the host; the ballot then goes through the normal ballot rules
      // as the device (this fixture's debate is not a full BP room, so the rules refuse it).
      const result = await assistant.service.receiveQrBallot(codes);
      expect(result).toMatchObject({ ok: false, kind: "rejected" });
      if (!result.ok) expect(result.errors.join(" ")).toMatch(/substantive speeches/);

      // A ballot already on record (the fixture's b-1) scanned again is refused, not stored twice.
      const again = await encodeQrBallot(qrKey, {
        sid: "desk-scan-3",
        slug: "publish-test",
        lid: "a123456789012",
        rnd: ROUND_ID,
        type: "ballot",
        payload: { id: "b-1", debateId: DEBATE_ID, roundId: ROUND_ID },
      });
      expect(await assistant.service.receiveQrBallot(again)).toMatchObject({ ok: false, kind: "duplicate" });

      const forged = await encodeQrBallot((await deriveKeys(new Uint8Array(16).fill(9), "publish-test")).qrKey, {
        sid: "desk-scan-2",
        slug: "publish-test",
        lid: "a123456789012",
        rnd: ROUND_ID,
        type: "ballot",
        payload: { debateId: DEBATE_ID, roundId: ROUND_ID },
      });
      expect(await assistant.service.receiveQrBallot(forged)).toMatchObject({ ok: false, kind: "no_matching_key" });
    },
  );

  it("keeps staff devices connected and accepts reconnects when the host raises its host_number", async () => {
    const newDir = tempDir("simpletab-e2e-hostnum-promoted-");
    const { host, address } = await makeHost();
    const director = await makeDevice(host, address, "tab_director", "Director laptop");
    const equity = await makeDevice(host, address, "equity", "Equity laptop");

    expect((await director.service.status()).device?.connection).toBe("connected");
    expect((await equity.service.status()).device?.connection).toBe("connected");
    expect(director.store.loadBestHost()?.hostNumber).toBe(1);

    // Host adopts a higher host_number (e.g. after key reissue on the ballot service).
    const internal = host as unknown as {
      engine: HostEngine;
      adoptHostNumber(engine: HostEngine, nextHostNumber: number): boolean;
    };
    expect(internal.adoptHostNumber(internal.engine, 2)).toBe(true);
    expect((await host.status()).hostNumber).toBe(2);

    // Already-connected devices remain connected and continue syncing ops.
    const team = (await host.getState())!.teams.find((t) => t.id === "team-og")!;
    expect(
      await host.submit({ type: "team.update", payload: { team: { ...team, name: "After Reissue" } } }),
    ).toMatchObject({ ok: true });
    await vi.waitFor(async () => {
      expect((await director.service.getState())?.teams.find((t) => t.id === "team-og")?.name).toBe("After Reissue");
      expect((await equity.service.getState())?.teams.find((t) => t.id === "team-og")?.name).toBe("After Reissue");
      expect((await director.service.status()).device?.connection).toBe("connected");
      expect((await equity.service.status()).device?.connection).toBe("connected");
    });

    // If a device drops and reconnects against the same host with higher hostNumber, it does NOT
    // treat the host as replaced or superseded, and updates its remembered bestHost to 2.
    await host.setDevicesEnabled(false);
    await vi.waitFor(async () => {
      expect((await director.service.status()).device?.connection).not.toBe("connected");
    });
    const port = Number(address.split(":")[1]);
    host.setCollabListen({ port, host: "127.0.0.1" });
    await host.setDevicesEnabled(true);
    await vi.waitFor(
      async () => {
        expect((await director.service.status()).device?.connection).toBe("connected");
        expect((await equity.service.status()).device?.connection).toBe("connected");
      },
      { timeout: 15_000, interval: 100 },
    );
    expect((await host.status()).replacedBy).toBeUndefined();
    expect(director.store.loadBestHost()?.hostNumber).toBe(2);
    expect(equity.store.loadBestHost()?.hostNumber).toBe(2);

    // Promoting that director later chooses hostNumber > 2 (not tying with 2).
    await host.setDevicesEnabled(false);
    await vi.waitFor(async () => {
      expect((await director.service.status()).device?.connection).not.toBe("connected");
    });
    const promoted = await director.service.promoteToHost({ directory: newDir });
    expect(promoted.hostNumber).toBe(3);
  }, 45_000);
});
