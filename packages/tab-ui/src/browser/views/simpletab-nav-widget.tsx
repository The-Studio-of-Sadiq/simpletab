import { ApplicationShell, Message } from "@theia/core/lib/browser";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import { DisposableCollection } from "@theia/core/lib/common";
import { inject, injectable, optional, postConstruct } from "@theia/core/shared/inversify";
import * as React from "@theia/core/shared/react";
import { SimpleTabNavView } from "../components/simpletab-nav-view";
import {
  getLocale,
  onLocaleChange,
  setLocale,
  t,
  type SupportedLocale,
} from "../i18n";
import { TournamentStore } from "../store/tournament-store";
import {
  pageFromWidgetId,
  PageNavigator,
  type SimpleTabPage,
} from "../workflow/page-navigation";

export { SimpleTabNavView, type SimpleTabNavViewProps } from "../components/simpletab-nav-view";

export const SIMPLETAB_OPEN_SETUP_COMMAND = "simpletab.setup.open";
export const SIMPLETAB_OPEN_SETTINGS_COMMAND = "simpletab.settings.open";
export const SIMPLETAB_OPEN_ONLINE_COMMAND = "simpletab.online.open";
export const SIMPLETAB_OPEN_PARTICIPANTS_COMMAND = "simpletab.participants.open";
export const SIMPLETAB_OPEN_CHECKIN_COMMAND = "simpletab.checkin.open";
export const SIMPLETAB_OPEN_DRAW_COMMAND = "simpletab.draw.open";
export const SIMPLETAB_OPEN_ALLOCATION_COMMAND = "simpletab.allocation.open";
export const SIMPLETAB_OPEN_MOTIONS_COMMAND = "simpletab.motions.open";
export const SIMPLETAB_OPEN_RESULTS_COMMAND = "simpletab.results.open";
export const SIMPLETAB_OPEN_FEEDBACK_COMMAND = "simpletab.feedback.open";
export const SIMPLETAB_OPEN_STANDINGS_COMMAND = "simpletab.standings.open";
export const SIMPLETAB_OPEN_BREAK_COMMAND = "simpletab.break.open";
export const SIMPLETAB_OPEN_RELEASES_COMMAND = "simpletab.releases.open";
export const SIMPLETAB_OPEN_CHANGELOG_COMMAND = "simpletab.changelog.open";
export const SIMPLETAB_OPEN_LINKS_COMMAND = "simpletab.links.open";
export const SIMPLETAB_OPEN_CREDENTIALS_COMMAND = "simpletab.credentials.open";
export const SIMPLETAB_OPEN_PROJECTOR_CONTROL_COMMAND =
  "simpletab.projectorControl.open";
export const SIMPLETAB_OPEN_STATUS_COMMAND = "simpletab.status.open";
export const SIMPLETAB_OPEN_DEVICES_COMMAND = "simpletab.devices.open";
export const SIMPLETAB_OPEN_ASSISTANT_COMMAND = "simpletab.assistant.open";
export const SIMPLETAB_OPEN_PROPOSALS_COMMAND = "simpletab.proposals.open";
export const SIMPLETAB_OPEN_EXTENSIONS_COMMAND = "simpletab.extensions.open";

@injectable()
export class SimpleTabNavWidget extends ReactWidget {
  static readonly ID = "simpletab-nav-widget";

  private readonly disposables = new DisposableCollection();
  private activePage: SimpleTabPage | null = null;

  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(PageNavigator) private readonly navigator: PageNavigator,
    @inject(ApplicationShell)
    @optional()
    private readonly shell?: ApplicationShell,
  ) {
    super();
    this.id = SimpleTabNavWidget.ID;
    this.title.label = t("nav.viewLabel");
    this.title.caption = t("nav.viewLabel");
    this.title.closable = false;
    this.node.tabIndex = -1;
    this.addClass("simpletab-nav-widget");
  }

  protected override onActivateRequest(msg: Message): void {
    super.onActivateRequest(msg);
    this.node.focus();
  }

  private resolveActivePage(): SimpleTabPage | null {
    if (this.shell === undefined) {
      return null;
    }
    const active = pageFromWidgetId(this.shell.activeWidget?.id);
    if (active !== null) {
      return active;
    }
    const current = pageFromWidgetId(this.shell.currentWidget?.id);
    if (current !== null) {
      return current;
    }
    return pageFromWidgetId(this.shell.getCurrentWidget("main")?.id);
  }

  private refreshActivePage(): void {
    const nextPage = this.resolveActivePage();
    if (nextPage !== this.activePage) {
      this.activePage = nextPage;
      this.update();
    }
  }

  @postConstruct()
  protected init(): void {
    const unsub = this.store.subscribe(() => {
      this.update();
    });
    this.disposables.push({ dispose: unsub });
    this.disposables.push(
      onLocaleChange(() => {
        this.title.label = t("nav.viewLabel");
        this.title.caption = t("nav.viewLabel");
        this.update();
      }),
    );
    if (this.shell !== undefined) {
      this.activePage = this.resolveActivePage();
      this.disposables.push(
        this.shell.onDidChangeCurrentWidget(() => {
          this.refreshActivePage();
        }),
      );
      this.disposables.push(
        this.shell.onDidChangeActiveWidget(() => {
          this.refreshActivePage();
        }),
      );
    }
    this.toDispose.push(this.disposables);
    this.update();
  }

  protected override render(): React.ReactNode {
    const { status, state } = this.store.getSnapshot();
    return (
      <SimpleTabNavView
        status={status}
        state={state}
        selectedRoundId={this.store.getSelectedRoundId() ?? undefined}
        activePage={this.activePage}
        locale={getLocale()}
        onSelectRound={(roundId) => this.store.setSelectedRoundId(roundId)}
        onOpenPage={(page, opts) => {
          void this.navigator.openPage(page, opts);
        }}
        onChangeLocale={(nextLocale: SupportedLocale) => setLocale(nextLocale)}
      />
    );
  }
}
