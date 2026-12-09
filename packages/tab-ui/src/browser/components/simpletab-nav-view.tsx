import type { HostStatus, ProjectedState } from "@simpletab/host/lib/common/host-protocol";
import * as React from "@theia/core/shared/react";
import { t, type SupportedLocale } from "../i18n";
import { stateHasPermission } from "../lib/permissions";
import {
  PAGE_COMMANDS,
  type PageNavigateHandler,
  type SimpleTabPage,
} from "../workflow/page-navigation";
import {
  computeRoundWorkflow,
  ROUND_STEP_ORDER,
  type RoundStep,
  type RoundStepId,
  type RoundStepState,
} from "../workflow/round-workflow";
import { BrandMark } from "./brand-mark";
import { getDefaultRoundId } from "./round-picker";

export interface SimpleTabNavViewProps {
  status: HostStatus;
  state: ProjectedState | null;
  selectedRoundId?: string;
  activePage?: SimpleTabPage | null;
  locale: SupportedLocale;
  onSelectRound: (roundId: string) => void;
  onOpenPage: PageNavigateHandler;
  onChangeLocale: (locale: SupportedLocale) => void;
}

interface PlainNavItem {
  kind: "plain";
  key: string;
  page: SimpleTabPage;
  commandId: string;
  label: string;
  isActive: boolean;
}

interface StepNavItem {
  kind: "step";
  key: string;
  stepId: RoundStepId;
  page: SimpleTabPage;
  commandId: string;
  label: string;
  stepState: RoundStepState;
  stateText: string;
  isActive: boolean;
}

type NavItem = PlainNavItem | StepNavItem;

interface NavGroup {
  id: string;
  heading: React.ReactNode;
  roundSwitcher?: React.ReactNode;
  items: NavItem[];
}

const STEP_TO_PAGE: Readonly<Record<RoundStepId, SimpleTabPage>> = {
  checkin: "checkin",
  draw: "draw",
  allocation: "allocation",
  release: "releases",
  motions: "motions",
  results: "results",
  complete: "results",
};

const PLAIN_ROUND_PAGES: ReadonlyArray<{ page: SimpleTabPage; labelKey: string }> = [
  { page: "checkin", labelKey: "nav.openCheckin" },
  { page: "draw", labelKey: "nav.openDraw" },
  { page: "allocation", labelKey: "nav.openAllocation" },
  { page: "motions", labelKey: "nav.openMotions" },
  { page: "results", labelKey: "nav.openResults" },
];

function stepLabel(stepId: RoundStepId): string {
  switch (stepId) {
    case "checkin":
      return t("nav.stepCheckin");
    case "draw":
      return t("nav.stepDraw");
    case "allocation":
      return t("nav.stepAllocation");
    case "release":
      return t("nav.stepRelease");
    case "motions":
      return t("nav.stepMotions");
    case "results":
      return t("nav.stepResults");
    case "complete":
      return t("nav.stepComplete");
  }
}

function stepIconClass(stepState: RoundStepState): string {
  switch (stepState) {
    case "done":
      return "codicon codicon-check";
    case "next":
      return "codicon codicon-arrow-right";
    case "waiting":
      return "codicon codicon-lock";
    case "optional":
      return "codicon codicon-circle-large-outline";
  }
}

function formatStepStateText(step: RoundStep, cancelled: boolean): string {
  let base: string;
  switch (step.state) {
    case "done":
      base = t("nav.stepDone");
      break;
    case "next":
      base = t("nav.stepNext");
      break;
    case "optional":
      base = t("nav.stepOptional");
      break;
    case "waiting":
      if (cancelled) {
        base = t("nav.stepCancelled");
      } else if (step.waitingFor !== undefined) {
        base = t("nav.stepWaitingFor", { step: stepLabel(step.waitingFor) });
      } else {
        base = t("nav.stepWaiting");
      }
      break;
  }
  if (step.progress !== undefined && step.progress.total > 0) {
    return `${base} · ${t("nav.stepProgress", {
      done: step.progress.done,
      total: step.progress.total,
    })}`;
  }
  return base;
}

