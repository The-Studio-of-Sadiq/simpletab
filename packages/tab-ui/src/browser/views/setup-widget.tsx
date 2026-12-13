import { CommandService, DisposableCollection } from "@theia/core/lib/common";
import { Message } from "@theia/core/lib/browser";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import { inject, injectable, optional, postConstruct } from "@theia/core/shared/inversify";
import * as React from "@theia/core/shared/react";
import { FileDialogService } from "@theia/filesystem/lib/browser/file-dialog";
import type { ActionRunner } from "../actions/action";
import { commandActionRunner } from "../actions/action-runner";
import { DeviceBanner } from "../components/device-banner";
import { JoinHostPanel } from "../components/join-host-panel";
import { PromotePanel, ReplacedBanner } from "../components/promote-panel";
import { SetupView } from "../components/setup-view";
import { onLocaleChange, t } from "../i18n";
import { TournamentStore } from "../store/tournament-store";
import { PageNavigator } from "../workflow/page-navigation";

@injectable()
export class SetupWidget extends ReactWidget {
  static readonly ID = "simpletab-setup-widget";

  private readonly disposables = new DisposableCollection();

  private readonly run: ActionRunner;

  private wizardCompleted = false;

  private viewKey = 0;

  constructor(
    @inject(TournamentStore) private readonly store: TournamentStore,
    @inject(CommandService) commands: CommandService,
    @inject(FileDialogService)
    @optional()
    private readonly fileDialogService?: FileDialogService,
    @inject(PageNavigator) @optional() private readonly navigator?: PageNavigator,
  ) {
    super();
    this.run = commandActionRunner(commands);
    this.id = SetupWidget.ID;
    this.title.label = t("setup.widgetLabel");
    this.title.caption = t("setup.widgetLabel");
    this.title.closable = true;
    this.node.tabIndex = -1;
    this.addClass("simpletab-setup-widget");
  }

  protected override onActivateRequest(msg: Message): void {
    super.onActivateRequest(msg);
    this.node.focus();
  }

  protected override onAfterHide(msg: Message): void {
    super.onAfterHide(msg);
    if (this.wizardCompleted) {
      this.wizardCompleted = false;
      this.viewKey += 1;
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
        this.title.label = t("setup.widgetLabel");
        this.title.caption = t("setup.widgetLabel");
        this.update();
      }),
    );
    this.toDispose.push(this.disposables);
    this.update();
  }

  private async pickDirectory(): Promise<string | undefined> {
    if (this.fileDialogService === undefined) {
      return undefined;
    }
    const uri = await this.fileDialogService.showOpenDialog({
      title: t("setup.directoryLabel"),
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
    });
    return uri?.path.fsPath();
  }

  private async pickDbFile(): Promise<string | undefined> {
    if (this.fileDialogService === undefined) {
      return undefined;
    }
    const uri = await this.fileDialogService.showOpenDialog({
      title: t("setup.openExisting"),
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { SimpleTab: ["db"] },
    });
    return uri?.path.fsPath();
  }

  private readonly loadJoinProgress = () => this.store.getJoinProgress();
  private async pickCopyFile(): Promise<string | undefined> {
    if (this.fileDialogService === undefined) {
      return undefined;
    }
    const uri = await this.fileDialogService.showOpenDialog({
      title: t("promote.newerCopyLabel"),
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { SimpleTab: ["simpletab"] },
    });
    return uri?.path.fsPath();
  }

  protected override render(): React.ReactNode {
    const snapshot = this.store.getSnapshot();
    const device = snapshot.status.device;
    return (
      <>
        {snapshot.status.replacedBy !== undefined ? <ReplacedBanner info={snapshot.status.replacedBy} /> : null}
        {device !== undefined ? (
          <DeviceBanner device={device} run={this.run} />
        ) : null}
        {device !== undefined ? (
          <PromotePanel
            device={device}
            run={this.run}
            {...(this.fileDialogService !== undefined
              ? { onPickDirectory: () => this.pickDirectory(), onPickFile: () => this.pickCopyFile() }
              : {})}
          />
        ) : null}
      <SetupView
        key={this.viewKey}
        state={snapshot.state}
        status={snapshot.status}
        run={this.run}
        onNavigate={(page, opts) => { void this.navigator?.openPage(page, opts); }}
        onCreated={() => {
          this.wizardCompleted = true;
          this.navigator?.markTournamentWorkspaceOwed();
        }}
        onFinishCreate={(page) => { void this.navigator?.openTournamentThenPage(page); }}
        onPickDirectory={
          this.fileDialogService ? () => this.pickDirectory() : undefined
        }
        onPickDbFile={
          this.fileDialogService ? () => this.pickDbFile() : undefined
        }
      />
        {!snapshot.status.open && device === undefined ? (
          <JoinHostPanel run={this.run} loadProgress={this.loadJoinProgress} />
        ) : null}
      </>
    );
  }
}
