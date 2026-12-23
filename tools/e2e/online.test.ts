import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createNetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { base64UrlEncode, deriveKeys, proof, verifier } from "@simpletab/core/crypto";
import type { OpRequest } from "@simpletab/core/ops";
import {
  parseManifest,
  parsePublicHeadsResponse,
  SCHEMA_VERSION,
  type Submission,
} from "@simpletab/core/wire";
import { afterAll, describe, expect, it, vi } from "vitest";
import { pagesAssetHash } from "../../packages/host/src/electron-main/cloudflare-pages";
import { CredentialsVault } from "../../packages/host/src/electron-main/credentials-store";
import { HostServiceImpl } from "../../packages/host/src/node/host-service";
import { createTestPagesDeployIpcBridge } from "../../packages/host/src/node/publish/pages-deploy-client";
import { createTestCredentialsIpcBridge } from "../../packages/host/src/node/sync/credentials-ipc-client";
import { ServiceClient } from "../../packages/host/src/node/sync/service-client";
import {
  buildPrivateUrlsRegeneratePayload,
  resolveParticipantLinks,
} from "../../packages/tab-ui/src/browser/lib/links-generator";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BALLOTS_DIR = path.resolve(HERE, "../../../simpletab-ballots");
const WRANGLER_CLI = path.join(BALLOTS_DIR, "node_modules", "wrangler", "bin", "wrangler.js");
const SKIP_REASON = !existsSync(BALLOTS_DIR)
  ? `../simpletab-ballots not found at ${BALLOTS_DIR}`
  : !existsSync(path.join(BALLOTS_DIR, "node_modules"))
    ? `../simpletab-ballots/node_modules not found at ${BALLOTS_DIR}`
    : !existsSync(WRANGLER_CLI)
      ? `wrangler not found at ${WRANGLER_CLI}`
      : null;

if (SKIP_REASON !== null) {
  console.info(`[online.test] Skipping online e2e test: ${SKIP_REASON}`);
}

function removeTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "EPERM" || error.code === "EBUSY")
    ) {
      return;
    }
    throw error;
  }
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        server.close(() => reject(new Error("Expected TCP address")));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function killProcessTree(pid: number | undefined): void {
  if (pid === undefined || pid <= 0) {
    return;
  }
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      // Process may already have exited.
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Ignore already exited.
    }
  }
}

function runWrangler(args: string[]): void {
  execFileSync(process.execPath, [WRANGLER_CLI, ...args], {
    cwd: BALLOTS_DIR,
    stdio: "pipe",
    encoding: "utf8",
  });
}

async function startWranglerWorker(persistDir: string): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  runWrangler([
    "d1",
    "migrations",
    "apply",
    "simpletab-ballots",
    "--local",
    "--persist-to",
    persistDir,
    "-y",
  ]);
  runWrangler([
    "d1",
    "execute",
    "simpletab-ballots",
    "--local",
    "--persist-to",
    persistDir,
    "--yes",
    "--command",
    "INSERT INTO admins (email, added_at) VALUES ('admin@example.org', '2026-11-24T00:00:00.000Z')",
  ]);

  const port = await getFreePort();
  const inspectorPort = await getFreePort();
  const workerUrl = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(
    process.execPath,
    [
      WRANGLER_CLI,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--show-interactive-dev-session",
      "false",
      "--persist-to",
      persistDir,
      "--var",
      "DEV_ADMIN_EMAIL:admin@example.org",
    ],
    {
      cwd: BALLOTS_DIR,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let logs = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });

  const stop = async (): Promise<void> => {
    killProcessTree(child.pid);
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, 2000);
      timer.unref();
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  const deadline = Date.now() + 45_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await stop();
      throw new Error(`wrangler dev exited early (${child.exitCode}):\n${logs}`);
    }
    try {
      const res = await fetch(`${workerUrl}/v1/heads/probe-not-found`);
      if (res.status > 0) {
        ready = true;
        break;
      }
    } catch {
      // Still starting up.
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!ready) {
    await stop();
    throw new Error(`wrangler dev did not become ready within 45s:\n${logs}`);
  }

  return { url: workerUrl, stop };
}

async function startWorkerWithPermit(
  persistDir: string,
  forms: Array<"ballot" | "feedback" | "checkin">,
): Promise<{
  worker: { url: string; stop: () => Promise<void> };
  slug: string;
  lookupId: string;
  authKeyBytes: Uint8Array;
}> {
  const worker = await startWranglerWorker(persistDir);
  try {
    const slug = `permit-e2e-${Date.now()}`;
    const keyRequest = await fetch(`${worker.url}/v1/host/key-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schema: SCHEMA_VERSION,
        slug,
        contact: "e2e-organizer@example.org",
        note: "permit e2e",
      }),
    });
    expect(keyRequest.status).toBe(201);
    const requested = (await keyRequest.json()) as { id: string };
    const approval = await fetch(
      `${worker.url}/admin/key-requests/${encodeURIComponent(requested.id)}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participants: 20 }),
      },
    );
    expect(approval.status).toBe(201);
    const approved = (await approval.json()) as { key: string };

    const lookupId = "aabcdefghjkmn";
    const authKeyBytes = new Uint8Array(16).fill(0x42);
    const keys = await deriveKeys(authKeyBytes, slug);
    const uploaded = await fetch(`${worker.url}/v1/host/permits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${approved.key}`,
        "X-Host-Number": "1",
        "X-Host-Id": "permit-e2e-host",
        "X-Host-Rank": "1",
      },
      body: JSON.stringify({
        schema: SCHEMA_VERSION,
        roundId: "r-1",
        version: 1,
        open: true,
        timeZone: "UTC",
        entries: [
          {
            lookupId,
            verifier: await verifier(keys.authKey),
            roomId: "d-1",
            forms,
          },
        ],
      }),
    });
    expect(uploaded.status).toBe(200);
    return { worker, slug, lookupId, authKeyBytes: keys.authKey };
  } catch (error) {
    await worker.stop();
    throw error;
  }
}

