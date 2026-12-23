import { PageNavigator } from "./workflow/page-navigation";
import { CredentialsService } from "@simpletab/host/lib/common/credentials-protocol";
import type { HostStatus } from "@simpletab/host/lib/common/host-protocol";
import { ProjectorService } from "@simpletab/host/lib/common/projector-protocol";
import {
  AbstractViewContribution,
  FrontendApplicationContribution,
  StatusBar,
  StatusBarAlignment,
  ViewContainer,
} from "@theia/core/lib/browser";
import { CommandRegistry } from "@theia/core/lib/common";
import { MessageService } from "@theia/core/lib/common/message-service";
import { inject, injectable, optional } from "@theia/core/shared/inversify";
import { formatHostOpenError } from "./actions/extensions-actions";
import { formatStatusBarText } from "./components/status-view";
import { onLocaleChange, t } from "./i18n";
import { SimpleTabStatusWidget } from "./simpletab-status-widget";
import { TournamentStore } from "./store/tournament-store";
import { WorkspaceTournamentFinder } from "./workspace-tournament";
import { AllocationWidget } from "./views/allocation-widget";
import { BreakWidget } from "./views/break-widget";
import { ChangelogWidget } from "./views/changelog-widget";
import { CheckinWidget } from "./views/checkin-widget";
import { CredentialsWidget } from "./views/credentials-widget";
import { DrawWidget } from "./views/draw-widget";
import { ExtensionsWidget } from "./views/extensions-widget";
import { FeedbackWidget } from "./views/feedback-widget";
import { LinksWidget } from "./views/links-widget";
import { MotionsWidget } from "./views/motions-widget";
import { OnlineWidget } from "./views/online-widget";
import { ParticipantsWidget } from "./views/participants-widget";
import { ProjectorControlWidget } from "./views/projector-widget";
import { ReleasesWidget } from "./views/releases-widget";
import { ProposalsWidget } from "./views/proposals-widget";
import { DevicesWidget } from "./views/devices-widget";
import { AssistantWidget } from "./views/assistant-widget";
import { ResultsWidget } from "./views/results-widget";
import { SettingsWidget } from "./views/settings-widget";
import { SetupWidget } from "./views/setup-widget";
import {
  SIMPLETAB_OPEN_ALLOCATION_COMMAND,
  SIMPLETAB_OPEN_BREAK_COMMAND,
  SIMPLETAB_OPEN_CHANGELOG_COMMAND,
  SIMPLETAB_OPEN_CHECKIN_COMMAND,
  SIMPLETAB_OPEN_CREDENTIALS_COMMAND,
  SIMPLETAB_OPEN_DEVICES_COMMAND,
  SIMPLETAB_OPEN_ASSISTANT_COMMAND,
  SIMPLETAB_OPEN_PROPOSALS_COMMAND,
  SIMPLETAB_OPEN_DRAW_COMMAND,
  SIMPLETAB_OPEN_EXTENSIONS_COMMAND,
  SIMPLETAB_OPEN_FEEDBACK_COMMAND,
  SIMPLETAB_OPEN_LINKS_COMMAND,
  SIMPLETAB_OPEN_MOTIONS_COMMAND,
  SIMPLETAB_OPEN_PARTICIPANTS_COMMAND,
  SIMPLETAB_OPEN_PROJECTOR_CONTROL_COMMAND,
  SIMPLETAB_OPEN_RELEASES_COMMAND,
  SIMPLETAB_OPEN_RESULTS_COMMAND,
  SIMPLETAB_OPEN_SETUP_COMMAND,
  SIMPLETAB_OPEN_STANDINGS_COMMAND,
  SIMPLETAB_OPEN_STATUS_COMMAND,
} from "./views/simpletab-nav-widget";
import { StandingsWidget } from "./views/standings-widget";

