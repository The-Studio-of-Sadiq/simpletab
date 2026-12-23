import type {
  CreateDemoResult,
  HostIntegrityCheckResult,
  SyncStatus,
} from "@simpletab/host/lib/common/host-protocol";
import { t } from "../i18n";
import { isExtensionsLoadedError } from "./extensions-actions";
import { defineAction, type ActionContext, type SimpleTabAction } from "./action";

/** Widget id of the Status page. */
export const STATUS_PAGE = "simpletab-status-widget";

type NoArgs = Record<string, never>;

const noArgs = async (): Promise<NoArgs> => ({});

function failure(error: unknown): { ok: false; errors: string[] } {
  return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
}

function requireOpen(ctx: ActionContext): boolean {
  return ctx.store.getStatus().open;
}

export const runFullCheckAction: SimpleTabAction<
  NoArgs,
  { ok: true; check: HostIntegrityCheckResult } | { ok: false; errors: string[] }
> = defineAction({
  id: "simpletab.status.run-full-check",
  labelKey: "action.status.runFullCheck",
  page: STATUS_PAGE,
  isEnabled: (snapshot) => snapshot.status.open,
  prompt: noArgs,
  async run(ctx) {
    try {
      return { ok: true, check: await ctx.store.runFullCheck() };
    } catch (error) {
      return failure(error);
    }
  },
});

export const pullNowAction: SimpleTabAction<
  NoArgs,
  { ok: true; sync: SyncStatus } | { ok: false; errors: string[] }
> = defineAction({
  id: "simpletab.status.pull-now",
  labelKey: "action.status.pullNow",
  page: STATUS_PAGE,
  isEnabled: (snapshot) => snapshot.status.open,
  prompt: noArgs,
  async run(ctx) {
    if (!requireOpen(ctx)) {
      return { ok: false, errors: [t("credentials.noTournamentOnline")] };
    }
    try {
      return { ok: true, sync: await ctx.store.pullNow() };
    } catch (error) {
      return failure(error);
    }
  },
});

type SetAsideArgs = { submissionId: string };

async function promptForSetAside(
  ctx: ActionContext,
): Promise<SetAsideArgs | undefined> {
  const items = ctx.store.getStatus().syncStatus?.setAsideSubmissions ?? [];
  const submissionId = await ctx.prompts.pick(
    items.map((item) => ({
      label: item.participantName ?? t("status.setAsideUnknownParticipant"),
      description: `${item.type} · ${item.roundId}`,
      detail: item.reasons.join(" "),
      value: item.submissionId,
    })),
    t("action.status.pickSetAside"),
  );
  return submissionId === undefined ? undefined : { submissionId };
}

export const retrySetAsideAction: SimpleTabAction<
  SetAsideArgs,
  { ok: true } | { ok: false; errors: string[] }
> = defineAction({
  id: "simpletab.status.retry-set-aside",
  labelKey: "action.status.retrySetAside",
  page: STATUS_PAGE,
  isEnabled: (snapshot) =>
    snapshot.status.open &&
    (snapshot.status.syncStatus?.setAsideCount ?? 0) > 0,
  prompt: promptForSetAside,
  async run(ctx, { submissionId }) {
    try {
      await ctx.store.retrySetAsideSubmission(submissionId);
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  },
});

export const dismissSetAsideAction: SimpleTabAction<
  SetAsideArgs,
  { ok: true } | { ok: false; errors: string[] }
> = defineAction({
  id: "simpletab.status.dismiss-set-aside",
  labelKey: "action.status.dismissSetAside",
  page: STATUS_PAGE,
  isEnabled: (snapshot) =>
    snapshot.status.open &&
    (snapshot.status.syncStatus?.setAsideCount ?? 0) > 0,
  async prompt(ctx) {
    const args = await promptForSetAside(ctx);
    if (args === undefined) return undefined;
    const item = ctx.store
      .getStatus()
      .syncStatus?.setAsideSubmissions?.find(
        (candidate) => candidate.submissionId === args.submissionId,
      );
    const participantName =
      item?.participantName ?? t("status.setAsideUnknownParticipant");
    const confirmed = await ctx.prompts.confirm(
      t("action.status.dismissSetAside"),
      t("status.setAsideDismissConfirm", { participantName }),
    );
    return confirmed ? args : undefined;
  },
  async run(ctx, { submissionId }) {
    try {
      await ctx.store.dismissSetAsideSubmission(submissionId);
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  },
});

export const createDemoTournamentAction: SimpleTabAction<
  { directory: string },
  { ok: true; result: CreateDemoResult } | { ok: false; errors: string[] }
> = defineAction({
  id: "simpletab.status.create-demo",
  labelKey: "action.status.createDemo",
  page: STATUS_PAGE,
  isEnabled: () => true,
  async prompt(ctx) {
    const directory = await ctx.prompts.input(t("action.status.demoDirectoryPrompt"), {
      optional: true,
    });
    return directory === undefined ? undefined : { directory: directory.trim() };
  },
  async run(ctx, { directory }) {
    try {
      return { ok: true, result: await ctx.store.createDemoTournament(directory) };
    } catch (error) {
      // The host refuses while extensions are loaded; show the translated instruction.
      if (error instanceof Error && isExtensionsLoadedError(error.message)) {
        return { ok: false, errors: [t("extensions.refusedToHost")] };
      }
      return failure(error);
    }
  },
});

export const STATUS_ACTIONS = [
  runFullCheckAction,
  pullNowAction,
  retrySetAsideAction,
  dismissSetAsideAction,
  createDemoTournamentAction,
] as const;
