import { CommandService, DisposableCollection } from "@theia/core/lib/common";
import { Message } from "@theia/core/lib/browser";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import { inject, injectable, optional, postConstruct } from "@theia/core/shared/inversify";
import * as React from "@theia/core/shared/react";
import type { ActionRunner } from "../actions/action";
import { commandActionRunner } from "../actions/action-runner";
import { PresenceChips } from "../components/presence-chips";
import { ResultsView } from "../components/results-view";
import { onLocaleChange, t } from "../i18n";
import { TournamentStore } from "../store/tournament-store";
import { PageNavigator } from "../workflow/page-navigation";

@injectable()
export class ResultsWidget extends ReactWidget {
  static readonly ID = "simpletab-results-widget";

  private readonly disposables = new DisposableCollection();

  private readonly run: ActionRunner;

  @inject(PageNavigator)
  @optional()
  private readonly navigator?: PageNavigator;

  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(CommandService) commands: CommandService,
  ) {
    super();
    this.run = commandActionRunner(commands);
    this.id = ResultsWidget.ID;
    this.title.label = t("results.widgetLabel");
    this.title.caption = t("results.widgetLabel");
    this.title.closable = true;
    this.node.tabIndex = -1;
    this.addClass("simpletab-results-widget");
  }

  protected override onActivateRequest(msg: Message): void {
    super.onActivateRequest(msg);
    void this.store.setPresence({ view: "results" });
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
        this.title.label = t("results.widgetLabel");
        this.title.caption = t("results.widgetLabel");
        this.update();
      }),
    );
    this.toDispose.push(this.disposables);
    this.update();
  }

  protected override render(): React.ReactNode {
    const snapshot = this.store.getSnapshot();
    const presence = snapshot.status.presence ?? snapshot.status.device?.presence ?? [];
    const selfId = snapshot.status.device?.deviceId ?? "host";
    return (
      <>
      <PresenceChips entries={presence} view="results" selfId={selfId} />
      <ResultsView
        state={snapshot.state}
        status={snapshot.status}
        selectedRoundId={this.store.getSelectedRoundId() ?? undefined}
        onSelectRound={(roundId) => this.store.setSelectedRoundId(roundId)}
        onNavigate={
          this.navigator
            ? (page, opts) => {
                void this.navigator!.openPage(page, opts);
              }
            : undefined
        }
        run={this.run}
      />
      </>
    );
  }
}
