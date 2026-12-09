import { CommandService, DisposableCollection } from "@theia/core/lib/common";
import { Message } from "@theia/core/lib/browser";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import { inject, injectable, optional, postConstruct } from "@theia/core/shared/inversify";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { commandActionRunner } from "../actions/action-runner";
import { MotionsView } from "../components/motions-view";
import { onLocaleChange, t } from "../i18n";
import { TournamentStore } from "../store/tournament-store";
import { PageNavigator } from "../workflow/page-navigation";

@injectable()
export class MotionsWidget extends ReactWidget {
  static readonly ID = "simpletab-motions-widget";

  private readonly disposables = new DisposableCollection();

  private readonly run: ActionRunner;

  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(CommandService) commands: CommandService,
    @inject(PageNavigator) @optional() private readonly navigator?: PageNavigator,
  ) {
    super();
    this.run = commandActionRunner(commands);
    this.id = MotionsWidget.ID;
    this.title.label = t("motions.widgetLabel");
    this.title.caption = t("motions.widgetLabel");
    this.title.closable = true;
    this.node.tabIndex = -1;
    this.addClass("simpletab-motions-widget");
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
        this.title.label = t("motions.widgetLabel");
        this.title.caption = t("motions.widgetLabel");
        this.update();
      }),
    );
    this.toDispose.push(this.disposables);
    this.update();
  }

  protected override render(): React.ReactNode {
    const snapshot = this.store.getSnapshot();
    const navigator = this.navigator;
    return (
      <MotionsView
        state={snapshot.state}
        status={snapshot.status}
        selectedRoundId={this.store.getSelectedRoundId() ?? undefined}
        onSelectRound={(roundId) => this.store.setSelectedRoundId(roundId)}
        run={this.run}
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
