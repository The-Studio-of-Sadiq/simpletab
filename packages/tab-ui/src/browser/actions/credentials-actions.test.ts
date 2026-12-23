import { DEFAULT_ONLINE_SETTINGS, type ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import { describe, expect, it, vi } from "vitest";
import type { ActionPrompts } from "./action";
import {
  clearCredentialSecretAction,
  closeOnlineBallotsAction,
  requestServiceKeyAction,
  setCredentialSecretAction,
  testCredentialSecretAction,
  updateOnlineSettingsAction,
} from "./credentials-actions";
import {
  fakeCredentialsService,
  fakeStore,
  scriptedPrompts,
  testContext,
} from "./test-context";

function context(
  answers: unknown[] = [],
  services: Parameters<typeof testContext>[3] = {},
  open = true,
): {
  ctx: ReturnType<typeof testContext>;
  inputOptions: Array<{ prompt: string; password: boolean }>;
} {
  const base = scriptedPrompts(answers);
  const inputOptions: Array<{ prompt: string; password: boolean }> = [];
  const prompts: ActionPrompts = {
    ...base,
    input: async (prompt, options) => {
      inputOptions.push({ prompt, password: options?.password === true });
      return base.input(prompt, options);
    },
  };
  const store = fakeStore(null, undefined, { status: { open, locks: [] } }).store;
  return { ctx: testContext(store, prompts, async () => undefined, services), inputOptions };
}

function snapshot(open: boolean, state: ProjectedState | null = null) {
  return fakeStore(state, undefined, { status: { open, locks: [] } }).store.getSnapshot();
}

describe("credentials actions", () => {
  describe("setCredentialSecretAction", () => {
    it("prompts for a masked token, re-asking when it is empty", async () => {
      const { ctx, inputOptions } = context(["tournamentKey", "", "  secret-token  "]);
      const args = await setCredentialSecretAction.prompt(ctx);
      expect(args).toEqual({
        name: "tournamentKey",
        values: {
          token: "  secret-token  ",
          smtp: {
            host: "",
            port: "587",
            user: "",
            password: "",
            from: "",
          },
        },
      });
      expect(ctx.prompts).toMatchObject({ asked: expect.any(Array) });
      expect(inputOptions).toHaveLength(2);
      expect(inputOptions.every((call) => call.password)).toBe(true);
    });

    it("returns undefined when the person cancels", async () => {
      const { ctx } = context([undefined]);
      expect(await setCredentialSecretAction.prompt(ctx)).toBeUndefined();
    });

    it("serializes and stores the secret, then refreshes the status", async () => {
      const credentials = fakeCredentialsService();
      const { ctx } = context([], { credentials: credentials.service });
      const result = await setCredentialSecretAction.run(ctx, {
        name: "tournamentKey",
        values: {
          token: " secret-token ",
          smtp: {
            host: "",
            port: "587",
            user: "",
            password: "",
            from: "",
          },
        },
      });
      expect(result).toEqual({ ok: true, status: [] });
      expect(credentials.calls.sets).toEqual([
        { name: "tournamentKey", value: "secret-token" },
      ]);
      expect(credentials.calls.statusReads).toBe(1);
    });

    it("reports validation errors without calling the host", async () => {
      const credentials = fakeCredentialsService();
      const { ctx } = context([], { credentials: credentials.service });
      const result = await setCredentialSecretAction.run(ctx, {
        name: "tournamentKey",
        values: {
          token: "   ",
          smtp: {
            host: "",
            port: "587",
            user: "",
            password: "",
            from: "",
          },
        },
      });
      expect(result.ok).toBe(false);
      expect(credentials.calls.sets).toEqual([]);
    });

    it("reports an unavailable credentials service", async () => {
      const { ctx } = context();
      const result = await setCredentialSecretAction.run(ctx, {
        name: "tournamentKey",
        values: {
          token: "secret-token",
          smtp: {
            host: "",
            port: "587",
            user: "",
            password: "",
            from: "",
          },
        },
      });
      expect(result.ok).toBe(false);
    });

    it("triggers pullNow after saving tournamentKey only when the ballot portal is on", async () => {
      const credentials = fakeCredentialsService();
      const emptySmtp = { host: "", port: "587", user: "", password: "", from: "" };

      // Portal ON (online mode) -> saving tournamentKey triggers pullNow
      const storePortalOn = fakeStore(null, undefined, {
        status: {
          open: true,
          locks: [],
          onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true },
        },
      });
      const resOn = await setCredentialSecretAction.run(
        testContext(storePortalOn.store, scriptedPrompts([]), async () => undefined, {
          credentials: credentials.service,
        }),
        { name: "tournamentKey", values: { token: "reissued-key-value", smtp: emptySmtp } },
      );
      expect(resOn.ok).toBe(true);
      expect(storePortalOn.calls.pulls).toBe(1);

      // Saving a different credential does not trigger pullNow
      await setCredentialSecretAction.run(
        testContext(storePortalOn.store, scriptedPrompts([]), async () => undefined, {
          credentials: credentials.service,
        }),
        { name: "cdnToken", values: { token: "cf-token-value-123456", smtp: emptySmtp } },
      );
      expect(storePortalOn.calls.pulls).toBe(1);

      // Portal OFF or qr_only or already closed online -> does not trigger pullNow
      for (const onlineSettings of [
        { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: false },
        { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true, ballotCollection: "qr_only" as const },
        { ...DEFAULT_ONLINE_SETTINGS, ballotPortal: true, closedAt: "2026-11-24T20:00:00.000Z" },
      ]) {
        const s = fakeStore(null, undefined, { status: { open: true, locks: [], onlineSettings } });
        await setCredentialSecretAction.run(
          testContext(s.store, scriptedPrompts([]), async () => undefined, {
            credentials: credentials.service,
          }),
          { name: "tournamentKey", values: { token: "reissued-key-value", smtp: emptySmtp } },
        );
        expect(s.calls.pulls).toBe(0);
      }
    });
  });

  describe("clearCredentialSecretAction", () => {
    it("picks a credential and cancels cleanly", async () => {
      const { ctx } = context(["cdnToken", true]);
      expect(await clearCredentialSecretAction.prompt(ctx)).toEqual({
        name: "cdnToken",
      });
      // Clearing a saved secret is confirmed; declining cancels.
      expect(await clearCredentialSecretAction.prompt(context(["cdnToken", false]).ctx)).toBeUndefined();
      const cancelled = context([undefined]).ctx;
      expect(await clearCredentialSecretAction.prompt(cancelled)).toBeUndefined();
    });

    it("clears the credential through the service", async () => {
      const credentials = fakeCredentialsService();
      const { ctx } = context([], { credentials: credentials.service });
      expect(
        await clearCredentialSecretAction.run(ctx, { name: "cdnToken" }),
      ).toEqual({ ok: true, status: [] });
      expect(credentials.calls.clears).toEqual(["cdnToken"]);
    });
  });

  describe("testCredentialSecretAction", () => {
    it("picks a credential and cancels cleanly", async () => {
      const { ctx } = context(["smtp"]);
      expect(await testCredentialSecretAction.prompt(ctx)).toEqual({ name: "smtp" });
      const cancelled = context([undefined]).ctx;
      expect(await testCredentialSecretAction.prompt(cancelled)).toBeUndefined();
    });

    it("tests the credential and returns the result with the status", async () => {
      const credentials = fakeCredentialsService({
        test: vi.fn(async () => ({ ok: true })),
      });
      const { ctx } = context([], { credentials: credentials.service });
      expect(await testCredentialSecretAction.run(ctx, { name: "smtp" })).toEqual({
        ok: true,
        status: [],
        test: { ok: true },
      });
      expect(credentials.calls.tests).toEqual(["smtp"]);
    });

    it("surfaces a failed test", async () => {
      const credentials = fakeCredentialsService({
        test: vi.fn(async () => ({ ok: false, error: "Bad credentials" })),
      });
      const { ctx } = context([], { credentials: credentials.service });
      const result = await testCredentialSecretAction.run(ctx, {
        name: "smtp",
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors).toContain("Bad credentials");
    });
  });

  describe("updateOnlineSettingsAction", () => {
    it("prompts for a boolean field and for a choice field", async () => {
      const booleanContext = context(["ballotPortal", true]).ctx;
      expect(await updateOnlineSettingsAction.prompt(booleanContext)).toEqual({
        patch: { ballotPortal: true },
      });
      const choiceContext = context(["ballotCollection", "qr_only"]).ctx;
      expect(await updateOnlineSettingsAction.prompt(choiceContext)).toEqual({
        patch: { ballotCollection: "qr_only" },
      });
    });

    it("normalizes text and cancels cleanly", async () => {
      const { ctx } = context(["cdnHost", " Example.Pages.Dev "]);
      expect(await updateOnlineSettingsAction.prompt(ctx)).toEqual({
        patch: { cdnHost: " Example.Pages.Dev " },
      });
      const cancelled = context([undefined]).ctx;
      expect(await updateOnlineSettingsAction.prompt(cancelled)).toBeUndefined();
    });

    it("runs a normalized patch through the store", async () => {
      const { ctx } = context();
      const result = await updateOnlineSettingsAction.run(ctx, {
        patch: { cdnHost: " Example.Pages.Dev " },
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.onlineSettings?.cdnHost).toBe("example.pages.dev");
    });

    it("rejects an invalid value without calling the store's patch method", async () => {
      const { ctx } = context();
      const result = await updateOnlineSettingsAction.run(ctx, {
        patch: { cdnHost: "not a valid host" },
      });
      expect(result.ok).toBe(false);
    });

    it("rejects a patch when no tournament is open", async () => {
      const { ctx } = context([], {}, false);
      const result = await updateOnlineSettingsAction.run(ctx, {
        patch: { ballotPortal: true },
      });
      expect(result.ok).toBe(false);
    });
    it("normalizes ballotsOrigin to origin-only, allows clearing, and rejects non-local http", async () => {
      const promptCtx = context(["ballotsOrigin", " https://ballots.example.org/foo "]).ctx;
      expect(await updateOnlineSettingsAction.prompt(promptCtx)).toEqual({
        patch: { ballotsOrigin: " https://ballots.example.org/foo " },
      });

      const httpsRes = await updateOnlineSettingsAction.run(context().ctx, {
        patch: { ballotsOrigin: "https://ballots.example.org/path?x=1" },
      });
      expect(httpsRes.ok).toBe(true);
      if (httpsRes.ok) expect(httpsRes.onlineSettings?.ballotsOrigin).toBe("https://ballots.example.org");

      const localRes = await updateOnlineSettingsAction.run(context().ctx, {
        patch: { ballotsOrigin: "http://127.0.0.1:8787/test" },
      });
      expect(localRes.ok).toBe(true);
      if (localRes.ok) expect(localRes.onlineSettings?.ballotsOrigin).toBe("http://127.0.0.1:8787");

      const clearRes = await updateOnlineSettingsAction.run(context().ctx, {
        patch: { ballotsOrigin: "" },
      });
      expect(clearRes.ok).toBe(true);
      if (clearRes.ok) expect(clearRes.onlineSettings?.ballotsOrigin).toBe("");

      const badRes = await updateOnlineSettingsAction.run(context().ctx, {
        patch: { ballotsOrigin: "http://ballots.example.org" },
      });
      expect(badRes.ok).toBe(false);
    });
  });

  describe("requestServiceKeyAction", () => {
    it("prompts for contact and optional note, and cancels cleanly", async () => {
      const { ctx } = context(["td@example.org", "200 teams"]);
      expect(await requestServiceKeyAction.prompt(ctx)).toEqual({
        contact: "td@example.org",
        note: "200 teams",
      });

      const withoutNote = context(["td@example.org", ""]).ctx;
      expect(await requestServiceKeyAction.prompt(withoutNote)).toEqual({
        contact: "td@example.org",
      });

      expect(await requestServiceKeyAction.prompt(context([undefined]).ctx)).toBeUndefined();
      expect(await requestServiceKeyAction.prompt(context(["td@example.org", undefined]).ctx)).toBeUndefined();
    });

    it("submits through store.requestServiceKey and surfaces errors plainly", async () => {
      const storeOk = fakeStore(null, undefined, {
        status: { open: true, locks: [] },
        requestServiceKeyResult: { ok: true, requestedAt: "2026-11-24T12:00:00.000Z" },
      });
      const okRes = await requestServiceKeyAction.run(
        testContext(storeOk.store, scriptedPrompts([]), async () => undefined, {}),
        { contact: " td@example.org ", note: " Finals " },
      );
      expect(okRes).toEqual({
        ok: true,
        status: [],
        requestedAt: "2026-11-24T12:00:00.000Z",
      });
      expect(storeOk.calls.requestServiceKeyParams).toEqual([
        { contact: "td@example.org", note: "Finals" },
      ]);

      const blank = await requestServiceKeyAction.run(
        testContext(storeOk.store, scriptedPrompts([]), async () => undefined, {}),
        { contact: "   " },
      );
      expect(blank.ok).toBe(false);

      const storeFail = fakeStore(null, undefined, {
        status: { open: true, locks: [] },
        requestServiceKeyResult: { ok: false, error: "Service unavailable" },
      });
      const failRes = await requestServiceKeyAction.run(
        testContext(storeFail.store, scriptedPrompts([]), async () => undefined, {}),
        { contact: "td@example.org" },
      );
      expect(failRes).toEqual({ ok: false, errors: ["Service unavailable"] });
    });
  });

  describe("closeOnlineBallotsAction", () => {
    it("asks for confirmation in prompt and cancels cleanly when declined", async () => {
      const okStore = fakeStore(null, undefined, { status: { open: true, locks: [] } }).store;
      expect(
        await closeOnlineBallotsAction.prompt(testContext(okStore, scriptedPrompts([true]))),
      ).toEqual({});
      expect(
        await closeOnlineBallotsAction.prompt(testContext(okStore, scriptedPrompts([false]))),
      ).toBeUndefined();
      expect(
        await closeOnlineBallotsAction.prompt(testContext(okStore, scriptedPrompts([undefined]))),
      ).toBeUndefined();
    });

    it("calls store.closeOnlineBallots and surfaces failures plainly", async () => {
      const okStore = fakeStore(null, undefined, {
        status: { open: true, locks: [] },
        closeOnlineBallotsResult: {
          ok: true,
          closedAt: "2026-11-24T20:00:00.000Z",
          onlineSettings: {
            ...DEFAULT_ONLINE_SETTINGS,
            ballotPortal: false,
            closedAt: "2026-11-24T20:00:00.000Z",
          },
        },
      });
      const okRes = await closeOnlineBallotsAction.run(
        testContext(okStore.store, scriptedPrompts([])),
        {},
      );
      expect(okRes).toMatchObject({
        ok: true,
        closedAt: "2026-11-24T20:00:00.000Z",
      });
      expect(okStore.calls.closeOnlineBallots).toBe(1);

      const failStore = fakeStore(null, undefined, {
        status: { open: true, locks: [] },
        closeOnlineBallotsResult: {
          ok: false,
          error: "Final pull failed; submissions stay in the service.",
        },
      });
      const failRes = await closeOnlineBallotsAction.run(
        testContext(failStore.store, scriptedPrompts([])),
        {},
      );
      expect(failRes).toEqual({
        ok: false,
        errors: ["Final pull failed; submissions stay in the service."],
      });
    });
  });

  it("enables the actions only where they apply", () => {
    expect(setCredentialSecretAction.isEnabled?.(snapshot(true))).toBe(true);
    expect(clearCredentialSecretAction.isEnabled?.(snapshot(false))).toBe(true);
    expect(testCredentialSecretAction.isEnabled?.(snapshot(false))).toBe(true);
    expect(
      updateOnlineSettingsAction.isEnabled?.(snapshot(true)),
    ).toBe(true);
    expect(
      updateOnlineSettingsAction.isEnabled?.(snapshot(false)),
    ).toBe(false);
    expect(
      requestServiceKeyAction.isEnabled?.(snapshot(true)),
    ).toBe(true);
    expect(
      requestServiceKeyAction.isEnabled?.(snapshot(false)),
    ).toBe(false);
    expect(closeOnlineBallotsAction.isEnabled?.(snapshot(true))).toBe(true);
    expect(closeOnlineBallotsAction.isEnabled?.(snapshot(false))).toBe(false);
    expect(
      closeOnlineBallotsAction.isEnabled?.(
        fakeStore(null, undefined, {
          status: {
            open: true,
            locks: [],
            onlineSettings: { ...DEFAULT_ONLINE_SETTINGS, closedAt: "2026-11-24T20:00:00.000Z" },
          },
        }).store.getSnapshot(),
      ),
    ).toBe(false);
    const noPermission = {
      roleId: "guest",
      permissions: [],
    } as unknown as ProjectedState;
    expect(
      setCredentialSecretAction.isEnabled?.(snapshot(true, noPermission)),
    ).toBe(false);
    expect(
      requestServiceKeyAction.isEnabled?.(snapshot(true, noPermission)),
    ).toBe(false);
    expect(
      closeOnlineBallotsAction.isEnabled?.(snapshot(true, noPermission)),
    ).toBe(false);
  });
});
