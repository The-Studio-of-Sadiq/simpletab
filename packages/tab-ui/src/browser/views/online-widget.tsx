import { CommandService, DisposableCollection } from "@theia/core/lib/common";
import { Message } from "@theia/core/lib/browser";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import {
  inject,
  injectable,
  optional,
  postConstruct,
} from "@theia/core/shared/inversify";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { commandActionRunner } from "../actions/action-runner";
import { OnlineView } from "../components/online-view";
import { onLocaleChange, t } from "../i18n";
import { TournamentStore } from "../store/tournament-store";
import { PageNavigator } from "../workflow/page-navigation";

@injectable()
export class OnlineWidget extends ReactWidget {
  static readonly ID = "simpletab-online-widget";

  private readonly disposables = new DisposableCollection();

  private readonly run: ActionRunner;

  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(CommandService) commands: CommandService,
    @inject(PageNavigator) @optional() private readonly navigator?: PageNavigator,
  ) {
    super();
    this.run = commandActionRunner(commands);
    this.id = OnlineWidget.ID;
    this.title.label = t("online.widgetLabel");
    this.title.caption = t("online.widgetLabel");
    this.title.closable = true;
    this.node.tabIndex = -1;
    this.addClass("simpletab-online-widget");
  }

  protected override onActivateRequest(msg: Message): void {
    super.onActivateRequest(msg);
    this.node.focus();
  }

  @postConstruct()
  protected init(): void {
    const unsub = this.store.subscribe(() => {
      this.update();
    });
    this.disposables.push({ dispose: unsub });
    this.disposables.push(
      onLocaleChange(() => {
        this.title.label = t("online.widgetLabel");
        this.title.caption = t("online.widgetLabel");
        this.update();
      }),
    );
    this.toDispose.push(this.disposables);
    this.update();
  }

  private readonly loadArchiveStatus = () => this.store.getArchiveStatus();

  protected override render(): React.ReactNode {
    const snapshot = this.store.getSnapshot();
    const navigator = this.navigator;
    return (
      <OnlineView
        state={snapshot.state}
        status={snapshot.status}
        run={this.run}
        loadArchiveStatus={this.loadArchiveStatus}
        onNavigate={
          navigator
            ? (page, opts) => {
                void navigator.openPage(page, opts);
              }
            : undefined
        }
      />
    );
  }
}
