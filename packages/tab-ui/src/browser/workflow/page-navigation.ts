import { CommandService } from "@theia/core/lib/common";
import { inject, injectable } from "@theia/core/shared/inversify";
import { TournamentStore } from "../store/tournament-store";

export type SimpleTabPage =
  | "setup"
  | "settings"
  | "online"
  | "participants"
  | "checkin"
  | "draw"
  | "allocation"
  | "motions"
  | "results"
  | "feedback"
  | "standings"
  | "break"
  | "releases"
  | "changelog"
  | "links"
  | "credentials"
  | "projector"
  | "status"
  | "devices"
  | "assistant"
  | "proposals"
  | "extensions";

export interface OpenPageOptions {
  roundId?: string;
}

export type PageNavigateHandler = (
  page: SimpleTabPage,
  opts?: OpenPageOptions,
) => void;

export const PAGE_COMMANDS: Readonly<Record<SimpleTabPage, string>> = {
  setup: "simpletab.setup.open",
  settings: "simpletab.settings.open",
  online: "simpletab.online.open",
  participants: "simpletab.participants.open",
  checkin: "simpletab.checkin.open",
  draw: "simpletab.draw.open",
  allocation: "simpletab.allocation.open",
  motions: "simpletab.motions.open",
  results: "simpletab.results.open",
  feedback: "simpletab.feedback.open",
  standings: "simpletab.standings.open",
  break: "simpletab.break.open",
  releases: "simpletab.releases.open",
  changelog: "simpletab.changelog.open",
  links: "simpletab.links.open",
  credentials: "simpletab.credentials.open",
  projector: "simpletab.projectorControl.open",
  status: "simpletab.status.open",
  devices: "simpletab.devices.open",
  assistant: "simpletab.assistant.open",
  proposals: "simpletab.proposals.open",
  extensions: "simpletab.extensions.open",
};

export const PAGE_WIDGET_IDS: Readonly<Record<SimpleTabPage, string>> = {
  setup: "simpletab-setup-widget",
  settings: "simpletab-settings-widget",
  online: "simpletab-online-widget",
  participants: "simpletab-participants-widget",
  checkin: "simpletab-checkin-widget",
  draw: "simpletab-draw-widget",
  allocation: "simpletab-allocation-widget",
  motions: "simpletab-motions-widget",
  results: "simpletab-results-widget",
  feedback: "simpletab-feedback-widget",
  standings: "simpletab-standings-widget",
  break: "simpletab-break-widget",
  releases: "simpletab-releases-widget",
  changelog: "simpletab-changelog-widget",
  links: "simpletab-links-widget",
  credentials: "simpletab-credentials-widget",
  projector: "simpletab-projector-control-widget",
  status: "simpletab-status-widget",
  devices: "simpletab-devices-widget",
  assistant: "simpletab-assistant-widget",
  proposals: "simpletab.proposals",
  extensions: "simpletab-extensions-widget",
};

const WIDGET_ID_TO_PAGE = new Map<string, SimpleTabPage>(
  (Object.entries(PAGE_WIDGET_IDS) as Array<[SimpleTabPage, string]>).map(
    ([page, widgetId]) => [widgetId, page],
  ),
);

export function pageFromWidgetId(
  widgetId: string | undefined,
): SimpleTabPage | null {
  if (widgetId === undefined) {
    return null;
  }
  return WIDGET_ID_TO_PAGE.get(widgetId) ?? null;
}

@injectable()
export class PageNavigator {
  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(CommandService) private readonly commandService: CommandService,
  ) {}

  async openPage(
    page: SimpleTabPage,
    opts?: OpenPageOptions,
  ): Promise<void> {
    if (opts?.roundId !== undefined && opts.roundId.length > 0) {
      this.store.setSelectedRoundId(opts.roundId);
    }
    // Passing (empty) arguments runs the open action directly, as a page button does, instead of
    // the palette path, which reports "Done: Open the … page." in a notification on every click.
    await this.commandService.executeCommand(PAGE_COMMANDS[page], {});
  }
}