export const SIMPLETAB_VIEW_CONTAINER_ID = "simpletab-view-container";
export const SIMPLETAB_CONTAINER_TOGGLE_COMMAND_ID = "simpletab.container.toggle";
export const SIMPLETAB_STATUS_TOGGLE_COMMAND_ID = "simpletab.status.toggle";
export const SIMPLETAB_SETUP_TOGGLE_COMMAND_ID = "simpletab.setup.toggle";
export const SIMPLETAB_SETTINGS_TOGGLE_COMMAND_ID = "simpletab.settings.toggle";
export const SIMPLETAB_ONLINE_TOGGLE_COMMAND_ID = "simpletab.online.toggle";
export const SIMPLETAB_PARTICIPANTS_TOGGLE_COMMAND_ID =
  "simpletab.participants.toggle";
export const SIMPLETAB_CHECKIN_TOGGLE_COMMAND_ID = "simpletab.checkin.toggle";
export const SIMPLETAB_DRAW_TOGGLE_COMMAND_ID = "simpletab.draw.toggle";
export const SIMPLETAB_ALLOCATION_TOGGLE_COMMAND_ID =
  "simpletab.allocation.toggle";
export const SIMPLETAB_MOTIONS_TOGGLE_COMMAND_ID = "simpletab.motions.toggle";
export const SIMPLETAB_RESULTS_TOGGLE_COMMAND_ID = "simpletab.results.toggle";
export const SIMPLETAB_FEEDBACK_TOGGLE_COMMAND_ID = "simpletab.feedback.toggle";
export const SIMPLETAB_STANDINGS_TOGGLE_COMMAND_ID =
  "simpletab.standings.toggle";
export const SIMPLETAB_BREAK_TOGGLE_COMMAND_ID = "simpletab.break.toggle";
export const SIMPLETAB_RELEASES_TOGGLE_COMMAND_ID = "simpletab.releases.toggle";
export const SIMPLETAB_DEVICES_TOGGLE_COMMAND_ID = "simpletab.devices.toggle";
export const SIMPLETAB_ASSISTANT_TOGGLE_COMMAND_ID = "simpletab.assistant.toggle";
export const SIMPLETAB_PROPOSALS_TOGGLE_COMMAND_ID = "simpletab.proposals.toggle";
export const SIMPLETAB_CHANGELOG_TOGGLE_COMMAND_ID =
  "simpletab.changelog.toggle";
export const SIMPLETAB_CREDENTIALS_TOGGLE_COMMAND_ID =
  "simpletab.credentials.toggle";
export const SIMPLETAB_EXTENSIONS_TOGGLE_COMMAND_ID =
  "simpletab.extensions.toggle";
export const SIMPLETAB_LINKS_TOGGLE_COMMAND_ID = "simpletab.links.toggle";
export const SIMPLETAB_PROJECTOR_CONTROL_TOGGLE_COMMAND_ID =
  "simpletab.projectorControl.toggle";

const STATUS_BAR_ENTRY_ID = "simpletab-status-bar";

@injectable()
export class SimpleTabContainerContribution extends AbstractViewContribution<ViewContainer> {
  constructor() {
    super({
      widgetId: SIMPLETAB_VIEW_CONTAINER_ID,
      viewContainerId: SIMPLETAB_VIEW_CONTAINER_ID,
      widgetName: t("nav.containerTitle"),
      defaultWidgetOptions: {
        area: "left",
      },
      toggleCommandId: SIMPLETAB_CONTAINER_TOGGLE_COMMAND_ID,
    });
  }
}

