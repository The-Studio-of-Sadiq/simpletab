import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  base32Decode,
  base32Encode,
  deriveKeys,
  newLink,
  verifier,
} from "@simpletab/core/crypto";
import { createTournamentState, type OpRequest, type OpRound, type TournamentState } from "@simpletab/core/ops";
import { BUILT_IN_ROLES } from "@simpletab/core/permissions";
import {
  SCHEMA_VERSION,
  type InboxItem,
  type InboxPage,
  type PermitUpload,
} from "@simpletab/core/wire";
import {
  DEFAULT_ONLINE_SETTINGS,
  type HostServiceClient,
} from "../../common/host-protocol";
import type {
  CredentialsFetchClient,
  CredentialsFetchRequest,
  CredentialsFetchResponse,
} from "../../common/credentials-protocol";
import { CredentialsVault } from "../../electron-main/credentials-store";
import { HostEngine } from "../engine/engine";
import { HOST_OWNER_ACTOR, HostServiceImpl } from "../host-service";
import { createTestCredentialsIpcBridge } from "./credentials-ipc-client";
import { processInboxItems } from "./inbox-to-ops";
import { buildPermitUpload } from "./permits";
import { IDLE_POLL_MS, OPEN_ROUND_POLL_MS, SyncScheduler } from "./scheduler";
import { ServiceClient } from "./service-client";
import type { Debate } from "@simpletab/core/types";

interface FixtureIds {
  slug: string;
  tournamentId: string;
  roundId: string;
  debateId: string;
  chairId: string;
  panellistId: string;
  teamIds: [string, string, string, string];
  chairLookupId: string;
  chairSecret: string;
  panellistLookupId: string;
  ogTeamLookupId: string;
}

async function createSeededEngine(
  dir: string,
  options: { releaseDraw?: boolean; allowSelfCheckIn?: boolean } = {},
): Promise<{ engine: HostEngine; ids: FixtureIds }> {
  const dbPath = path.join(dir, "sync-test.simpletab.db");
  const slug = "sync-test";
  const tournamentId = "t-sync";
  const roundId = "r-1";
  const debateId = "d-1";

  const initialState: TournamentState = createTournamentState(
    {
      id: tournamentId,
      name: "Sync Test Open",
      shortName: "STO",
      slug,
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
        allowSelfCheckIn: options.allowSelfCheckIn ?? true,
        feedbackEnabled: true,
        feedbackPath: "everyone",
        feedbackMinScore: 1,
        feedbackMaxScore: 5,
      },
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
    },
    {
      rounds: [
        {
          id: roundId,
          tournamentId,
          seq: 1,
          name: "Round 1",
          abbreviation: "R1",
          stage: "preliminary",
          drawType: "random",
          drawStatus: options.releaseDraw === false ? "draft" : "released",
          adjudicatorsRevealed: true,
          feedbackWeight: 1,
          silent: false,
          motionsReleased: false,
          resultsReleased: false,
          completed: false,
          createdAt: "2026-11-24T00:00:00.000Z",
          simpletab: {
            ballotDeadline: "2026-11-24T12:00:00.000Z",
            feedbackDeadline: "2026-11-24T13:00:00.000Z",
            timeZone: "UTC",
          },
        } as OpRound,
      ],
      teams: [
        {
          id: "team-og",
          tournamentId,
          name: "Oxford A",
          shortName: "OXF A",
          breakCategories: [],
          speakerCategories: [],
          speakers: [
            { id: "spk-1", name: "Alice" },
            { id: "spk-2", name: "Bob" },
          ],
        },
        {
          id: "team-oo",
          tournamentId,
          name: "Cambridge A",
          shortName: "CAM A",
          breakCategories: [],
          speakerCategories: [],
          speakers: [
            { id: "spk-3", name: "Cara" },
            { id: "spk-4", name: "Dan" },
          ],
        },
        {
          id: "team-cg",
          tournamentId,
          name: "Yale A",
          shortName: "YAL A",
          breakCategories: [],
          speakerCategories: [],
          speakers: [
            { id: "spk-5", name: "Eli" },
            { id: "spk-6", name: "Fay" },
          ],
        },
        {
          id: "team-co",
          tournamentId,
          name: "Harvard A",
          shortName: "HAR A",
          breakCategories: [],
          speakerCategories: [],
          speakers: [
            { id: "spk-7", name: "Gus" },
            { id: "spk-8", name: "Hana" },
          ],
        },
      ],
      adjudicators: [
        {
          id: "adj-chair",
          tournamentId,
          name: "Chair Judge",
          baseScore: 9,
          trainee: false,
          independent: false,
          conflicts: [],
        },
        {
          id: "adj-pan",
          tournamentId,
          name: "Wing Judge",
          baseScore: 7,
          trainee: false,
          independent: false,
          conflicts: [],
        },
      ],
      debates: [
        {
          id: debateId,
          tournamentId,
          roundId,
          roundSeq: 1,
          bracket: 0,
          roomRank: 1,
          importance: 1,
          sidesConfirmed: true,
          flags: [],
          venueName: "Room 101",
          teams: {
            OG: { side: "OG", teamId: "team-og", teamName: "Oxford A" },
            OO: { side: "OO", teamId: "team-oo", teamName: "Cambridge A" },
            CG: { side: "CG", teamId: "team-cg", teamName: "Yale A" },
            CO: { side: "CO", teamId: "team-co", teamName: "Harvard A" },
            // A BP debate has only these four sides; the type covers two-team sides as well.
          } as Debate["teams"],
          adjudicators: {
            chairId: "adj-chair",
            chairName: "Chair Judge",
            panellistIds: ["adj-pan"],
            panellistNames: ["Wing Judge"],
            traineeIds: [],
            traineeNames: [],
          },
          resultStatus: "none",
        },
      ],
    },
  );

  const engine = HostEngine.open(dbPath, { initialState });

  const cdnHost = "wudc2027.pages.dev";
  const ballotsOrigin = "https://ballots.simpletab.app";
  const chairLink = newLink("adjudicator", cdnHost, ballotsOrigin, slug);
  const panLink = newLink("adjudicator", cdnHost, ballotsOrigin, slug);
  const ogLink = newLink("team", cdnHost, ballotsOrigin, slug);

  const regenRes = await engine.submit(
    {
      type: "private_urls.regenerate",
      payload: {
        scope: "all",
        force: true,
        links: [
          {
            lookupId: chairLink.lookupId,
            entityId: "adj-chair",
            secret: base32Encode(chairLink.secret),
          },
          {
            lookupId: panLink.lookupId,
            entityId: "adj-pan",
            secret: base32Encode(panLink.secret),
          },
          {
            lookupId: ogLink.lookupId,
            entityId: "team-og",
            secret: base32Encode(ogLink.secret),
          },
        ],
      },
    },
    HOST_OWNER_ACTOR,
  );
  if (!regenRes.ok) {
    throw new Error(`Failed to seed links: ${regenRes.errors.join("; ")}`);
  }

  return {
    engine,
    ids: {
      slug,
      tournamentId,
      roundId,
      debateId,
      chairId: "adj-chair",
      panellistId: "adj-pan",
      teamIds: ["team-og", "team-oo", "team-cg", "team-co"],
      chairLookupId: chairLink.lookupId,
      chairSecret: base32Encode(chairLink.secret),
      panellistLookupId: panLink.lookupId,
      ogTeamLookupId: ogLink.lookupId,
    },
  };
}

function makeBpBallotPayload(ids: FixtureIds): Record<string, unknown> {
  return {
    debateId: ids.debateId,
    speakerScores: {
      OG: [
        { speakerId: "spk-1", speakerName: "Alice", position: 1, score: 78 },
        { speakerId: "spk-2", speakerName: "Bob", position: 2, score: 77 },
      ],
      OO: [
        { speakerId: "spk-3", speakerName: "Cara", position: 1, score: 76 },
        { speakerId: "spk-4", speakerName: "Dan", position: 2, score: 75 },
      ],
      CG: [
        { speakerId: "spk-5", speakerName: "Eli", position: 1, score: 74 },
        { speakerId: "spk-6", speakerName: "Fay", position: 2, score: 73 },
      ],
      CO: [
        { speakerId: "spk-7", speakerName: "Gus", position: 1, score: 72 },
        { speakerId: "spk-8", speakerName: "Hana", position: 2, score: 71 },
      ],
    },
    teamScores: {
      OG: { side: "OG", teamId: "team-og", rank: 1, points: 3, totalSpeakerScore: 155 },
      OO: { side: "OO", teamId: "team-oo", rank: 2, points: 2, totalSpeakerScore: 151 },
      CG: { side: "CG", teamId: "team-cg", rank: 3, points: 1, totalSpeakerScore: 147 },
      CO: { side: "CO", teamId: "team-co", rank: 4, points: 0, totalSpeakerScore: 143 },
    },
  };
}