export const SimpleTabNavView: React.FC<SimpleTabNavViewProps> = ({
  status,
  state,
  selectedRoundId,
  activePage = null,
  locale,
  onSelectRound,
  onOpenPage,
  onChangeLocale,
}) => {
  const baseId = React.useId();

  const sortedRounds = React.useMemo(
    () =>
      state === null
        ? []
        : [...state.rounds].sort(
            (left, right) => left.seq - right.seq || left.id.localeCompare(right.id),
          ),
    [state],
  );

  const effectiveRoundId = React.useMemo(() => {
    if (state === null || sortedRounds.length === 0) {
      return "";
    }
    if (
      selectedRoundId !== undefined &&
      sortedRounds.some((round) => round.id === selectedRoundId)
    ) {
      return selectedRoundId;
    }
    return getDefaultRoundId(state);
  }, [state, sortedRounds, selectedRoundId]);

  const selectedRound = React.useMemo(
    () => sortedRounds.find((round) => round.id === effectiveRoundId),
    [sortedRounds, effectiveRoundId],
  );

  const workflow = React.useMemo(() => {
    if (state === null || selectedRound === undefined) {
      return null;
    }
    return computeRoundWorkflow(state, selectedRound.id);
  }, [state, selectedRound]);

  const activeRounds = React.useMemo(
    () => sortedRounds.filter((round) => round.cancelled !== true),
    [sortedRounds],
  );
  const allRoundsComplete =
    activeRounds.length > 0 && activeRounds.every((round) => round.completed === true);

  const canViewFeedback =
    state === null || stateHasPermission(state, "feedback.view");
  const canManageCredentials =
    state === null || stateHasPermission(state, "credentials.manage");
  const canManageLinks =
    state === null || stateHasPermission(state, "links.manage");
  const canManageDevices =
    state === null || stateHasPermission(state, "devices.manage");
  const canUseAssistant =
    state !== null && stateHasPermission(state, "results.enter");
  const canViewProposals =
    state === null ||
    (state.permissions?.length ?? 0) > 0 ||
    state.roleId === "ai";
  const pendingProposalCount =
    state?.proposals?.filter((proposal) => proposal.status === "pending").length ?? 0;

  const summaryText =
    status.open && status.slug
      ? t("nav.tournamentSummary", {
          slug: status.slug,
          seq: status.headSeq ?? 0,
        })
      : t("nav.noTournament");

  const plainItem = (
    page: SimpleTabPage,
    label: string,
    visible = true,
    key = page,
  ): PlainNavItem[] =>
    visible
      ? [
          {
            kind: "plain",
            key,
            page,
            commandId: PAGE_COMMANDS[page],
            label,
            isActive: activePage === page,
          },
        ]
      : [];

  const roundItems: NavItem[] =
    workflow !== null && selectedRound !== undefined
      ? ROUND_STEP_ORDER.flatMap((stepId) => {
          const step = workflow.steps.find((item) => item.id === stepId);
          if (step === undefined) {
            return [];
          }
          const page = STEP_TO_PAGE[stepId];
          // Releases is uniquely highlighted in "After the rounds"; Results is highlighted on the Results step.
          const isActive =
            stepId !== "release" && stepId !== "complete" && activePage === page;
          return [
            {
              kind: "step" as const,
              key: `step-${stepId}`,
              stepId,
              page,
              commandId: PAGE_COMMANDS[page],
              label: stepLabel(stepId),
              stepState: step.state,
              stateText: formatStepStateText(step, workflow.cancelled),
              isActive,
            },
          ];
        })
      : PLAIN_ROUND_PAGES.flatMap(({ page, labelKey }) =>
          plainItem(page, t(labelKey)),
        );

  const roundHeading =
    selectedRound !== undefined ? (
      <>
        <span>{selectedRound.name}</span>
        {allRoundsComplete ? (
          <span className="simpletab-nav-all-complete">
            {` · ${t("nav.allRoundsComplete")}`}
          </span>
        ) : null}
      </>
    ) : (
      t("nav.groupRound")
    );

  const roundSwitcher =
    sortedRounds.length > 0 ? (
      <select
        className="simpletab-nav-round-select"
        aria-label={t("nav.roundSwitcherLabel")}
        value={effectiveRoundId}
        onChange={(e) => onSelectRound(e.target.value)}
      >
        {sortedRounds.map((round) => {
          const tags: string[] = [];
          if (round.cancelled) {
            tags.push(t("roundPicker.cancelledTag"));
          } else if (round.completed) {
            tags.push(t("roundPicker.completedTag"));
          }
          const suffix = tags.length > 0 ? ` ${tags.join(" ")}` : "";
          return (
            <option key={round.id} value={round.id}>
              {`${round.name}${suffix}`}
            </option>
          );
        })}
      </select>
    ) : undefined;

  const groups: NavGroup[] = [
    {
      id: "prepare",
      heading: t("nav.groupPrepare"),
      items: [
        ...plainItem("setup", t("nav.openSetup")),
        ...plainItem("settings", t("nav.openSettings")),
        ...plainItem("online", t("nav.openOnline")),
        ...plainItem("participants", t("nav.openParticipants")),
      ],
    },
    {
      id: "round",
      heading: roundHeading,
      roundSwitcher,
      items: roundItems,
    },
    {
      id: "after",
      heading: t("nav.groupAfterRounds"),
      items: [
        ...plainItem("standings", t("nav.openStandings")),
        ...plainItem("break", t("nav.openBreak")),
        ...plainItem("releases", t("nav.openReleases")),
        ...plainItem("feedback", t("nav.openFeedback"), canViewFeedback),
      ],
    },
    {
      id: "tools",
      heading: t("nav.groupTools"),
      items: [
        ...plainItem("devices", t("nav.openDevices"), canManageDevices),
        ...plainItem(
          "proposals",
          t("nav.openProposals", { count: pendingProposalCount }),
          canViewProposals,
        ),
        ...plainItem("assistant", t("nav.openAssistant"), canUseAssistant),
        ...plainItem("projector", t("nav.openProjector")),
        ...plainItem("links", t("nav.openLinks"), canManageLinks),
        ...plainItem("changelog", t("nav.openChangelog")),
        ...plainItem("credentials", t("nav.openCredentials"), canManageCredentials),
        ...plainItem("status", t("nav.openStatus")),
        ...plainItem("extensions", t("nav.openExtensions")),
      ],
    },
  ];

  const openRoundContext =
    selectedRound !== undefined ? { roundId: selectedRound.id } : undefined;

  return (
    <div className="simpletab-sidebar">
      <div className="simpletab-brand">
        <BrandMark />
        <span className="simpletab-brand-name">SimpleTab</span>
      </div>
      <div role="status">{summaryText}</div>

      <nav className="simpletab-nav-list" aria-label={t("nav.containerTitle")}>
        {groups.map((group) => {
          if (group.items.length === 0) {
            return null;
          }
          const headingId = `${baseId}-group-${group.id}`;
          return (
            <section
              key={group.id}
              className="simpletab-nav-group"
              aria-labelledby={headingId}
            >
              <div className="simpletab-nav-group-header">
                <h2 id={headingId} className="simpletab-nav-heading">
                  {group.heading}
                </h2>
              </div>
              {group.roundSwitcher !== undefined ? (
                <div className="simpletab-nav-round-switcher">
                  {group.roundSwitcher}
                </div>
              ) : null}
              <ul className="simpletab-nav-items">
                {group.items.map((item) => {
                  if (item.kind === "step") {
                    const classes = [
                      "theia-button",
                      "secondary",
                      "simpletab-nav-btn",
                      "simpletab-nav-step",
                      `simpletab-nav-step-${item.stepState}`,
                      item.isActive ? "is-active" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <li key={item.key} className="simpletab-nav-item">
                        <button
                          type="button"
                          className={classes}
                          data-action={item.commandId}
                          aria-current={item.isActive ? "page" : undefined}
                          onClick={() => onOpenPage(item.page, openRoundContext)}
                        >
                          <span
                            className={`${stepIconClass(item.stepState)} simpletab-nav-step-icon`}
                            aria-hidden="true"
                          />
                          <span className="simpletab-nav-step-body">
                            <span className="simpletab-nav-step-label">
                              {item.label}
                            </span>
                            <span className="simpletab-nav-step-state">
                              {item.stateText}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  }
                  const classes = [
                    "theia-button",
                    "secondary",
                    "simpletab-nav-btn",
                    item.isActive ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <li key={item.key} className="simpletab-nav-item">
                      <button
                        type="button"
                        className={classes}
                        data-action={item.commandId}
                        aria-current={item.isActive ? "page" : undefined}
                        onClick={() => onOpenPage(item.page)}
                      >
                        {item.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </nav>

      <div className="simpletab-field">
        <label htmlFor="simpletab-locale-select">{t("nav.languageLabel")}</label>
        <select
          id="simpletab-locale-select"
          value={locale}
          onChange={(e) => onChangeLocale(e.target.value as SupportedLocale)}
        >
          <option value="en">{t("nav.localeEn")}</option>
          <option value="bn">{t("nav.localeBn")}</option>
        </select>
      </div>
    </div>
  );
};