async function postPermitSubmission(options: {
  worker: { url: string };
  slug: string;
  lookupId: string;
  authKeyBytes: Uint8Array;
  submissionId: string;
  type: string;
  payload: Record<string, unknown>;
}): Promise<Response> {
  return fetch(`${options.worker.url}/v1/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schema: SCHEMA_VERSION,
      slug: options.slug,
      submissionId: options.submissionId,
      type: options.type,
      roundId: "r-1",
      lookupId: options.lookupId,
      authKey: base64UrlEncode(options.authKeyBytes),
      proof: await proof(
        options.authKeyBytes,
        options.submissionId,
        options.payload,
      ),
      payload: options.payload,
    }),
  });
}

function makeFakeJwt(expSecondsFromNow: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow }),
  ).toString("base64url");
  return `${header}.${payload}.fake-sig`;
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

interface FakeCloudflareServer {
  apiBase: string;
  cdnOrigin: string;
  stepsObserved: string[];
  fetchForCdn: typeof fetch;
  close: () => Promise<void>;
}

async function startFakeCloudflareServer(options: {
  accountId: string;
  projectName: string;
  cdnHost: string;
  expectedToken: string;
}): Promise<FakeCloudflareServer> {
  const { accountId, projectName, cdnHost, expectedToken } = options;
  const uploadJwt = makeFakeJwt(3600);
  const uploadedAssets = new Map<string, { bytes: Buffer; contentType: string }>();
  const deployedSite = new Map<string, { bytes: Buffer; contentType: string }>();
  const stepsObserved: string[] = [];

  const sendJson = (
    res: ServerResponse,
    status: number,
    payload: unknown,
  ): void => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    const auth = req.headers.authorization;
    const projectPrefix = `/client/v4/accounts/${accountId}/pages/projects/${projectName}`;

    try {
      if (method === "GET" && url.pathname === `${projectPrefix}/upload-token`) {
        if (auth !== `Bearer ${expectedToken}`) {
          sendJson(res, 401, {
            success: false,
            errors: [{ code: 10000, message: "Invalid API token" }],
          });
          return;
        }
        stepsObserved.push("upload-token");
        sendJson(res, 200, { success: true, errors: [], result: { jwt: uploadJwt } });
        return;
      }

      if (method === "POST" && url.pathname === "/client/v4/pages/assets/check-missing") {
        if (auth !== `Bearer ${uploadJwt}`) {
          sendJson(res, 401, {
            success: false,
            errors: [{ code: 8000013, message: "Invalid upload JWT" }],
          });
          return;
        }
        const body = JSON.parse((await readRequestBody(req)).toString("utf8")) as {
          hashes?: unknown;
        };
        if (!Array.isArray(body.hashes) || body.hashes.some((h) => typeof h !== "string")) {
          sendJson(res, 400, {
            success: false,
            errors: [{ code: 8000000, message: "hashes must be string[]" }],
          });
          return;
        }
        stepsObserved.push("check-missing");
        const missing = (body.hashes as string[]).filter((h) => !uploadedAssets.has(h));
        sendJson(res, 200, { success: true, errors: [], result: missing });
        return;
      }

      if (method === "POST" && url.pathname === "/client/v4/pages/assets/upload") {
        if (auth !== `Bearer ${uploadJwt}`) {
          sendJson(res, 401, {
            success: false,
            errors: [{ code: 8000013, message: "Invalid upload JWT" }],
          });
          return;
        }
        const items = JSON.parse((await readRequestBody(req)).toString("utf8")) as Array<{
          key?: unknown;
          value?: unknown;
          metadata?: { contentType?: unknown };
          base64?: unknown;
        }>;
        if (!Array.isArray(items)) {
          sendJson(res, 400, {
            success: false,
            errors: [{ code: 8000000, message: "Expected asset array" }],
          });
          return;
        }
        for (const item of items) {
          if (
            typeof item.key !== "string" ||
            typeof item.value !== "string" ||
            item.base64 !== true
          ) {
            sendJson(res, 400, {
              success: false,
              errors: [{ code: 8000000, message: "Malformed asset item" }],
            });
            return;
          }
          const bytes = Buffer.from(item.value, "base64");
          const contentType =
            typeof item.metadata?.contentType === "string"
              ? item.metadata.contentType
              : "application/octet-stream";
          uploadedAssets.set(item.key, { bytes, contentType });
        }
        stepsObserved.push("upload");
        sendJson(res, 200, { success: true, errors: [], result: { count: items.length } });
        return;
      }

      if (method === "POST" && url.pathname === "/client/v4/pages/assets/upsert-hashes") {
        if (auth !== `Bearer ${uploadJwt}`) {
          sendJson(res, 401, {
            success: false,
            errors: [{ code: 8000013, message: "Invalid upload JWT" }],
          });
          return;
        }
        const body = JSON.parse((await readRequestBody(req)).toString("utf8")) as {
          hashes?: unknown;
        };
        if (
          !Array.isArray(body.hashes) ||
          body.hashes.some((h) => typeof h !== "string" || !uploadedAssets.has(h))
        ) {
          sendJson(res, 400, {
            success: false,
            errors: [{ code: 8000000, message: "upsert-hashes referenced missing asset" }],
          });
          return;
        }
        stepsObserved.push("upsert-hashes");
        sendJson(res, 200, { success: true, errors: [], result: true });
        return;
      }

      if (method === "POST" && url.pathname === `${projectPrefix}/deployments`) {
        if (auth !== `Bearer ${expectedToken}`) {
          sendJson(res, 401, {
            success: false,
            errors: [{ code: 10000, message: "Invalid API token" }],
          });
          return;
        }
        const rawBody = await readRequestBody(req);
        const request = new Request(`http://127.0.0.1${url.pathname}`, {
          method: "POST",
          headers: req.headers as Record<string, string>,
          body: new Uint8Array(rawBody),
        });
        const form = await request.formData();
        const manifestRaw = form.get("manifest");
        if (typeof manifestRaw !== "string") {
          sendJson(res, 400, {
            success: false,
            errors: [{ code: 8000000, message: "Missing manifest field" }],
          });
          return;
        }
        const manifestMap = JSON.parse(manifestRaw) as Record<string, string>;
        const nextSite = new Map<string, { bytes: Buffer; contentType: string }>();
        for (const [sitePath, hash] of Object.entries(manifestMap)) {
          const uploaded = uploadedAssets.get(hash);
          if (!uploaded) {
            sendJson(res, 400, {
              success: false,
              errors: [{ code: 8000000, message: `Missing uploaded hash for ${sitePath}` }],
            });
            return;
          }
          const relName = sitePath.replace(/^\/+/, "");
          const computedHash = pagesAssetHash(uploaded.bytes, relName);
          if (computedHash !== hash) {
            sendJson(res, 400, {
              success: false,
              errors: [
                {
                  code: 8000000,
                  message: `Hash mismatch for ${sitePath}: expected ${hash}, got ${computedHash}`,
                },
              ],
            });
            return;
          }
          nextSite.set(sitePath, uploaded);
        }

        if (!nextSite.has("/manifest.json")) {
          sendJson(res, 400, {
            success: false,
            errors: [{ code: 8000000, message: "Manifest missing /manifest.json" }],
          });
          return;
        }

        deployedSite.clear();
        for (const [k, v] of nextSite.entries()) {
          deployedSite.set(k, v);
        }
        stepsObserved.push("deployments");
        sendJson(res, 200, {
          success: true,
          errors: [],
          result: { id: `dep-${stepsObserved.length}`, url: `https://${cdnHost}/` },
        });
        return;
      }

      if (method === "GET" && !url.pathname.startsWith("/client/v4/")) {
        const asset = deployedSite.get(url.pathname);
        if (!asset) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Not found");
          return;
        }
        res.writeHead(200, { "Content-Type": asset.contentType });
        res.end(asset.bytes);
        return;
      }

      sendJson(res, 404, {
        success: false,
        errors: [{ code: 10000, message: `Unhandled route ${method} ${url.pathname}` }],
      });
    } catch (error) {
      sendJson(res, 500, {
        success: false,
        errors: [
          {
            code: 10000,
            message: error instanceof Error ? error.message : String(error),
          },
        ],
      });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr === "string") {
    throw new Error("Expected TCP server address");
  }
  const baseOrigin = `http://127.0.0.1:${addr.port}`;

  const fetchForCdn: typeof fetch = (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:" && parsed.hostname === cdnHost) {
      return globalThis.fetch(`${baseOrigin}${parsed.pathname}${parsed.search}`, init);
    }
    return globalThis.fetch(input, init);
  };

  return {
    apiBase: `${baseOrigin}/client/v4`,
    cdnOrigin: baseOrigin,
    stepsObserved,
    fetchForCdn,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe.skipIf(SKIP_REASON !== null)(
  `online end-to-end (${SKIP_REASON ?? "wrangler + host + phone"})`,
  { timeout: 90_000 },
  () => {
    const cleanups: Array<() => Promise<void> | void> = [];

    afterAll(async () => {
      for (const fn of cleanups.splice(0).reverse()) {
        await fn();
      }
    });

    it("a check-in that is not allowed is refused by the Worker", async () => {
      const rootDir = mkdtempSync(path.join(os.tmpdir(), "simpletab-checkin-refusal-e2e-"));
      let worker: Awaited<ReturnType<typeof startWorkerWithPermit>>["worker"] | undefined;
      try {
        const fixture = await startWorkerWithPermit(
          path.join(rootDir, "wrangler-state"),
          ["ballot"],
        );
        worker = fixture.worker;
        const response = await postPermitSubmission({
          ...fixture,
          submissionId: "00000000000000000000000001",
          type: "checkin",
          payload: { formId: "checkin-r-1", roundId: "r-1", available: true },
        });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: "FORM_NOT_ALLOWED" });
      } finally {
        await worker?.stop();
        removeTempDir(rootDir);
      }
    });

    it("a refused entry does not block the next ballot", async () => {
      const rootDir = mkdtempSync(path.join(os.tmpdir(), "simpletab-next-ballot-e2e-"));
      let worker: Awaited<ReturnType<typeof startWorkerWithPermit>>["worker"] | undefined;
      try {
        const fixture = await startWorkerWithPermit(
          path.join(rootDir, "wrangler-state"),
          ["ballot"],
        );
        worker = fixture.worker;
        const refused = await postPermitSubmission({
          ...fixture,
          submissionId: "00000000000000000000000002",
          type: "checkin",
          payload: { formId: "checkin-r-1", roundId: "r-1", available: true },
        });
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ code: "FORM_NOT_ALLOWED" });

        const ballot = await postPermitSubmission({
          ...fixture,
          submissionId: "00000000000000000000000003",
          type: "ballot",
          payload: { debateId: "d-1", ranks: [1, 2, 3, 4] },
        });
        expect(ballot.status).toBe(200);
        expect(await ballot.json()).toMatchObject({
          status: "received",
          submissionId: "00000000000000000000000003",
        });
      } finally {
        await worker?.stop();
        removeTempDir(rootDir);
      }
    });

    it("runs key request, admin approval, permits, publish, phone outbox, host pull, rejections, and close", async () => {
      const rootDir = mkdtempSync(path.join(os.tmpdir(), "simpletab-online-e2e-"));
      cleanups.push(() => removeTempDir(rootDir));

      const persistDir = path.join(rootDir, "wrangler-state");
      const vaultDir = path.join(rootDir, "vault");
      const dbDir = path.join(rootDir, "host-db");

      // Load fake-indexeddb and the real phone app modules from ../simpletab-ballots.
      await import(
        pathToFileURL(
          path.join(BALLOTS_DIR, "node_modules", "fake-indexeddb", "auto", "index.mjs"),
        ).href
      );
      const phoneBundle = (await import(
        pathToFileURL(path.join(BALLOTS_DIR, "app", "src", "bundle.ts")).href
      )) as {
        parseParticipantUrl: (href: string) => { ok: true; value: any } | { ok: false; error: Error };
        loadManifest: (cdnHost: string, fetchImpl?: typeof fetch) => Promise<any>;
        openParticipantRound: (params: any) => Promise<any>;
        loadForms: (cdnHost: string, formsFile: string, fetchImpl?: typeof fetch) => Promise<any>;
      };
      const phoneOutbox = (await import(
        pathToFileURL(path.join(BALLOTS_DIR, "app", "src", "outbox.ts")).href
      )) as {
        OutboxManager: new (options?: { now?: () => number }) => any;
      };

      const accountId = "0123456789abcdef0123456789abcdef";
      const projectName = "online-e2e";
      const cdnHost = "online-e2e.pages.dev";
      const cdnToken = "cf_pages_e2e_token_0123456789abcdef";

      const [worker, cfServer] = await Promise.all([
        startWranglerWorker(persistDir),
        startFakeCloudflareServer({
          accountId,
          projectName,
          cdnHost,
          expectedToken: cdnToken,
        }),
      ]);
      cleanups.push(() => cfServer.close());
      cleanups.push(() => worker.stop());

      const vault = new CredentialsVault({
        getStorageDir: () => vaultDir,
        isEncryptionAvailable: () => true,
        encryptString: (plain) =>
          Buffer.from(`ENC:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8"),
        decryptString: (encrypted) => {
          const text = encrypted.toString("utf8");
          if (!text.startsWith("ENC:")) throw new Error("Bad ciphertext");
          return Buffer.from(text.slice(4), "base64").toString("utf8");
        },
        fetchImpl: (input, init) => globalThis.fetch(input, init),
      });
      await vault.set("cdnToken", cdnToken);

      const credBridge = createTestCredentialsIpcBridge(vault);
      cleanups.push(() => credBridge.dispose());

      const deployBridge = createTestPagesDeployIpcBridge({
        getToken: async () => vault.readSecretForElectronMain("cdnToken"),
        apiBase: cfServer.apiBase,
        fetchImpl: (input, init) => globalThis.fetch(input, init),
      });
      cleanups.push(() => deployBridge.dispose());

      const host = new HostServiceImpl();
      cleanups.push(() => host.onStop());
      host.setCredentialsFetchClient(credBridge.client);
      host.setPagesDeployer(deployBridge.deployer);
      host.setPublishFetch(
        cfServer.fetchForCdn as unknown as Parameters<HostServiceImpl["setPublishFetch"]>[0],
      );

      const slug = "online-e2e-2026";
      const created = await host.createTournament({
        name: "Online E2E Open",
        slug,
        format: "bp",
        presetId: "bp",
        prelimRounds: 1,
        directory: dbDir,
      });
      expect(created.status.open).toBe(true);

      await host.updateOnlineSettings({
        ballotsOrigin: worker.url,
        cdnHost,
        cloudflareAccountId: accountId,
        pagesProject: projectName,
      });

      // 1. Host requests a tournament key.
      const contact = "e2e-organizer@example.org";
      const note = "Online E2E tournament";
      const keyReqRes = await host.requestServiceKey({ contact, note });
      expect(keyReqRes.ok).toBe(true);
      const settingsAfterReq = await host.getOnlineSettings();
      expect(settingsAfterReq.keyRequestedAt).toBeTruthy();

      const stateJson = JSON.stringify(await host.getState());
      const changelogJson = JSON.stringify(await host.getChangelog());
      expect(stateJson).not.toContain(contact);
      expect(changelogJson).not.toContain(contact);

      // 2. Admin approves through the /admin JSON route.
      const pendingListRes = await fetch(`${worker.url}/admin/key-requests?status=pending`);
      expect(pendingListRes.status).toBe(200);
      const pendingList = (await pendingListRes.json()) as {
        items: Array<{ id: string; slug: string; contact: string; note: string }>;
      };
      const pendingItem = pendingList.items.find((item) => item.slug === slug);
      expect(pendingItem).toBeDefined();
      expect(pendingItem!.contact).toBe(contact);

      const approveRes = await fetch(
        `${worker.url}/admin/key-requests/${encodeURIComponent(pendingItem!.id)}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ participants: 20 }),
        },
      );
      expect(approveRes.status).toBe(201);
      const approved = (await approveRes.json()) as {
        slug: string;
        key: string;
        hostNumber: number;
      };
      expect(approved.slug).toBe(slug);
      expect(approved.key.length).toBeGreaterThan(16);

      // 3. Save tournament key in the vault.
      await vault.set("tournamentKey", approved.key);

      // 4. Seed teams, adjudicators, venue, generate links, draw & release Round 1.
      const tId = created.state.tournament.id;
      const r1 = created.state.rounds[0]!;
      const teams = [
        { id: "team-og", name: "Oxford A", s1: "Alice", s2: "Bob" },
        { id: "team-oo", name: "Cambridge A", s1: "Cara", s2: "Dan" },
        { id: "team-cg", name: "Yale A", s1: "Eli", s2: "Fay" },
        { id: "team-co", name: "Harvard A", s1: "Gus", s2: "Hana" },
      ];
      for (const team of teams) {
        const res = await host.submit({
          type: "team.create",
          payload: {
            team: {
              id: team.id,
              tournamentId: tId,
              name: team.name,
              shortName: team.name.slice(0, 5),
              breakCategories: [],
              speakerCategories: [],
              speakers: [
                { id: `${team.id}-s1`, name: team.s1, teamId: team.id },
                { id: `${team.id}-s2`, name: team.s2, teamId: team.id },
              ],
            },
          },
        });
        expect(res.ok).toBe(true);
      }
      for (const adj of [
        { id: "adj-chair", name: "Chair Judge", baseScore: 9 },
        { id: "adj-pan", name: "Wing Judge", baseScore: 7 },
      ]) {
        const res = await host.submit({
          type: "adjudicator.create",
          payload: {
            adjudicator: {
              id: adj.id,
              tournamentId: tId,
              name: adj.name,
              baseScore: adj.baseScore,
              trainee: false,
              independent: false,
              conflicts: [],
            },
          },
        });
        expect(res.ok).toBe(true);
      }
      expect(
        (
          await host.submit({
            type: "venue.create",
            payload: { venue: { id: "v-1", tournamentId: tId, name: "Room 101", priority: 10 } },
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await host.submit({
            type: "settings.update",
            payload: {
              preferences: { feedbackEnabled: true, feedbackPath: "everyone", feedbackMinScore: 1, feedbackMaxScore: 5 },
              simpletab: {},
            },
          })
        ).ok,
      ).toBe(true);

      const stateForLinks = (await host.getState())!;
      const linksPayload = buildPrivateUrlsRegeneratePayload(
        stateForLinks,
        cdnHost,
        worker.url,
        true,
      );
      expect(
        (
          await host.submit({
            type: "private_urls.regenerate",
            payload: linksPayload,
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await host.submit({
            type: "draw.generate",
            payload: { roundId: r1.id, seed: 42 },
          } as OpRequest)
        ).ok,
      ).toBe(true);
      expect(
        (
          await host.submit({
            type: "allocation.auto",
            payload: { roundId: r1.id, panelSize: 2 },
          } as OpRequest)
        ).ok,
      ).toBe(true);
      expect(
        (
          await host.submit({
            type: "draw.release",
            payload: { roundId: r1.id },
          })
        ).ok,
      ).toBe(true);

      // Turn portal + live site ON after seeding so publishNow() isn't delayed by an earlier batch window.
      await host.updateOnlineSettings({
        ballotPortal: true,
        livePublicSite: true,
      });

      // 5. Wait for permit upload and publish site to fake CDN + read back.
      await vi.waitFor(
        async () => {
          const s = await host.getSyncStatus();
          expect(s.lastPushAt).toBeDefined();
        },
        { timeout: 10_000, interval: 50 },
      );

      const pubRes = await host.publishNow();
      expect(pubRes.state).toBe("done");
      expect(cfServer.stepsObserved).toEqual([
        "upload-token",
        "check-missing",
        "upload",
        "upsert-hashes",
        "deployments",
      ]);

      // Read manifest back from fake CDN and verify head hash matches host + /v1/heads/<slug>.
      const cdnManifestRes = await cfServer.fetchForCdn(`https://${cdnHost}/manifest.json`);
      expect(cdnManifestRes.status).toBe(200);
      const parsedCdnManifest = parseManifest(await cdnManifestRes.json());
      expect(parsedCdnManifest.ok).toBe(true);
      if (!parsedCdnManifest.ok) throw new Error("Invalid CDN manifest");
      const hostStatusAfterPub = await host.status();
      expect(parsedCdnManifest.value.site?.headSeq).toBe(hostStatusAfterPub.headSeq);

      const headsRes = await fetch(`${worker.url}/v1/heads/${slug}`);
      expect(headsRes.status).toBe(200);
      const parsedHeads = parsePublicHeadsResponse(await headsRes.json());
      expect(parsedHeads.ok).toBe(true);
      if (!parsedHeads.ok) throw new Error("Invalid /v1/heads response");
      expect(parsedHeads.value.heads.at(-1)?.headHash).toBe(
        parsedCdnManifest.value.site?.headHash,
      );
      expect(parsedHeads.value.heads.at(-1)?.seq).toBe(hostStatusAfterPub.headSeq);

      // 6. Real phone modules open judge and team links, load bundle & forms, submit ballot & feedback.
      const hostState = (await host.getState())!;
      const debate = hostState.debates[0]!;
      const resolvedLinks = resolveParticipantLinks(hostState, cdnHost, worker.url);
      const chairLink = resolvedLinks.find(
        (l) => l.role === "adjudicator" && l.entityId === "adj-chair",
      )!;
      const ogTeamLink = resolvedLinks.find(
        (l) => l.role === "team" && l.entityId === "team-og",
      )!;
      expect(chairLink).toBeDefined();
      expect(ogTeamLink).toBeDefined();

      const outbox = new phoneOutbox.OutboxManager();

      const parsedChair = phoneBundle.parseParticipantUrl(chairLink.url);
      expect(parsedChair.ok).toBe(true);
      if (!parsedChair.ok) throw parsedChair.error;

      const phoneManifest = await phoneBundle.loadManifest(
        parsedChair.value.cdnHost,
        cfServer.fetchForCdn,
      );
      const roundEntry = phoneManifest.rounds[0];
      const openedChair = await phoneBundle.openParticipantRound({
        link: parsedChair.value,
        round: roundEntry,
        fetchImpl: cfServer.fetchForCdn,
      });
      expect(openedChair.status).toBe("ok");

      const formsFile = await phoneBundle.loadForms(
        parsedChair.value.cdnHost,
        roundEntry.formsFile,
        cfServer.fetchForCdn,
      );
      const ballotFormId = `ballot-${debate.id}`;
      expect(openedChair.row.forms).toContain(ballotFormId);
      expect(formsFile.forms[ballotFormId]).toBeDefined();

      const ballotDef = formsFile.forms[ballotFormId];
      const ballotPayload = {
        formId: ballotFormId,
        mode: ballotDef.mode,
        room: openedChair.row.room,
        substitution: false,
        speakerScores: {
          OG: ballotDef.sides.OG.speakers.map((s: any, idx: number) => ({
            speakerId: s.id,
            speakerName: s.name,
            position: idx + 1,
            score: 80 - idx,
          })),
          OO: ballotDef.sides.OO.speakers.map((s: any, idx: number) => ({
            speakerId: s.id,
            speakerName: s.name,
            position: idx + 1,
            score: 78 - idx,
          })),
          CG: ballotDef.sides.CG.speakers.map((s: any, idx: number) => ({
            speakerId: s.id,
            speakerName: s.name,
            position: idx + 1,
            score: 76 - idx,
          })),
          CO: ballotDef.sides.CO.speakers.map((s: any, idx: number) => ({
            speakerId: s.id,
            speakerName: s.name,
            position: idx + 1,
            score: 74 - idx,
          })),
        },
        ranks: { OG: 1, OO: 2, CG: 3, CO: 4 },
        teamScores: {
          OG: { side: "OG", teamId: ballotDef.sides.OG.teamId, rank: 1, points: 3, totalSpeakerScore: 159 },
          OO: { side: "OO", teamId: ballotDef.sides.OO.teamId, rank: 2, points: 2, totalSpeakerScore: 155 },
          CG: { side: "CG", teamId: ballotDef.sides.CG.teamId, rank: 3, points: 1, totalSpeakerScore: 151 },
          CO: { side: "CO", teamId: ballotDef.sides.CO.teamId, rank: 4, points: 0, totalSpeakerScore: 147 },
        },
      };

      const ballotRec = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedChair.value.lookupId,
        formId: ballotFormId,
        type: "ballot",
        payload: ballotPayload,
      });
      const ballotSend = await outbox.sendSubmission(
        ballotRec.submissionId,
        openedChair.keys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(ballotSend.outcome).toBe("received");
      expect(ballotSend.record.state).toBe("received_by_server");

      // Team feedback submission
      const parsedTeam = phoneBundle.parseParticipantUrl(ogTeamLink.url);
      expect(parsedTeam.ok).toBe(true);
      if (!parsedTeam.ok) throw parsedTeam.error;
      const openedTeam = await phoneBundle.openParticipantRound({
        link: parsedTeam.value,
        round: roundEntry,
        fetchImpl: cfServer.fetchForCdn,
      });
      expect(openedTeam.status).toBe("ok");
      const fbFormId = `fb-adj-${debate.id}-team-og`;
      expect(openedTeam.row.forms).toContain(fbFormId);

      const fbRec = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedTeam.value.lookupId,
        formId: fbFormId,
        type: "feedback",
        payload: {
          formId: fbFormId,
          room: openedTeam.row.room,
          targetType: "adjudicator",
          targetId: "adj-chair",
          score: 5,
          answers: {},
        },
      });
      const fbSend = await outbox.sendSubmission(
        fbRec.submissionId,
        openedTeam.keys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(fbSend.outcome).toBe("received");
      expect(fbSend.record.state).toBe("received_by_server");

      // Before host pulls: phone status is received_by_server
      const beforePullChair = await outbox.refreshStatus({
        slug,
        lookupId: parsedChair.value.lookupId,
        apiOrigin: worker.url,
        mode: phoneManifest.ballotCollectionMode,
      });
      expect(
        beforePullChair.find((r: any) => r.submissionId === ballotRec.submissionId)?.state,
      ).toBe("received_by_server");

      // 7. Host pulls -> phone status transitions to received_by_tab_room & ballot/feedback are in host state.
      const pullRes = await host.pullNow();
      expect(pullRes.active).toBe(true);
      expect(pullRes.ackedThrough).toBeGreaterThanOrEqual(2);

      const afterPullChair = await outbox.refreshStatus({
        slug,
        lookupId: parsedChair.value.lookupId,
        apiOrigin: worker.url,
        mode: phoneManifest.ballotCollectionMode,
      });
      expect(
        afterPullChair.find((r: any) => r.submissionId === ballotRec.submissionId)?.state,
      ).toBe("received_by_tab_room");

      const afterPullTeam = await outbox.refreshStatus({
        slug,
        lookupId: parsedTeam.value.lookupId,
        apiOrigin: worker.url,
        mode: phoneManifest.ballotCollectionMode,
      });
      expect(
        afterPullTeam.find((r: any) => r.submissionId === fbRec.submissionId)?.state,
      ).toBe("received_by_tab_room");

      const stateAfterPull = (await host.getState())!;
      expect(stateAfterPull.ballots).toHaveLength(1);
      expect(stateAfterPull.ballots[0]?.debateId).toBe(debate.id);
      expect(stateAfterPull.feedback).toHaveLength(1);
      expect(stateAfterPull.feedback[0]?.score).toBe(5);

      // 8. Wrong secret is refused.
      const wrongKeys = await deriveKeys(new Uint8Array(16).fill(0xff), slug);
      const wrongSecretRec = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedChair.value.lookupId,
        formId: ballotFormId,
        type: "ballot",
        payload: ballotPayload,
      });
      const wrongSecretRes = await outbox.sendSubmission(
        wrongSecretRec.submissionId,
        wrongKeys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(wrongSecretRes).toMatchObject({
        outcome: "rejected",
        code: "AUTH_INVALID",
      });

      // 9. Duplicate submission is not doubled.
      const dupBody: Submission = {
        schema: SCHEMA_VERSION,
        slug,
        submissionId: ballotRec.submissionId,
        type: "ballot",
        roundId: r1.id,
        lookupId: parsedChair.value.lookupId,
        authKey: base64UrlEncode(openedChair.keys.authKey),
        proof: await proof(openedChair.keys.authKey, ballotRec.submissionId, ballotPayload),
        payload: ballotPayload,
      };
      const dupRes = await fetch(`${worker.url}/v1/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dupBody),
      });
      expect(dupRes.status).toBe(200);
      expect(await dupRes.json()).toEqual({ status: "already_received" });
      await host.pullNow();
      expect((await host.getState())!.ballots).toHaveLength(1);

      // 10. Key reissue: admin reissues key, new key is saved, host recovers via pullNow and
      // receives another submission; a second laptop identity with the same new key stays refused.
      const reissueRes = await fetch(
        `${worker.url}/admin/tournaments/${encodeURIComponent(slug)}/reissue`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      expect(reissueRes.status).toBe(200);
      const reissued = (await reissueRes.json()) as {
        slug: string;
        key: string;
        hostNumber: number;
      };
      expect(reissued.slug).toBe(slug);
      expect(reissued.key).not.toBe(approved.key);
      expect(reissued.hostNumber).toBe(2);

      // Old key is paused on pullNow
      const staleKeyPull = await host.pullNow();
      expect(staleKeyPull.active).toBe(false);
      expect(staleKeyPull.pausedReason).toBe("KEY_REVOKED");

      // Save the reissued key in the vault and recover with pullNow
      await vault.set("tournamentKey", reissued.key);
      const recoveredPull = await host.pullNow();
      expect(recoveredPull.active).toBe(true);
      expect(recoveredPull.pausedReason).toBeUndefined();
      expect(recoveredPull.hostNumber).toBe(reissued.hostNumber);
      expect((await host.status()).hostNumber).toBe(reissued.hostNumber);

      // Another participant submission (Cambridge A feedback) flows after recovery
      const ooTeamLink = resolvedLinks.find(
        (l) => l.role === "team" && l.entityId === "team-oo",
      )!;
      expect(ooTeamLink).toBeDefined();
      const parsedTeam2 = phoneBundle.parseParticipantUrl(ooTeamLink.url);
      expect(parsedTeam2.ok).toBe(true);
      if (!parsedTeam2.ok) throw parsedTeam2.error;
      const openedTeam2 = await phoneBundle.openParticipantRound({
        link: parsedTeam2.value,
        round: roundEntry,
        fetchImpl: cfServer.fetchForCdn,
      });
      expect(openedTeam2.status).toBe("ok");
      const fbFormId2 = `fb-adj-${debate.id}-team-oo`;
      const fbRec2 = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedTeam2.value.lookupId,
        formId: fbFormId2,
        type: "feedback",
        payload: {
          formId: fbFormId2,
          room: openedTeam2.row.room,
          targetType: "adjudicator",
          targetId: "adj-chair",
          score: 4,
          answers: {},
        },
      });
      const fbSend2 = await outbox.sendSubmission(
        fbRec2.submissionId,
        openedTeam2.keys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(fbSend2.outcome).toBe("received");

      const afterRecoveryPull = await host.pullNow();
      expect(afterRecoveryPull.active).toBe(true);
      expect((await host.getState())!.feedback).toHaveLength(2);
      const afterPullTeam2 = await outbox.refreshStatus({
        slug,
        lookupId: parsedTeam2.value.lookupId,
        apiOrigin: worker.url,
        mode: phoneManifest.ballotCollectionMode,
      });
      expect(
        afterPullTeam2.find((r: any) => r.submissionId === fbRec2.submissionId)?.state,
      ).toBe("received_by_tab_room");

      // A second laptop identity using the same new key stays refused (unclaimed is false)
      let secondAdoptCalls = 0;
      const secondLaptopClient = new ServiceClient({
        fetchClient: credBridge.client,
        getBaseUrl: () => worker.url,
        getHostIdentity: () => ({
          hostNumber: 1,
          hostId: "second-laptop-identity",
          hostRank: 1,
        }),
        adoptHostNumber: () => {
          secondAdoptCalls += 1;
          return true;
        },
      });
      const secondLaptopRes = await secondLaptopClient.fetchInbox(0);
      expect(secondLaptopRes).toMatchObject({
        ok: false,
        kind: "HOST_STALE",
        unclaimed: false,
        storedHostNumber: reissued.hostNumber,
      });
      expect(secondAdoptCalls).toBe(0);

      const secondLaptopSameNumber = await vault.fetch("tournamentKey", {
        method: "GET",
        path: "/v1/host/inbox?after=0",
        baseUrl: worker.url,
        hostHeaders: {
          hostNumber: reissued.hostNumber,
          hostId: "second-laptop-identity",
          hostRank: 1,
        },
      });
      expect(secondLaptopSameNumber.status).toBe(409);
      expect(JSON.parse(secondLaptopSameNumber.body)).toMatchObject({
        code: "HOST_STALE",
        unclaimed: false,
        storedHostNumber: reissued.hostNumber,
      });

      // 11. Submission after ballot deadline is refused with DEADLINE_PASSED.
      const prevPushAt = (await host.getSyncStatus()).lastPushAt;
      await new Promise((r) => setTimeout(r, 15));
      const dlRes = await host.submit({
        type: "round.set_ballot_deadline",
        payload: {
          roundId: r1.id,
          ballotDeadline: "2020-01-01T00:00:00.000Z",
          timeZone: "UTC",
        },
      });
      expect(dlRes.ok).toBe(true);
      await vi.waitFor(
        async () => {
          const s = await host.getSyncStatus();
          expect(s.lastPushAt).toBeDefined();
          expect(s.lastPushAt).not.toBe(prevPushAt);
        },
        { timeout: 10_000, interval: 50 },
      );

      const afterDeadlineRec = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedChair.value.lookupId,
        formId: ballotFormId,
        type: "ballot",
        payload: ballotPayload,
      });
      const afterDeadlineRes = await outbox.sendSubmission(
        afterDeadlineRec.submissionId,
        openedChair.keys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(afterDeadlineRes.outcome).toBe("deadline_passed");
      expect(afterDeadlineRes.record.lastErrorCode).toBe("DEADLINE_PASSED");

      // 12. Tournament closed through host.closeOnlineBallots -> late submission (even check-in with no deadline) is refused.
      const closeRes = await host.closeOnlineBallots();
      expect(closeRes.ok).toBe(true);
      if (closeRes.ok) {
        expect(closeRes.closedAt).toBeTruthy();
        expect(closeRes.onlineSettings.closedAt).toBe(closeRes.closedAt);
        expect(closeRes.onlineSettings.ballotPortal).toBe(false);
      }
      const statusAfterClose = await host.status();
      expect(statusAfterClose.onlineSettings?.closedAt).toBeTruthy();
      expect(statusAfterClose.onlineSettings?.ballotPortal).toBe(false);
      expect(statusAfterClose.syncStatus?.enabled).toBe(false);

      const closedCheckinRec = await outbox.enqueue({
        slug,
        roundId: r1.id,
        lookupId: parsedChair.value.lookupId,
        formId: `checkin-${r1.id}`,
        type: "checkin",
        payload: { formId: `checkin-${r1.id}`, roundId: r1.id, available: true },
      });
      const closedRes = await outbox.sendSubmission(
        closedCheckinRec.submissionId,
        openedChair.keys,
        worker.url,
        phoneManifest.ballotCollectionMode,
      );
      expect(closedRes).toMatchObject({
        outcome: "rejected",
        code: "ROUND_CLOSED",
      });

      await outbox.close();
    });
  },
);