// Each test opens a real engine (SQLite + worker threads); allow for a loaded CI machine.
describe("M3 step c sync and portal integration", { timeout: 30_000 }, () => {
  const tempDirs: string[] = [];
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.useRealTimers();
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("isolates tournamentKey in electron-main across real HTTP IPC without exposing it to the backend", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-sync-ipc-"));
    tempDirs.push(tmp);

    const secretKey = "tk_live_super_secret_do_not_leak_42";
    const capturedRequests: Array<{
      method: string;
      url: string;
      headers: Record<string, string | string[] | undefined>;
      body: string;
    }> = [];

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        capturedRequests.push({
          method: req.method ?? "GET",
          url: req.url ?? "/",
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });

        if (req.url?.startsWith("/v1/status")) {
          res.writeHead(200, {
            "content-type": "application/json",
            date: new Date("2026-11-24T10:00:00.000Z").toUTCString(),
          });
          res.end(
            JSON.stringify({
              schema: SCHEMA_VERSION,
              items: [],
              shareLeft: 480,
            }),
          );
          return;
        }

        res.writeHead(200, {
          "content-type": "application/json",
          date: new Date("2026-11-24T10:00:00.000Z").toUTCString(),
        });
        res.end(
          JSON.stringify({
            schema: SCHEMA_VERSION,
            roundId: "r-1",
            version: 1,
            open: true,
          }),
        );
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    cleanups.push(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
    );

    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected TCP server address");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const vault = new CredentialsVault({
      getStorageDir: () => path.join(tmp, "vault"),
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, "utf8"),
      decryptString: (buf) => buf.toString("utf8"),
      defaultServiceBaseUrl: baseUrl,
      fetchImpl: (input, init) => globalThis.fetch(input, init),
    });
    await vault.set("tournamentKey", secretKey);

    const bridge = createTestCredentialsIpcBridge(vault);
    cleanups.push(() => bridge.dispose());

    const client = new ServiceClient({
      fetchClient: bridge.client,
      getHostIdentity: () => ({ hostNumber: 2, hostId: "host-node-2", hostRank: 1 }),
      clock: () => new Date("2026-11-24T10:00:05.000Z"),
    });

    const statusResult = await client.getStatus("sync-test");
    expect(statusResult.ok).toBe(true);
    if (statusResult.ok) {
      expect(statusResult.data.shareLeft).toBe(480);
      expect(statusResult.clockSkewMs).toBe(5000);
    }

    const { engine, ids } = await createSeededEngine(tmp);
    cleanups.push(() => engine.close());
    const permit = await buildPermitUpload(engine.getState()!, ids.roundId, 1);
    const permitResult = await client.uploadPermit(permit!);
    expect(permitResult.ok).toBe(true);

    expect(capturedRequests).toHaveLength(2);
    for (const req of capturedRequests) {
      expect(req.headers.authorization).toBe(`Bearer ${secretKey}`);
      expect(req.headers["x-host-number"]).toBe("2");
      expect(req.headers["x-host-id"]).toBe("host-node-2");
      expect(req.headers["x-host-rank"]).toBe("1");
      expect(typeof req.headers["x-request-id"]).toBe("string");
    }

    for (const ipcReq of bridge.sentRequests) {
      expect(ipcReq.req.headers?.Authorization).toBeUndefined();
      expect(ipcReq.req.headers?.authorization).toBeUndefined();
    }
    expect(
      JSON.stringify({
        sentRequests: bridge.sentRequests,
        receivedReplies: bridge.receivedReplies,
        statusResult,
        permitResult,
      }),
    ).not.toContain(secretKey);
  });

  it("builds valid permits with Worker-matching verifiers, role-based forms, and round deadlines", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-permit-"));
    tempDirs.push(tmp);

    const { engine, ids } = await createSeededEngine(tmp);
    cleanups.push(() => engine.close());

    // The fixture is BP, where ballots are always one consensus ballot from the chair.
    const bpState = engine.getState()!;
    const bpPermit = await buildPermitUpload(bpState, ids.roundId, 3);
    expect(bpPermit).not.toBeNull();
    expect(bpPermit!.version).toBe(3);
    expect(bpPermit!.open).toBe(true);
    expect(bpPermit!.timeZone).toBe("UTC");
    expect(bpPermit!.ballotDeadline).toBe("2026-11-24T12:00:00.000Z");
    expect(bpPermit!.feedbackDeadline).toBe("2026-11-24T13:00:00.000Z");

    const entryFor = (permit: PermitUpload, lookupId: string) =>
      permit.entries.find((entry) => entry.lookupId === lookupId);

    const chairEntry = entryFor(bpPermit!, ids.chairLookupId);
    expect(chairEntry?.forms).toEqual(["ballot", "feedback", "checkin"]);
    expect(entryFor(bpPermit!, ids.panellistLookupId)?.forms).toEqual(["feedback", "checkin"]);
    expect(entryFor(bpPermit!, ids.ogTeamLookupId)?.forms).toEqual(["feedback", "checkin"]);

    // Verifier matches what the Worker computes from link secret
    const expectedDerived = await deriveKeys(
      base32Decode(ids.chairSecret)!,
      ids.slug,
    );
    const expectedVerifier = await verifier(expectedDerived.authKey);
    expect(chairEntry?.verifier).toBe(expectedVerifier);

    // A two-team tournament with voting ballots gives every voting panellist a ballot form.
    const votingState: TournamentState = {
      ...bpState,
      tournament: {
        ...bpState.tournament,
        format: "wsdc",
        preferences: { ...bpState.tournament.preferences, teamsInDebate: 2, ballotMode: "voting" },
      },
      debates: bpState.debates.map((debate) => ({
        ...debate,
        teams: {
          AFF: { side: "AFF", teamId: "team-og", teamName: "Oxford A" },
          NEG: { side: "NEG", teamId: "team-oo", teamName: "Cambridge A" },
        } as Debate["teams"],
      })),
    };
    const votingPermit = await buildPermitUpload(votingState, ids.roundId, 4);
    expect(entryFor(votingPermit!, ids.chairLookupId)?.forms).toEqual(["ballot", "feedback", "checkin"]);
    expect(entryFor(votingPermit!, ids.panellistLookupId)?.forms).toEqual(["ballot", "feedback", "checkin"]);
    expect(entryFor(votingPermit!, ids.ogTeamLookupId)?.forms).toEqual(["feedback", "checkin"]);

    const checkinDisabledState: TournamentState = {
      ...bpState,
      tournament: {
        ...bpState.tournament,
        preferences: {
          ...bpState.tournament.preferences,
          allowSelfCheckIn: false,
        },
      },
    };
    const checkinDisabledPermit = await buildPermitUpload(
      checkinDisabledState,
      ids.roundId,
      6,
    );
    expect(
      entryFor(checkinDisabledPermit!, ids.chairLookupId)?.forms,
    ).not.toContain("checkin");

    // The same two-team tournament on consensus ballots: only the chair submits.
    const consensusState: TournamentState = {
      ...votingState,
      tournament: {
        ...votingState.tournament,
        preferences: { ...votingState.tournament.preferences, ballotMode: "consensus" },
      },
    };
    const consensusPermit = await buildPermitUpload(consensusState, ids.roundId, 5);
    expect(entryFor(consensusPermit!, ids.chairLookupId)?.forms).toContain("ballot");
    expect(entryFor(consensusPermit!, ids.panellistLookupId)?.forms).not.toContain("ballot");
    expect(entryFor(consensusPermit!, ids.panellistLookupId)?.forms).toContain("checkin");
  });

  it("maps inbox items idempotently and lets permanent refusals pass without blocking ballots", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-inbox-ops-"));
    tempDirs.push(tmp);

    const { engine, ids } = await createSeededEngine(tmp);
    cleanups.push(() => engine.close());

    const processedIds = new Set<string>();
    const onTimeItems: InboxItem[] = [
      {
        rowid: 1,
        submissionId: "sub-ballot-1",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "ballot",
        payload: makeBpBallotPayload(ids),
        receivedAt: "2026-11-24T11:30:00.000Z",
      },
      {
        rowid: 2,
        submissionId: "sub-fb-1",
        roundId: ids.roundId,
        lookupId: ids.ogTeamLookupId,
        type: "feedback",
        payload: {
          debateId: ids.debateId,
          targetType: "adjudicator",
          targetId: ids.chairId,
          score: 5,
          comments: "Clear oral adjudication",
        },
        receivedAt: "2026-11-24T11:35:00.000Z",
      },
      {
        rowid: 3,
        submissionId: "sub-checkin-1",
        roundId: ids.roundId,
        lookupId: ids.panellistLookupId,
        type: "checkin",
        payload: { roundId: ids.roundId, available: true },
        receivedAt: "2026-11-24T11:36:00.000Z",
      },
      {
        rowid: 4,
        submissionId: "sub-reg-1",
        roundId: ids.roundId,
        lookupId: ids.ogTeamLookupId,
        type: "registration",
        payload: { note: "future M10" },
        receivedAt: "2026-11-24T11:37:00.000Z",
      },
    ];

    const firstPass = await processInboxItems(engine, onTimeItems, processedIds);
    expect(firstPass.appliedCount).toBe(3);
    expect(firstPass.ignoredCount).toBe(0);
    expect(firstPass.highestProcessedRowId).toBe(4);
    expect(firstPass.stoppedOnError).toBeUndefined();
    expect(firstPass.setAside).toHaveLength(1);
    expect(firstPass.setAside[0]?.type).toBe("registration");

    const stateAfterFirst = engine.getState()!;
    expect(stateAfterFirst.ballots).toHaveLength(1);
    expect(stateAfterFirst.ballots[0]?.timestamp).toBe("2026-11-24T11:30:00.000Z");
    expect(stateAfterFirst.feedback).toHaveLength(1);
    expect(
      stateAfterFirst.adjudicators.find((a) => a.id === ids.panellistId)?.roundAvailability?.[
        ids.roundId
      ],
    ).toBe(true);

    // Re-pulling the same items must be completely idempotent
    const replayPass = await processInboxItems(engine, onTimeItems, processedIds);
    expect(replayPass.appliedCount).toBe(0);
    expect(replayPass.duplicateCount).toBe(4);
    expect(engine.getState()!.ballots).toHaveLength(1);
    expect(engine.getState()!.feedback).toHaveLength(1);

    const disabledCheckin = await engine.submit(
      {
        type: "settings.update",
        payload: { preferences: { allowSelfCheckIn: false } },
      },
      HOST_OWNER_ACTOR,
    );
    expect(disabledCheckin.ok).toBe(true);

    // Permanent refusals, including a refused check-in and broken ballot, do not block later ballots.
    const partialItems: InboxItem[] = [
      {
        rowid: 5,
        submissionId: "sub-checkin-2",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "checkin",
        payload: { roundId: ids.roundId, available: true },
        receivedAt: "2026-11-24T11:38:00.000Z",
      },
      {
        rowid: 6,
        submissionId: "sub-broken-ballot",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "ballot",
        payload: { debateId: "missing-debate", speakerScores: {} },
        receivedAt: "2026-11-24T11:39:30.000Z",
      },
      {
        rowid: 7,
        submissionId: "sub-broken",
        roundId: ids.roundId,
        lookupId: "a9999999999999",
        type: "checkin",
        payload: {
          roundId: ids.roundId,
          available: true,
          passcode: "never-store-this",
        },
        receivedAt: "2026-11-24T11:39:45.000Z",
      },
      {
        rowid: 8,
        submissionId: "sub-after-broken-ballot",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "ballot",
        payload: makeBpBallotPayload(ids),
        receivedAt: "2026-11-24T11:40:00.000Z",
      },
    ];
    const partialRes = await processInboxItems(engine, partialItems, processedIds);
    expect(partialRes.highestProcessedRowId).toBe(8);
    expect(partialRes.stoppedOnError).toBeUndefined();
    expect(partialRes.setAside).toHaveLength(3);
    expect(partialRes.setAside[0]?.reasons.join(" ")).toContain(
      "Self check-in is not enabled",
    );
    expect(
      partialRes.setAside.find((item) => item.submissionId === "sub-broken"),
    ).toBeDefined();
    expect(JSON.stringify(partialRes.setAside)).not.toContain("never-store-this");
    expect(partialRes.appliedCount).toBe(1);

    // With portalEnforcing active, ballot received after ballotDeadline routes to lateSubmissions
    engine.setPortalEnforcing(true);
    const lateItems: InboxItem[] = [
      {
        rowid: 9,
        submissionId: "sub-late-ballot",
        roundId: ids.roundId,
        lookupId: ids.panellistLookupId,
        type: "ballot",
        payload: {
          ...makeBpBallotPayload(ids),
          submitterId: ids.panellistId,
        },
        receivedAt: "2026-11-24T12:15:00.000Z",
      },
    ];
    const lateRes = await processInboxItems(engine, lateItems, processedIds);
    expect(lateRes.appliedCount).toBe(1);
    expect(lateRes.lateCount).toBe(1);
    expect(engine.getState()!.lateSubmissions).toHaveLength(1);

    for (const code of [
      "FORBIDDEN",
      "VERSION_CONFLICT",
      "UNKNOWN_OP",
      "OVERRIDDEN_BY_HOST",
      "LOCKED",
      "CANCELLED",
    ] as const) {
      const submitSpy = vi.spyOn(engine, "submit").mockImplementation(
        async () => ({ ok: false, code, errors: [`temporary ${code}`] }),
      );
      const stopped = await processInboxItems(
        engine,
        [
          {
            rowid: 10,
            submissionId: `sub-temporary-${code}`,
            roundId: ids.roundId,
            lookupId: ids.chairLookupId,
            type: "ballot",
            payload: makeBpBallotPayload(ids),
            receivedAt: "2026-11-24T12:20:00.000Z",
          },
        ],
        new Set(),
      );
      expect(stopped.stoppedOnError?.code).toBe(code);
      expect(stopped.highestProcessedRowId).toBeNull();
      expect(stopped.setAside).toEqual([]);
      submitSpy.mockRestore();
    }

    const thrownSubmitSpy = vi
      .spyOn(engine, "submit")
      .mockRejectedValue(new Error("database is locked"));
    const thrown = await processInboxItems(
      engine,
      [
        {
          rowid: 11,
          submissionId: "sub-temporary-exception",
          roundId: ids.roundId,
          lookupId: ids.chairLookupId,
          type: "ballot",
          payload: makeBpBallotPayload(ids),
          receivedAt: "2026-11-24T12:21:00.000Z",
        },
      ],
      new Set(),
    );
    expect(thrown.stoppedOnError?.code).toBe("PROCESSING_ERROR");
    expect(thrown.highestProcessedRowId).toBeNull();
    thrownSubmitSpy.mockRestore();

    expect(await engine.runFastCheck()).toEqual({ ok: true });
    expect(await engine.runFullCheck()).toEqual({ ok: true });
  });

  it("schedules 30s open / 5m idle polls, backoff, pauses on HOST_STALE without making engine read-only, and auto-pushes permits", async () => {
    vi.useFakeTimers();
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-scheduler-"));
    tempDirs.push(tmp);

    const { engine, ids } = await createSeededEngine(tmp, { releaseDraw: false });
    cleanups.push(() => engine.close());

    const calls: Array<{ method: string; path: string; body?: string }> = [];
    let permitMode: "ok" | "host_stale" | "key_revoked" | "quota" | "offline" = "ok";
    let inboxMode: "ok" | "quota" | "offline" = "ok";

    const fakeFetchClient: CredentialsFetchClient = {
      async fetch(_name, req: CredentialsFetchRequest): Promise<CredentialsFetchResponse> {
        calls.push({
          method: req.method,
          path: req.path,
          ...(req.body !== undefined ? { body: req.body } : {}),
        });

        if (req.path.startsWith("/v1/status")) {
          return {
            status: 200,
            headers: { date: new Date("2026-11-24T10:00:00.000Z").toUTCString() },
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              items: [],
              shareLeft: 400,
            }),
          };
        }

        if (req.path === "/v1/host/permits") {
          if (permitMode === "host_stale") {
            return {
              status: 409,
              headers: {},
              body: JSON.stringify({
                code: "HOST_STALE",
                message: "Behind host 3",
                storedHostNumber: 3,
              }),
            };
          }
          if (permitMode === "key_revoked") {
            return {
              status: 403,
              headers: {},
              body: JSON.stringify({
                code: "KEY_REVOKED",
                message: "Revoked",
              }),
            };
          }
          const parsed = JSON.parse(req.body ?? "{}") as PermitUpload;
          return {
            status: 200,
            headers: { date: new Date("2026-11-24T10:00:00.000Z").toUTCString() },
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              roundId: parsed.roundId,
              version: parsed.version,
              open: parsed.open,
            }),
          };
        }

        if (req.path.startsWith("/v1/host/inbox")) {
          if (inboxMode === "quota") {
            return {
              status: 429,
              headers: {},
              body: JSON.stringify({
                code: "QUOTA_EXHAUSTED",
                message: "Quota used up",
              }),
            };
          }
          if (inboxMode === "offline") {
            return {
              status: 503,
              headers: {},
              body: JSON.stringify({ message: "Unavailable" }),
            };
          }
          const page: InboxPage = {
            schema: SCHEMA_VERSION,
            items: [],
            next: null,
          };
          return {
            status: 200,
            headers: { date: new Date("2026-11-24T10:00:00.000Z").toUTCString() },
            body: JSON.stringify(page),
          };
        }

        return { status: 200, headers: {}, body: JSON.stringify({ schema: SCHEMA_VERSION, ackedThrough: 0 }) };
      },
    };

    const client = new ServiceClient({
      fetchClient: fakeFetchClient,
      getHostIdentity: () => ({ hostNumber: 1, hostId: "h-1", hostRank: 1 }),
    });

    const portalEnforcingHistory: boolean[] = [];
    const scheduler = new SyncScheduler({
      engine,
      client,
      initialSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: false },
      hostNumber: 1,
      onPortalEnforcingChanged: (val) => portalEnforcingHistory.push(val),
    });
    cleanups.push(() => scheduler.dispose());

    // When ballotPortal is OFF, advancing time performs zero HTTP calls
    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 2);
    expect(calls).toHaveLength(0);

    // Enable ballotPortal while round draw is still draft -> 5 min idle interval
    scheduler.updateSettings({ ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true });
    await vi.advanceTimersByTimeAsync(0);
    const afterStartCalls = calls.length;
    await vi.advanceTimersByTimeAsync(OPEN_ROUND_POLL_MS);
    expect(calls.length).toBe(afterStartCalls); // Did NOT poll at 30s when idle

    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS - OPEN_ROUND_POLL_MS);
    expect(calls.length).toBeGreaterThan(afterStartCalls);

    // qr_only mode disables network calls immediately
    scheduler.updateSettings({
      ...DEFAULT_ONLINE_SETTINGS,
      ballotPortal: true,
      ballotCollection: "qr_only",
    });
    const beforeQrCalls = calls.length;
    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 2);
    expect(calls.length).toBe(beforeQrCalls);

    // Re-enable online mode, release draw -> auto-pushes permit and switches to 30s poll!
    scheduler.updateSettings({
      ...DEFAULT_ONLINE_SETTINGS,
      ballotPortal: true,
      ballotCollection: "online",
    });
    await vi.advanceTimersByTimeAsync(0);

    calls.length = 0;
    const releaseRes = await engine.submit(
      { type: "draw.release", payload: { roundId: ids.roundId } },
      HOST_OWNER_ACTOR,
    );
    expect(releaseRes.ok).toBe(true);
    if (releaseRes.ok) {
      scheduler.handleCommitted({
        seq: engine.head().seq,
        type: "draw.release",
        writes: [...releaseRes.writes],
        committedPayload: releaseRes.committedPayload,
      });
    }
    // Permit building uses real WebCrypto, so wait for the push rather than a fixed fake delay.
    await vi.waitFor(() => {
      expect(calls.some((c) => c.path === "/v1/host/permits")).toBe(true);
    });

    // Ballot deadline update auto-pushes incremented permit version
    calls.length = 0;
    const dlRes = await engine.submit(
      {
        type: "round.set_ballot_deadline",
        payload: {
          roundId: ids.roundId,
          ballotDeadline: "2026-11-24T12:30:00.000Z",
          timeZone: "UTC",
        },
      },
      HOST_OWNER_ACTOR,
    );
    expect(dlRes.ok).toBe(true);
    if (dlRes.ok) {
      scheduler.handleCommitted({
        seq: engine.head().seq,
        type: "round.set_ballot_deadline",
        writes: [...dlRes.writes],
        committedPayload: dlRes.committedPayload,
      });
    }
    await vi.waitFor(() => {
      expect(calls.some((c) => c.path === "/v1/host/permits")).toBe(true);
    });
    const permitPush = calls.find((c) => c.path === "/v1/host/permits");
    expect(permitPush).toBeDefined();
    expect(JSON.parse(permitPush!.body!).version).toBeGreaterThanOrEqual(2);

    calls.length = 0;
    const checkinPreferenceRes = await engine.submit(
      {
        type: "settings.update",
        payload: { preferences: { allowSelfCheckIn: false } },
      },
      HOST_OWNER_ACTOR,
    );
    expect(checkinPreferenceRes.ok).toBe(true);
    if (checkinPreferenceRes.ok) {
      scheduler.handleCommitted({
        seq: engine.head().seq,
        type: "settings.update",
        writes: [...checkinPreferenceRes.writes],
        committedPayload: checkinPreferenceRes.committedPayload,
      });
    }
    await vi.waitFor(() => {
      expect(calls.some((call) => call.path === "/v1/host/permits")).toBe(true);
    });
    const updatedPermit = JSON.parse(
      calls.find((call) => call.path === "/v1/host/permits")!.body!,
    ) as PermitUpload;
    expect(
      updatedPermit.entries.find((entry) => entry.lookupId === ids.chairLookupId)
        ?.forms,
    ).not.toContain("checkin");

    // Verify 30s open poll fires while round is open
    calls.length = 0;
    await vi.advanceTimersByTimeAsync(OPEN_ROUND_POLL_MS);
    expect(calls.some((c) => c.path.startsWith("/v1/host/inbox"))).toBe(true);

    // Transient failure triggers exponential backoff and pausedReason: "OFFLINE"
    inboxMode = "offline";
    await scheduler.pullNow();
    expect(scheduler.getSyncStatus().pausedReason).toBe("OFFLINE");
    expect(scheduler.getSyncStatus().consecutiveFailures).toBe(1);
    inboxMode = "ok";

    // QUOTA_EXHAUSTED pauses sync
    inboxMode = "quota";
    await scheduler.pullNow();
    expect(scheduler.getSyncStatus().pausedReason).toBe("QUOTA_EXHAUSTED");
    inboxMode = "ok";

    // HOST_STALE pauses sync (and stores storedHostNumber), yet local tabbing writes still succeed!
    scheduler.updateSettings({ ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true });
    await vi.advanceTimersByTimeAsync(0);
    permitMode = "host_stale";
    const staleDeadline = await engine.submit(
      {
        type: "round.set_ballot_deadline",
        payload: {
          roundId: ids.roundId,
          ballotDeadline: "2026-11-24T12:45:00.000Z",
          timeZone: "UTC",
        },
      },
      HOST_OWNER_ACTOR,
    );
    expect(staleDeadline.ok).toBe(true);
    if (staleDeadline.ok) {
      scheduler.handleCommitted({
        seq: engine.head().seq,
        type: "round.set_ballot_deadline",
        writes: [...staleDeadline.writes],
        committedPayload: staleDeadline.committedPayload,
      });
    }
    await vi.waitFor(() => {
      expect(scheduler.getSyncStatus().pausedReason).toBe("HOST_STALE");
    });

    const staleStatus = scheduler.getSyncStatus();
    expect(staleStatus.active).toBe(false);
    expect(staleStatus.pausedReason).toBe("HOST_STALE");
    expect(staleStatus.storedHostNumber).toBe(3);

    // Tabbing engine must remain writable despite HOST_STALE
    const instWrite = await engine.submit(
      {
        type: "institution.create",
        payload: {
          institution: {
            id: "inst-after-stale",
            tournamentId: ids.tournamentId,
            name: "Writable After Host Stale",
            code: "WAHS",
          },
        },
      },
      HOST_OWNER_ACTOR,
    );
    expect(instWrite.ok).toBe(true);
    expect(portalEnforcingHistory.includes(true)).toBe(true);
  });

  it("wires getSyncStatus, pullNow, clock skew warning, and preserves QR auto-confirm in HostServiceImpl", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-hostservice-sync-"));
    tempDirs.push(tmp);

    const hostClientEvents: HostStatusSnapshot[] = [];
    interface HostStatusSnapshot {
      seq: number;
      type: string;
    }

    const service = new HostServiceImpl();
    cleanups.push(() => service.onStop());

    const stubClient: HostServiceClient = {
      onStateChanged(ev) {
        hostClientEvents.push({ seq: ev.seq, type: ev.type });
      },
      onLocksChanged() {},
    };
    service.setClient(stubClient);

    // Deterministic host clock skewed +180s ahead of server Date header
    service.setClock(() => new Date("2026-11-24T10:03:00.000Z"));
    service.setCredentialsFetchClient({
      async fetch(_name, req) {
        const serverDate = new Date("2026-11-24T10:00:00.000Z").toUTCString();
        if (req.path.startsWith("/v1/status")) {
          return {
            status: 200,
            headers: { date: serverDate },
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              items: [],
              shareLeft: 321,
            }),
          };
        }
        if (req.path.startsWith("/v1/host/inbox")) {
          return {
            status: 200,
            headers: { date: serverDate },
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              items: [],
              next: null,
            }),
          };
        }
        return {
          status: 200,
          headers: { date: serverDate },
          body: JSON.stringify({
            schema: SCHEMA_VERSION,
            roundId: "round-1",
            version: 1,
            open: false,
          }),
        };
      },
    });

    const created = await service.createTournament({
      name: "Service Sync",
      slug: "svc-sync",
      format: "bp",
      presetId: "bp",
      prelimRounds: 1,
      directory: tmp,
    });
    expect(created.status.open).toBe(true);

    await service.updateOnlineSettings({
      ballotPortal: true,
      cdnHost: "wudc2027.pages.dev",
      trustSignedBallots: true,
    });

    const syncStatus = await service.pullNow();
    expect(syncStatus.active).toBe(true);
    expect(syncStatus.shareLeft).toBe(321);
    expect(syncStatus.clockSkewMs).toBe(180_000);
    expect(syncStatus.clockSkewWarning).toBe(true);
    expect(syncStatus.lastPullAt).toBe("2026-11-24T10:03:00.000Z");

    const hostStatus = await service.status();
    expect(hostStatus.syncStatus?.shareLeft).toBe(321);
    expect((await service.getSyncStatus()).shareLeft).toBe(321);
    expect(hostStatus.onlineSettings?.cdnHost).toBe("wudc2027.pages.dev");

    // Seed debate + submit QR ballot with trustSignedBallots=true -> auto-confirmed as before
    const st = (await service.getState())!;
    const r1 = st.rounds[0]!;
    for (const [idx, tid] of ["t1", "t2", "t3", "t4"].entries()) {
      await service.submit({
        type: "team.create",
        payload: {
          team: {
            id: tid,
            tournamentId: st.tournament.id,
            name: `Team ${idx + 1}`,
            shortName: `T${idx + 1}`,
            breakCategories: [],
            speakerCategories: [],            speakers: [
              { id: `${tid}-s1`, name: `S1 ${idx}`, teamId: tid },
              { id: `${tid}-s2`, name: `S2 ${idx}`, teamId: tid },
            ],
          },
        },
      });
    }
    await service.submit({
      type: "adjudicator.create",
      payload: {
        adjudicator: {
          id: "adj-qr",
          tournamentId: st.tournament.id,
          name: "QR Chair",
          baseScore: 8,
          trainee: false,
          independent: false,
          conflicts: [],
        },
      },
    });
    const genRes = await service.submit({
      type: "draw.generate",
      payload: { roundId: r1.id, seed: 7 },
    } as OpRequest);
    expect(genRes.ok).toBe(true);
    await service.submit({
      type: "allocation.auto",
      payload: { roundId: r1.id },
    } as OpRequest);
    const relRes = await service.submit({
      type: "draw.release",
      payload: { roundId: r1.id },
    });
    expect(relRes.ok).toBe(true);

    const withDraw = (await service.getState())!;
    const debate = withDraw.debates[0]!;
    const qrRes = await service.submit({
      type: "ballot.receive_online",
      payload: {
        source: "qr",
        ballot: {
          id: "qr-ballot-1",
          tournamentId: st.tournament.id,
          roundId: r1.id,
          debateId: debate.id,
          version: 1,
          confirmed: true,
          discarded: false,
          submitterType: "judge",
          submitterId: debate.adjudicators.chairId ?? "adj-qr",
          speakerScores: {
            OG: [
              { speakerId: `${debate.teams.OG!.teamId}-s1`, speakerName: "S1", position: 1, score: 78 },
              { speakerId: `${debate.teams.OG!.teamId}-s2`, speakerName: "S2", position: 2, score: 77 },
            ],
            OO: [
              { speakerId: `${debate.teams.OO!.teamId}-s1`, speakerName: "S1", position: 1, score: 76 },
              { speakerId: `${debate.teams.OO!.teamId}-s2`, speakerName: "S2", position: 2, score: 75 },
            ],
            CG: [
              { speakerId: `${debate.teams.CG!.teamId}-s1`, speakerName: "S1", position: 1, score: 74 },
              { speakerId: `${debate.teams.CG!.teamId}-s2`, speakerName: "S2", position: 2, score: 73 },
            ],
            CO: [
              { speakerId: `${debate.teams.CO!.teamId}-s1`, speakerName: "S1", position: 1, score: 72 },
              { speakerId: `${debate.teams.CO!.teamId}-s2`, speakerName: "S2", position: 2, score: 71 },
            ],
          },
          teamScores: {
            OG: { side: "OG", teamId: debate.teams.OG!.teamId, rank: 1, points: 3, totalSpeakerScore: 155 },
            OO: { side: "OO", teamId: debate.teams.OO!.teamId, rank: 2, points: 2, totalSpeakerScore: 151 },
            CG: { side: "CG", teamId: debate.teams.CG!.teamId, rank: 3, points: 1, totalSpeakerScore: 147 },
            CO: { side: "CO", teamId: debate.teams.CO!.teamId, rank: 4, points: 0, totalSpeakerScore: 143 },
          },
          timestamp: "2026-11-24T10:02:00.000Z",
        },
      },
    });
    expect(qrRes.ok).toBe(true);
    const finalState = (await service.getState())!;
    const savedQrBallot = finalState.ballots.find((b) => b.id === "qr-ballot-1");
    expect(savedQrBallot?.confirmed).toBe(true);
    expect(hostClientEvents.length).toBeGreaterThan(0);
  });

  it("starts the next pull after rows the service already scanned, but re-pulls an item that failed", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-pull-cursor-"));
    tempDirs.push(tmp);
    const { engine, ids } = await createSeededEngine(tmp);
    cleanups.push(() => engine.close());

    const inboxAfter: number[] = [];
    let nextPage: InboxPage = { schema: SCHEMA_VERSION, items: [], next: null, scanned: 500 };
    const fetchClient: CredentialsFetchClient = {
      async fetch(_name, req: CredentialsFetchRequest): Promise<CredentialsFetchResponse> {
        if (req.path.startsWith("/v1/host/inbox")) {
          inboxAfter.push(Number(new URL(req.path, "https://x").searchParams.get("after")));
          return { status: 200, headers: {}, body: JSON.stringify(nextPage) };
        }
        if (req.path.startsWith("/v1/host/ack")) {
          const body = JSON.parse(req.body ?? "{}") as { ackedThrough?: number };
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, ackedThrough: body.ackedThrough ?? 0 }),
          };
        }
        return { status: 200, headers: {}, body: JSON.stringify({ schema: SCHEMA_VERSION, items: [] }) };
      },
    };
    const client = new ServiceClient({
      fetchClient,
      getHostIdentity: () => ({ hostNumber: 1, hostId: "h-1", hostRank: 1 }),
    });
    const scheduler = new SyncScheduler({
      engine,
      client,
      initialSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
      hostNumber: 1,
    });
    cleanups.push(() => scheduler.dispose());

    // A quiet pull: nothing for this tournament, but the service scanned up to rowid 500.
    await scheduler.pullNow();
    await scheduler.pullNow();
    expect(inboxAfter.at(-1)).toBe(500);

    // A temporary engine refusal stops the pass; the position must not move past it.
    nextPage = {
      schema: SCHEMA_VERSION,
      items: [
        {
          rowid: 700,
          submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X5",
          roundId: ids.roundId,
          lookupId: ids.chairLookupId,
          type: "ballot",
          payload: makeBpBallotPayload(ids),
          receivedAt: "2026-11-24T11:30:00.000Z",
        },
      ],
      next: null,
      scanned: 900,
    };
    const lockedSubmit = vi
      .spyOn(engine, "submit")
      .mockImplementation(async () => ({
        ok: false,
        code: "LOCKED",
        errors: ["A tournament operation is holding a conflicting lock."],
      }));
    await scheduler.pullNow();
    expect(scheduler.getSyncStatus().stuckOn?.code).toBe("LOCKED");
    await scheduler.pullNow();
    expect(inboxAfter.at(-1)).toBe(500);
    expect(scheduler.getSyncStatus().ackedThrough).toBe(0);
    lockedSubmit.mockRestore();

    // The position survives a restart (kept in the host database, not on the service).
    scheduler.dispose();
    nextPage = { schema: SCHEMA_VERSION, items: [], next: null, scanned: 1200 };
    const restarted = new SyncScheduler({
      engine,
      client,
      initialSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
      hostNumber: 1,
    });
    cleanups.push(() => restarted.dispose());
    await restarted.pullNow();
    expect(inboxAfter.at(-1)).toBe(500);
    await restarted.pullNow();
    expect(inboxAfter.at(-1)).toBe(1200);
  });

  it("persists set-aside inbox entries, retries them, and records dismissals", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-set-aside-"));
    tempDirs.push(tmp);
    const dbPath = path.join(tmp, "sync-test.simpletab.db");
    const seeded = await createSeededEngine(tmp, { allowSelfCheckIn: false });
    let engine = seeded.engine;
    const ids = seeded.ids;
    cleanups.push(() => engine.close());

    const inboxItems: InboxItem[] = [
      {
        rowid: 1,
        submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X2",
        roundId: ids.roundId,
        lookupId: ids.panellistLookupId,
        type: "checkin",
        payload: {
          roundId: ids.roundId,
          available: true,
          passcode: "must-not-persist",
        },
        receivedAt: "2026-11-24T11:30:00.000Z",
      },
      {
        rowid: 2,
        submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X3",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "checkin",
        payload: { roundId: ids.roundId, available: true },
        receivedAt: "2026-11-24T11:31:00.000Z",
      },
      {
        rowid: 3,
        submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X4",
        roundId: ids.roundId,
        lookupId: ids.chairLookupId,
        type: "ballot",
        payload: makeBpBallotPayload(ids),
        receivedAt: "2026-11-24T11:32:00.000Z",
      },
    ];
    const acknowledgements: number[] = [];
    const fetchClient: CredentialsFetchClient = {
      async fetch(_name, req: CredentialsFetchRequest): Promise<CredentialsFetchResponse> {
        if (req.path.startsWith("/v1/host/inbox")) {
          const after = Number(
            new URL(req.path, "https://service.test").searchParams.get("after"),
          );
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              items: after < 3 ? inboxItems : [],
              next: null,
            }),
          };
        }
        if (req.path === "/v1/host/ack") {
          const through = (JSON.parse(req.body ?? "{}") as { through: number }).through;
          acknowledgements.push(through);
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, ackedThrough: through }),
          };
        }
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({ schema: SCHEMA_VERSION, items: [], shareLeft: 100 }),
        };
      },
    };
    const client = new ServiceClient({
      fetchClient,
      getHostIdentity: () => ({ hostNumber: 1, hostId: "set-aside-host", hostRank: 1 }),
    });
    const settings = { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true };
    let scheduler = new SyncScheduler({
      engine,
      client,
      initialSettings: settings,
      hostNumber: 1,
    });
    cleanups.push(() => scheduler.dispose());

    const pulled = await scheduler.pullNow();
    expect(pulled.ackedThrough).toBe(3);
    expect(pulled.setAsideCount).toBe(2);
    expect(pulled.setAsideSubmissions?.[0]).toMatchObject({
      submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X2",
      participantName: "Wing Judge",
      type: "checkin",
      roundId: ids.roundId,
    });
    expect(acknowledgements).toEqual([3]);
    expect(engine.getState()?.ballots).toHaveLength(1);

    scheduler.dispose();
    await engine.close();
    engine = HostEngine.open(dbPath);
    scheduler = new SyncScheduler({
      engine,
      client,
      initialSettings: settings,
      hostNumber: 1,
    });
    cleanups.push(() => scheduler.dispose());
    expect(scheduler.getSyncStatus().setAsideCount).toBe(2);
    const savedBeforeActions = engine.database
      .prepare("SELECT value FROM meta WHERE key = 'sync_set_aside_submissions'")
      .get() as { value: string };
    expect(savedBeforeActions.value).not.toContain("must-not-persist");

    const dismissed = scheduler.dismissSetAsideSubmission("01JDF4Z7N0P9Q8R7S6T5V4W3X3");
    expect(dismissed.setAsideCount).toBe(1);
    const savedAfterDismissRow = engine.database
      .prepare("SELECT value FROM meta WHERE key = 'sync_set_aside_submissions'")
      .get() as { value: string };
    const savedAfterDismiss = JSON.parse(savedAfterDismissRow.value) as Array<{
      submissionId: string;
      dismissedAt?: string;
    }>;
    expect(savedAfterDismiss).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          submissionId: "01JDF4Z7N0P9Q8R7S6T5V4W3X3",
          dismissedAt: expect.any(String),
        }),
      ]),
    );

    const enabledCheckin = await engine.submit(
      {
        type: "settings.update",
        payload: { preferences: { allowSelfCheckIn: true } },
      },
      HOST_OWNER_ACTOR,
    );
    expect(enabledCheckin.ok).toBe(true);
    const retried = await scheduler.retrySetAsideSubmission("01JDF4Z7N0P9Q8R7S6T5V4W3X2");
    expect(retried.setAsideCount).toBe(0);
    expect(
      engine.getState()?.adjudicators.find((adj) => adj.id === ids.panellistId)
        ?.roundAvailability?.[ids.roundId],
    ).toBe(true);

    // A damaged list must not stop the tournament from opening, and its text is kept.
    scheduler.dispose();
    engine.database
      .prepare("UPDATE meta SET value = '{damaged' WHERE key = 'sync_set_aside_submissions'")
      .run();
    scheduler = new SyncScheduler({ engine, client, initialSettings: settings, hostNumber: 1 });
    expect(scheduler.getSyncStatus().setAsideCount).toBe(0);
    expect(
      engine.database
        .prepare("SELECT value FROM meta WHERE key = 'sync_set_aside_submissions_damaged'")
        .get(),
    ).toEqual({ value: "{damaged" });
  });

  it("pauses sync with NO_SERVICE_URL without sending requests when no address is configured, while tabbing continues", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-no-url-"));
    tempDirs.push(tmp);
    const prevEnv = process.env.SIMPLETAB_BALLOTS_URL;
    delete process.env.SIMPLETAB_BALLOTS_URL;

    const networkCalls: string[] = [];
    const vault = new CredentialsVault({
      getStorageDir: () => path.join(tmp, "vault"),
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, "utf8"),
      decryptString: (buf) => buf.toString("utf8"),
      fetchImpl: async (input) => {
        networkCalls.push(String(input));
        return new Response(
          JSON.stringify({ schema: SCHEMA_VERSION, items: [], next: null }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    await vault.set("tournamentKey", "tk_live_test_key_1234567890");
    const bridge = createTestCredentialsIpcBridge(vault);
    cleanups.push(() => bridge.dispose());

    const service = new HostServiceImpl();
    cleanups.push(() => service.onStop());
    service.setCredentialsFetchClient(bridge.client);

    try {
      await service.createTournament({
        name: "No Url Open",
        slug: "no-url-open",
        format: "bp",
        presetId: "bp",
        prelimRounds: 1,
        directory: tmp,
      });

      await service.updateOnlineSettings({ ballotPortal: true });
      const pausedStatus = await service.pullNow();
      expect(pausedStatus.active).toBe(false);
      expect(pausedStatus.pausedReason).toBe("NO_SERVICE_URL");
      expect(pausedStatus.pausedDetail).toContain("Ballot service address is not configured");
      expect(networkCalls).toHaveLength(0);

      // Tabbing writes remain unaffected
      const inst = await service.submit({
        type: "institution.create",
        payload: {
          institution: { id: "inst-no-url", tournamentId: "t-no-url-open", name: "Local U", code: "LU" },
        },
      });
      expect(inst.ok).toBe(true);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.SIMPLETAB_BALLOTS_URL;
      } else {
        process.env.SIMPLETAB_BALLOTS_URL = prevEnv;
      }
    }
  });

  it("normalizes ballotsOrigin to origin-only, allows clearing, and executes requestServiceKey without storing contact", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-key-req-"));
    tempDirs.push(tmp);
    const prevEnv = process.env.SIMPLETAB_BALLOTS_URL;
    delete process.env.SIMPLETAB_BALLOTS_URL;

    const requests: Array<{ url: string; method: string; auth?: string; body: string }> = [];
    const vault = new CredentialsVault({
      getStorageDir: () => path.join(tmp, "vault"),
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, "utf8"),
      decryptString: (buf) => buf.toString("utf8"),
      fetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          method: init?.method ?? "GET",
          ...(headers.get("Authorization") !== null ? { auth: headers.get("Authorization")! } : {}),
          body: typeof init?.body === "string" ? init.body : "",
        });
        return new Response(
          JSON.stringify({
            schema: SCHEMA_VERSION,
            id: "req-1",
            slug: "req-open",
            status: "pending",
            requestedAt: "2026-11-24T09:15:00.000Z",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      },
    });
    const bridge = createTestCredentialsIpcBridge(vault);
    cleanups.push(() => bridge.dispose());

    const service = new HostServiceImpl();
    cleanups.push(() => service.onStop());
    service.setCredentialsFetchClient(bridge.client);

    try {
      await service.createTournament({
        name: "Req Open",
        slug: "req-open",
        format: "bp",
        presetId: "bp",
        prelimRounds: 1,
        directory: tmp,
      });

      // Without address configured, requestServiceKey returns plain error and sends zero requests
      const missingAddr = await service.requestServiceKey({ contact: "tab@example.org" });
      expect(missingAddr.ok).toBe(false);
      expect(requests).toHaveLength(0);

      // updateOnlineSettings rejects non-local http:, normalizes to origin-only, and allows clearing
      await expect(
        service.updateOnlineSettings({ ballotsOrigin: "http://ballots.example.org" }),
      ).rejects.toThrow();

      const savedOrigin = await service.updateOnlineSettings({
        ballotsOrigin: "https://ballots.example.org/some/path?x=1#frag",
      });
      expect(savedOrigin.ballotsOrigin).toBe("https://ballots.example.org");

      const clearedOrigin = await service.updateOnlineSettings({ ballotsOrigin: "" });
      expect(clearedOrigin.ballotsOrigin).toBeUndefined();

      // Local dev loopback http: is allowed and stored as origin only
      const localOrigin = await service.updateOnlineSettings({
        ballotsOrigin: "http://127.0.0.1:8787/admin",
      });
      expect(localOrigin.ballotsOrigin).toBe("http://127.0.0.1:8787");

      // Non-host-owner cannot request a key
      service.setLocalRole(BUILT_IN_ROLES.tab_director);
      const forbidden = await service.requestServiceKey({ contact: "tab@example.org" });
      expect(forbidden.ok).toBe(false);
      service.setLocalRole(BUILT_IN_ROLES.host_owner);

      // Empty contact returns plain error without throwing
      const emptyContact = await service.requestServiceKey({ contact: "   " });
      expect(emptyContact.ok).toBe(false);

      // Successful unauthenticated key request stores keyRequestedAt only, never contact/note
      const secretContact = "private-td-contact@example.org";
      const secretNote = "secret organizer note";
      const okRes = await service.requestServiceKey({
        contact: secretContact,
        note: secretNote,
      });
      expect(okRes).toEqual({ ok: true, requestedAt: "2026-11-24T09:15:00.000Z" });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.url).toBe("http://127.0.0.1:8787/v1/host/key-request");
      expect(requests[0]!.method).toBe("POST");
      expect(requests[0]!.auth).toBeUndefined();
      expect(JSON.parse(requests[0]!.body)).toEqual({
        schema: SCHEMA_VERSION,
        slug: "req-open",
        contact: secretContact,
        note: secretNote,
      });

      const settingsAfter = await service.getOnlineSettings();
      expect(settingsAfter.keyRequestedAt).toBe("2026-11-24T09:15:00.000Z");

      const stateText = JSON.stringify(await service.getState());
      const changelogText = JSON.stringify(await service.getChangelog());
      const onlineText = JSON.stringify(settingsAfter);
      expect(stateText).not.toContain(secretContact);
      expect(stateText).not.toContain(secretNote);
      expect(changelogText).not.toContain(secretContact);
      expect(changelogText).not.toContain(secretNote);
      expect(onlineText).not.toContain(secretContact);
      expect(onlineText).not.toContain(secretNote);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.SIMPLETAB_BALLOTS_URL;
      } else {
        process.env.SIMPLETAB_BALLOTS_URL = prevEnv;
      }
    }
  });

  it("adopts storedHostNumber once when HOST_STALE has unclaimed: true across permits, inbox, ack, head publish, and close, and enforces all guards", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-adopt-"));
    tempDirs.push(tmp);
    const { engine, ids } = await createSeededEngine(tmp);
    cleanups.push(() => engine.close());

    let hostNumber = 1;
    let adoptCount = 0;
    let responseMode:
      | "unclaimed_once"
      | "claimed_false"
      | "missing_unclaimed"
      | "equal_number"
      | "always_unclaimed" = "unclaimed_once";
    const seenHostNumbers: number[] = [];

    const fetchClient: CredentialsFetchClient = {
      async fetch(_name, req: CredentialsFetchRequest): Promise<CredentialsFetchResponse> {
        const sent = Number(req.hostHeaders?.hostNumber ?? 0);
        seenHostNumbers.push(sent);

        if (responseMode === "claimed_false") {
          return {
            status: 409,
            headers: {},
            body: JSON.stringify({
              code: "HOST_STALE",
              message: "Already claimed",
              storedHostNumber: 4,
              unclaimed: false,
            }),
          };
        }
        if (responseMode === "missing_unclaimed") {
          return {
            status: 409,
            headers: {},
            body: JSON.stringify({
              code: "HOST_STALE",
              message: "Already claimed",
              storedHostNumber: 4,
            }),
          };
        }
        if (responseMode === "equal_number") {
          return {
            status: 409,
            headers: {},
            body: JSON.stringify({
              code: "HOST_STALE",
              message: "Equal or lower",
              storedHostNumber: hostNumber,
              unclaimed: true,
            }),
          };
        }
        if (responseMode === "always_unclaimed" || (responseMode === "unclaimed_once" && sent < 2)) {
          return {
            status: 409,
            headers: {},
            body: JSON.stringify({
              code: "HOST_STALE",
              message: "Reissued key unclaimed",
              storedHostNumber: sent + 1,
              unclaimed: true,
            }),
          };
        }

        if (req.path === "/v1/host/permits") {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, roundId: ids.roundId, version: 1, open: true }),
          };
        }
        if (req.path.startsWith("/v1/host/inbox")) {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, items: [], next: null, scanned: 0 }),
          };
        }
        if (req.path === "/v1/host/ack") {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, ackedThrough: 5 }),
          };
        }
        if (req.path === "/v1/host/head") {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              schema: SCHEMA_VERSION,
              seq: 1,
              headHash: "a".repeat(64),
              publishedAt: "2026-11-24T10:00:00.000Z",
            }),
          };
        }
        if (req.path === "/v1/host/close") {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, slug: ids.slug, status: "closed" }),
          };
        }
        throw new Error(`Unexpected path ${req.path}`);
      },
    };

    const client = new ServiceClient({
      fetchClient,
      getHostIdentity: () => ({ hostNumber, hostId: "h-1", hostRank: 1 }),
      adoptHostNumber: (next) => {
        adoptCount += 1;
        hostNumber = next;
        return true;
      },
    });

    const permit = (await buildPermitUpload(engine.getState()!, ids.roundId, 1))!;

    // Works for permits, inbox, ack, head publish, and close via ONE shared retry mechanism.
    for (const invoke of [
      () => client.uploadPermit(permit),
      () => client.fetchInbox(0),
      () => client.ackInbox(5),
      () => client.publishHead({ schema: SCHEMA_VERSION, seq: 1, headHash: "a".repeat(64) }),
      () => client.closeTournament(),
    ]) {
      hostNumber = 1;
      adoptCount = 0;
      seenHostNumbers.length = 0;
      responseMode = "unclaimed_once";
      const res = await invoke();
      expect(res.ok).toBe(true);
      expect(adoptCount).toBe(1);
      expect(hostNumber).toBe(2);
      expect(seenHostNumbers).toEqual([1, 2]);
    }

    // Never adopt when unclaimed is false
    hostNumber = 1;
    adoptCount = 0;
    responseMode = "claimed_false";
    const falseRes = await client.fetchInbox(0);
    expect(falseRes).toMatchObject({ ok: false, kind: "HOST_STALE", unclaimed: false, storedHostNumber: 4 });
    expect(adoptCount).toBe(0);
    expect(hostNumber).toBe(1);

    // Never adopt when unclaimed is missing
    responseMode = "missing_unclaimed";
    const missingRes = await client.fetchInbox(0);
    expect(missingRes).toMatchObject({ ok: false, kind: "HOST_STALE", storedHostNumber: 4 });
    expect((missingRes as { unclaimed?: boolean }).unclaimed).toBeUndefined();
    expect(adoptCount).toBe(0);

    // Never adopt when storedHostNumber is not greater than ours
    hostNumber = 3;
    responseMode = "equal_number";
    const equalRes = await client.fetchInbox(0);
    expect(equalRes).toMatchObject({ ok: false, kind: "HOST_STALE", unclaimed: true, storedHostNumber: 3 });
    expect(adoptCount).toBe(0);
    expect(hostNumber).toBe(3);

    // Never adopt a second time in the same request cycle
    hostNumber = 1;
    adoptCount = 0;
    seenHostNumbers.length = 0;
    responseMode = "always_unclaimed";
    const twiceRes = await client.fetchInbox(0);
    expect(twiceRes).toMatchObject({ ok: false, kind: "HOST_STALE", unclaimed: true, storedHostNumber: 3 });
    expect(adoptCount).toBe(1);
    expect(hostNumber).toBe(2);
    expect(seenHostNumbers).toEqual([1, 2]);
  });

  it("persists adopted host_number, resumes paused sync on pullNow / ballotsOrigin change, and refuses adoption when replaced", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-host-recover-"));
    tempDirs.push(tmp);
    const prevEnv = process.env.SIMPLETAB_BALLOTS_URL;
    delete process.env.SIMPLETAB_BALLOTS_URL;

    let serverStoredHostNumber = 1;
    let serverHostId: string | null = null;
    let serverKey = "tk_initial_key_0123456789abcdef";
    let serverMode: "normal" | "revoked" | "offline" = "normal";

    const vault = new CredentialsVault({
      getStorageDir: () => path.join(tmp, "vault"),
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, "utf8"),
      decryptString: (buf) => buf.toString("utf8"),
      fetchImpl: async (input, init) => {
        if (serverMode === "offline") {
          throw new Error("network down");
        }
        const headers = new Headers(init?.headers);
        const url = new URL(String(input));
        const auth = headers.get("Authorization");
        if (auth !== `Bearer ${serverKey}`) {
          return new Response(
            JSON.stringify({ code: "AUTH_INVALID", message: "Invalid tournament key" }),
            { status: 401, headers: { "content-type": "application/json" } },
          );
        }
        if (serverMode === "revoked") {
          return new Response(
            JSON.stringify({ code: "KEY_REVOKED", message: "Revoked" }),
            { status: 403, headers: { "content-type": "application/json" } },
          );
        }

        const reqNum = Number(headers.get("X-Host-Number") ?? "0");
        const reqHostId = headers.get("X-Host-Id") ?? "";
        const unclaimed = serverHostId === null;
        if (reqNum < serverStoredHostNumber || (reqNum === serverStoredHostNumber && !unclaimed && reqHostId !== serverHostId)) {
          return new Response(
            JSON.stringify({
              code: "HOST_STALE",
              message: "Stale host number",
              storedHostNumber: serverStoredHostNumber,
              unclaimed,
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          );
        }
        serverStoredHostNumber = reqNum;
        serverHostId = reqHostId;

        if (url.pathname === "/v1/host/inbox") {
          return new Response(
            JSON.stringify({ schema: SCHEMA_VERSION, items: [], next: null, scanned: 0 }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.pathname === "/v1/status") {
          return new Response(
            JSON.stringify({ schema: SCHEMA_VERSION, items: [], shareLeft: 250 }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ schema: SCHEMA_VERSION, slug: "recover-open", status: "closed" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    const bridge = createTestCredentialsIpcBridge(vault);
    cleanups.push(() => bridge.dispose());

    const service = new HostServiceImpl();
    cleanups.push(() => service.onStop());
    service.setCredentialsFetchClient(bridge.client);

    try {
      const created = await service.createTournament({
        name: "Recover Open",
        slug: "recover-open",
        format: "bp",
        presetId: "bp",
        prelimRounds: 1,
        directory: tmp,
      });

      // 1. Missing address -> NO_SERVICE_URL, then setting ballotsOrigin resumes automatically
      await service.updateOnlineSettings({ ballotPortal: true });
      expect((await service.pullNow()).pausedReason).toBe("NO_SERVICE_URL");

      await service.updateOnlineSettings({ ballotsOrigin: "https://ballots.example.org" });
      await vi.waitFor(async () => {
        expect((await service.getSyncStatus()).pausedReason).toBe("NO_KEY");
      });

      // 2. Saving key + Pull now resumes from NO_KEY
      await vault.set("tournamentKey", serverKey);
      const activeAfterKey = await service.pullNow();
      expect(activeAfterKey.active).toBe(true);
      expect(activeAfterKey.hostNumber).toBe(1);

      // 3. KEY_REVOKED pauses, then replacing key + Pull now recovers
      serverMode = "revoked";
      expect((await service.pullNow()).pausedReason).toBe("KEY_REVOKED");
      serverMode = "normal";
      expect((await service.pullNow()).active).toBe(true);

      // 4. Key reissue raises storedHostNumber and clears host_id -> Pull now adopts 2 and persists in DB
      serverKey = "tk_reissued_key_0123456789abcdef";
      serverStoredHostNumber = 2;
      serverHostId = null;
      await vault.set("tournamentKey", serverKey);
      const adoptedStatus = await service.pullNow();
      expect(adoptedStatus.active).toBe(true);
      expect(adoptedStatus.hostNumber).toBe(2);
      expect((await service.status()).hostNumber).toBe(2);

      // Reopen tournament: host_number 2 persisted in SQLite meta
      const reopened = await service.openTournament(created.dbPath);
      expect(reopened.hostNumber).toBe(2);
      expect((await service.getSyncStatus()).hostNumber).toBe(2);

      // 5. Replaced/read-only host must NEVER adopt a higher hostNumber
      const db = (service as unknown as { engine: { database: any } }).engine.database;
      db.prepare("INSERT INTO meta(key, value) VALUES ('replaced_by', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
        JSON.stringify({ hostNumber: 3, hostRank: 1, at: "2026-11-24T10:00:00.000Z", forkSeq: 0 }),
      );
      await service.openTournament(created.dbPath);
      serverStoredHostNumber = 5;
      serverHostId = null;
      const replacedPull = await service.pullNow();
      expect(replacedPull.active).toBe(false);
      expect(replacedPull.pausedReason).toBe("HOST_STALE");
      expect(replacedPull.hostNumber).toBe(2);
      expect((await service.status()).hostNumber).toBe(2);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.SIMPLETAB_BALLOTS_URL;
      } else {
        process.env.SIMPLETAB_BALLOTS_URL = prevEnv;
      }
    }
  });

  it("enforces host-only/credentials.manage on closeOnlineBallots, refuses when final pull fails, closes online and stops polling", async () => {
    vi.useFakeTimers();
    const tmp = mkdtempSync(path.join(os.tmpdir(), "simpletab-close-online-"));
    tempDirs.push(tmp);

    const calls: string[] = [];
    let inboxFail = true;
    let closeFail = false;

    const service = new HostServiceImpl();
    cleanups.push(() => service.onStop());
    service.setClock(() => new Date("2026-11-24T20:00:00.000Z"));
    service.setCredentialsFetchClient({
      async fetch(_name, req) {
        calls.push(`${req.method} ${req.path}`);
        if (req.path.startsWith("/v1/host/inbox")) {
          if (inboxFail) {
            return {
              status: 503,
              headers: {},
              body: JSON.stringify({ code: "INTERNAL", message: "Service offline" }),
            };
          }
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, items: [], next: null, scanned: 0 }),
          };
        }
        if (req.path.startsWith("/v1/status")) {
          return { status: 200, headers: {}, body: JSON.stringify({ schema: SCHEMA_VERSION, items: [], shareLeft: 300 }) };
        }
        if (req.path === "/v1/host/close") {
          if (closeFail) {
            return { status: 500, headers: {}, body: JSON.stringify({ code: "INTERNAL", message: "Close error" }) };
          }
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ schema: SCHEMA_VERSION, slug: "close-open", status: "closed" }),
          };
        }
        return { status: 200, headers: {}, body: JSON.stringify({ schema: SCHEMA_VERSION }) };
      },
    });

    const created = await service.createTournament({
      name: "Close Open",
      slug: "close-open",
      format: "bp",
      presetId: "bp",
      prelimRounds: 1,
      directory: tmp,
    });
    await service.updateOnlineSettings({
      ballotsOrigin: "https://ballots.example.org",
      ballotPortal: true,
    });
    // Wait for the automatic pull triggered by setting ballotsOrigin while portal is on.
    await vi.waitFor(() => {
      expect(calls.length).toBeGreaterThan(0);
    });
    calls.length = 0;

    // Non-host-owner is refused
    service.setLocalRole(BUILT_IN_ROLES.tab_director);
    const nonOwner = await service.closeOnlineBallots();
    expect(nonOwner.ok).toBe(false);
    expect(calls).toEqual([]);
    service.setLocalRole(BUILT_IN_ROLES.host_owner);

    // Final pull fails -> refuse without calling /v1/host/close and mention submissions stay
    const pullFailed = await service.closeOnlineBallots();
    expect(pullFailed.ok).toBe(false);
    if (!pullFailed.ok) {
      expect(pullFailed.error).toContain("Service offline");
      expect(pullFailed.error.toLowerCase()).toContain("stay in the service");
    }
    expect(calls.some((c) => c.includes("/v1/host/close"))).toBe(false);
    expect((await service.getOnlineSettings()).ballotPortal).toBe(true);
    expect((await service.getOnlineSettings()).closedAt).toBeUndefined();

    // Pull succeeds, close endpoint fails -> keeps portal open / closedAt unset
    inboxFail = false;
    closeFail = true;
    const closeFailed = await service.closeOnlineBallots();
    expect(closeFailed.ok).toBe(false);
    expect((await service.getOnlineSettings()).closedAt).toBeUndefined();

    // Close succeeds -> remembers closedAt, switches portal off, stops polling permanently
    closeFail = false;
    calls.length = 0;
    const closed = await service.closeOnlineBallots();
    expect(closed).toEqual({
      ok: true,
      closedAt: "2026-11-24T20:00:00.000Z",
      onlineSettings: expect.objectContaining({
        ballotPortal: false,
        closedAt: "2026-11-24T20:00:00.000Z",
      }),
    });
    expect(calls).toContain("POST /v1/host/close");

    // Reopening portal is refused once closed online
    await expect(service.updateOnlineSettings({ ballotPortal: true })).rejects.toThrow(/closed/i);

    // Advancing timers makes zero sync requests
    const countAfterClose = calls.length;
    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 3);
    expect(calls.length).toBe(countAfterClose);

    // Local tournament remains unaffected and writable
    const localEdit = await service.submit({
      type: "institution.create",
      payload: {
        institution: { id: "inst-post-close", tournamentId: created.state.tournament.id, name: "Still Local", code: "SL" },
      },
    });
    expect(localEdit.ok).toBe(true);

    // Reopening tournament keeps closedAt and does not poll
    await service.openTournament(created.dbPath);
    expect((await service.getOnlineSettings()).closedAt).toBe("2026-11-24T20:00:00.000Z");
    expect((await service.getSyncStatus()).enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 2);
    expect(calls.length).toBe(countAfterClose);
  });
});