@injectable()
export class SetupViewContribution extends AbstractViewContribution<SetupWidget> {
  constructor() {
    super({
      widgetId: SetupWidget.ID,
      widgetName: t("setup.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_SETUP_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class SettingsViewContribution extends AbstractViewContribution<SettingsWidget> {
  constructor() {
    super({
      widgetId: SettingsWidget.ID,
      widgetName: t("settings.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_SETTINGS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class OnlineViewContribution extends AbstractViewContribution<OnlineWidget> {
  constructor() {
    super({
      widgetId: OnlineWidget.ID,
      widgetName: t("online.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_ONLINE_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ParticipantsViewContribution extends AbstractViewContribution<ParticipantsWidget> {
  constructor() {
    super({
      widgetId: ParticipantsWidget.ID,
      widgetName: t("participants.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_PARTICIPANTS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class CheckinViewContribution extends AbstractViewContribution<CheckinWidget> {
  constructor() {
    super({
      widgetId: CheckinWidget.ID,
      widgetName: t("checkin.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_CHECKIN_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class DrawViewContribution extends AbstractViewContribution<DrawWidget> {
  constructor() {
    super({
      widgetId: DrawWidget.ID,
      widgetName: t("draw.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_DRAW_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class AllocationViewContribution extends AbstractViewContribution<AllocationWidget> {
  constructor() {
    super({
      widgetId: AllocationWidget.ID,
      widgetName: t("allocation.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_ALLOCATION_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class MotionsViewContribution extends AbstractViewContribution<MotionsWidget> {
  constructor() {
    super({
      widgetId: MotionsWidget.ID,
      widgetName: t("motions.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_MOTIONS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ResultsViewContribution extends AbstractViewContribution<ResultsWidget> {
  constructor() {
    super({
      widgetId: ResultsWidget.ID,
      widgetName: t("results.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_RESULTS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class FeedbackViewContribution extends AbstractViewContribution<FeedbackWidget> {
  constructor() {
    super({
      widgetId: FeedbackWidget.ID,
      widgetName: t("feedback.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_FEEDBACK_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class StandingsViewContribution extends AbstractViewContribution<StandingsWidget> {
  constructor() {
    super({
      widgetId: StandingsWidget.ID,
      widgetName: t("standings.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_STANDINGS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class BreakViewContribution extends AbstractViewContribution<BreakWidget> {
  constructor() {
    super({
      widgetId: BreakWidget.ID,
      widgetName: t("break.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_BREAK_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class AssistantViewContribution extends AbstractViewContribution<AssistantWidget> {
  constructor() {
    super({
      widgetId: AssistantWidget.ID,
      widgetName: t("assistant.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_ASSISTANT_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class DevicesViewContribution extends AbstractViewContribution<DevicesWidget> {
  constructor() {
    super({
      widgetId: DevicesWidget.ID,
      widgetName: t("devices.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_DEVICES_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ProposalsViewContribution extends AbstractViewContribution<ProposalsWidget> {
  constructor() {
    super({
      widgetId: ProposalsWidget.ID,
      widgetName: t("proposals.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_PROPOSALS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ReleasesViewContribution extends AbstractViewContribution<ReleasesWidget> {
  constructor() {
    super({
      widgetId: ReleasesWidget.ID,
      widgetName: t("releases.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_RELEASES_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ChangelogViewContribution extends AbstractViewContribution<ChangelogWidget> {
  constructor() {
    super({
      widgetId: ChangelogWidget.ID,
      widgetName: t("changelog.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_CHANGELOG_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class CredentialsViewContribution extends AbstractViewContribution<CredentialsWidget> {
  constructor() {
    super({
      widgetId: CredentialsWidget.ID,
      widgetName: t("credentials.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_CREDENTIALS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ExtensionsViewContribution extends AbstractViewContribution<ExtensionsWidget> {
  constructor() {
    super({
      widgetId: ExtensionsWidget.ID,
      widgetName: t("extensions.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_EXTENSIONS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class LinksViewContribution extends AbstractViewContribution<LinksWidget> {
  constructor() {
    super({
      widgetId: LinksWidget.ID,
      widgetName: t("links.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_LINKS_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class ProjectorControlViewContribution extends AbstractViewContribution<ProjectorControlWidget> {
  constructor() {
    super({
      widgetId: ProjectorControlWidget.ID,
      widgetName: t("projector.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_PROJECTOR_CONTROL_TOGGLE_COMMAND_ID,
    });
  }

}

@injectable()
export class SimpleTabContribution
  extends AbstractViewContribution<SimpleTabStatusWidget>
  implements FrontendApplicationContribution
{
  @inject(TournamentStore)
  protected readonly store!: TournamentStore;

  @inject(SimpleTabContainerContribution)
  protected readonly containerContribution!: SimpleTabContainerContribution;

  @inject(SetupViewContribution)
  protected readonly setupContribution!: SetupViewContribution;

  @inject(StatusBar)
  protected readonly statusBar!: StatusBar;

  @inject(CredentialsService)
  @optional()
  protected readonly credentialsService?: CredentialsService;

  @inject(ProjectorService)
  @optional()
  protected readonly projectorService?: ProjectorService;

  @inject(PageNavigator)
  @optional()
  protected readonly pageNavigator?: PageNavigator;

  @inject(WorkspaceTournamentFinder)
  @optional()
  protected readonly workspaceTournamentFinder?: WorkspaceTournamentFinder;

  @inject(MessageService)
  @optional()
  protected readonly messageService?: MessageService;

  private lastPushedProjectorSeq: number | null = null;
  private lastPushedProjectorOpen: boolean | null = null;

  constructor() {
    super({
      widgetId: SimpleTabStatusWidget.ID,
      widgetName: t("status.widgetLabel"),
      defaultWidgetOptions: {
        area: "main",
      },
      toggleCommandId: SIMPLETAB_STATUS_TOGGLE_COMMAND_ID,
    });
  }


  async onDidInitializeLayout(): Promise<void> {
    this.updateStatusBar({ open: false, locks: [] });
    this.store.subscribe((snapshot) => {
      this.updateStatusBar(snapshot.status);
      void this.syncProjectorDisplayState(snapshot.status);
    });
    onLocaleChange(() => {
      this.updateStatusBar(this.store.getStatus());
    });

    await this.containerContribution.openView({ reveal: true });
    let snapshot = await this.store.refresh();
    this.updateStatusBar(snapshot.status);
    await this.syncProjectorDisplayState(snapshot.status);

    if (
      snapshot.error === null &&
      !snapshot.status.open &&
      snapshot.status.device === undefined
    ) {
      await this.tryOpenWorkspaceTournament();
      snapshot = this.store.getSnapshot();
    }

    if (!snapshot.status.open) {
      await this.setupContribution.openView({ activate: true, reveal: true });
    } else {
      await this.openView({ activate: true, reveal: true });
      // A page chosen just before the window reloaded into the tournament's folder (wizard).
      await this.pageNavigator?.openPendingPage();
    }

    if (this.credentialsService !== undefined) {
      await this.credentialsService.status();
    }
  }

  private async tryOpenWorkspaceTournament(): Promise<void> {
    if (this.workspaceTournamentFinder === undefined) {
      return;
    }
    let dbPath: string | undefined;
    try {
      dbPath = await this.workspaceTournamentFinder.findSingleTournamentDb();
    } catch {
      // Listing the workspace folder must never block or crash start-up.
      return;
    }
    if (dbPath === undefined) {
      return;
    }
    try {
      await this.store.openTournament(dbPath);
    } catch (error) {
      const notification = t("setup.reopenFailed", {
        message: formatHostOpenError(error),
      });
      try {
        void Promise.resolve(this.messageService?.error(notification)).catch(
          () => undefined,
        );
      } catch {
        // Notification errors must never crash start-up.
      }
    }
  }

  private async syncProjectorDisplayState(status: HostStatus): Promise<void> {
    if (this.projectorService === undefined) {
      return;
    }
    const seq = status.headSeq ?? 0;
    if (
      this.lastPushedProjectorOpen === status.open &&
      this.lastPushedProjectorSeq === seq
    ) {
      return;
    }
    this.lastPushedProjectorOpen = status.open;
    this.lastPushedProjectorSeq = seq;
    try {
      const displayState = status.open
        ? await this.store.getDisplayState()
        : null;
      await this.projectorService.pushDisplayState(displayState);
    } catch {
      // Ignore projector sync failures when the secondary window is closed.
    }
  }

  private updateStatusBar(status: HostStatus): void {
    const text = formatStatusBarText(status);

    void this.statusBar.setElement(STATUS_BAR_ENTRY_ID, {
      text,
      alignment: StatusBarAlignment.LEFT,
      priority: 100,
      tooltip: t("statusBar.tooltip"),
      command: SIMPLETAB_STATUS_TOGGLE_COMMAND_ID,
    });
  }
}
