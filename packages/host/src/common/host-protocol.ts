import type {
  ConnectedDeviceInfo,
  IssuedPairingCode,
  PendingJoin,
  PresenceEntry,
  PresenceInfo,
} from "./collab-protocol";
import type { PublicChainItem } from "@simpletab/core/changelog";
import type {
  LateSubmissionRecord,
  OpBallotSubmission,
  OpRequest,
  OpRound,
  OpTournament,
  ProposalRecord,
  RecordKey,
} from "@simpletab/core/ops";
import type { Permission } from "@simpletab/core/permissions";
import type { ProjectableState } from "@simpletab/core/projection";
import type { BallotIntakeRecord } from "@simpletab/core/types";
import type { RpcServer } from "@theia/core/lib/common/messaging";

export const HOST_SERVICE_PATH = "/services/simpletab-host";

export const HostService = Symbol("HostService");
export const HostServiceClient = Symbol("HostServiceClient");

export interface HostLockInfo {
  lockId: string;
  opType: string;
  actorRef: string;
  startedAt: string;
  roundId?: string;
}

export type CancelLongErrorCode = "NO_TOURNAMENT" | "FORBIDDEN" | "NOT_FOUND";

export type HostCancelLongResult =
  | { ok: true; lockId: string }
  | { ok: false; code: CancelLongErrorCode; errors: string[] };

export type HostIntegrityStage =
  | "changelog"
  | "snapshot"
  | "replay"
  | "live_state";

export interface HostIntegrityCheckResult {
  ok: boolean;
  stage?: HostIntegrityStage;
  seq?: number;
  reason?: string;
  checkedAt?: string;
}

export type BallotCollectionMode = "online" | "online_qr" | "qr_only";

export type SyncPausedReason =
  | "OFF"
  | "QR_ONLY"
  | "INTEGRITY_FAILED"
  | "NO_SERVICE_URL"
  | "NO_KEY"
  | "HOST_STALE"
  | "KEY_REVOKED"
  | "QUOTA_EXHAUSTED"
  | "OFFLINE";

export interface SyncStatus {
  enabled: boolean;
  active: boolean;
  pausedReason?: SyncPausedReason;
  pausedDetail?: string;
  stuckOn?: {
    rowid: number;
    submissionId: string;
    code: string;
    errors: string[];
  };
  setAsideCount?: number;
  setAsideSubmissions?: SetAsideSubmissionSummary[];
  storedHostNumber?: number;
  hostNumber: number;
  ackedThrough: number;
  lastPushAt?: string;
  lastPullAt?: string;
  lastAckAt?: string;
  lastPublishAt?: string;
  shareLeft?: number;
  clockSkewMs?: number;
  clockSkewWarning?: boolean;
  consecutiveFailures: number;
  nextPollAt?: string;
}

export interface SetAsideSubmissionSummary {
  submissionId: string;
  type: string;
  roundId: string;
  participantName?: string;
  receivedAt: string;
  reasons: string[];
}

export interface OnlineSettings {
  ballotPortal: boolean;
  livePublicSite: boolean;
  githubArchive: boolean;
  onlineRegistration: boolean;
  ballotCollection: BallotCollectionMode;
  trustSignedBallots: boolean;
  keyRequestedAt?: string;
  cdnHost?: string;
  ballotsOrigin?: string;
  /** Cloudflare account id for the tournament's Pages project (not secret; M4). */
  cloudflareAccountId?: string;
  /** Cloudflare Pages project name, e.g. "wudc2027" for wudc2027.pages.dev (not secret; M4). */
  pagesProject?: string;
  /** GitHub archive repository as "owner/name" (not secret; section 10.1). */
  githubRepo?: string;
  /** Follow each live publish with an archive commit, at most one every 10 minutes (off by default). */
  githubArchiveMirror?: boolean;
  /** ISO 8601 UTC timestamp when online ballots were permanently closed via `/v1/host/close`. */
  closedAt?: string;
}

export const DEFAULT_ONLINE_SETTINGS: Readonly<OnlineSettings> = {
  ballotPortal: false,
  livePublicSite: false,
  githubArchive: false,
  onlineRegistration: false,
  ballotCollection: "online",
  trustSignedBallots: false,
};

export type PublishState =
  | "idle"
  | "building"
  | "uploading"
  | "anchoring"
  | "confirming"
  | "done"
  | "failed"
  | "not_configured";

/** Status of the public results site publisher (design section 10). */
export interface PublishStatus {
  state: PublishState;
  /** When this status was recorded (ISO 8601 UTC). */
  at?: string;
  /** Public site URL after a successful publish. */
  url?: string;
  /** Plain-language reason for `failed` / `not_configured`; never contains secrets. */
  reason?: string;
  /** When a failed publish will be retried automatically. */
  nextRetryAt?: string;
}

export type ArchiveState =
  | "idle"
  | "building"
  | "uploading"
  | "confirming"
  | "done"
  | "failed"
  | "not_configured";

/** Status of the permanent GitHub archive (design section 10.1). */
export interface ArchiveStatus {
  state: ArchiveState;
  at?: string;
  /** GitHub Pages address of the archive. */
  url?: string;
  /** The `gh-pages` commit of the last archive. */
  commitSha?: string;
  /** True when nothing changed since the previous archive, so no commit was made. */
  unchanged?: boolean;
  /** Plain-language reason for `failed` / `not_configured`, or a note on a `done` archive. */
  reason?: string;
}

export interface PairableRole {
  id: string;
  name: string;
}

export interface PairedDeviceInfo {
  deviceId: string;
  name: string;
  roleId: string;
  roleName: string;
  approvedAt: string;
  connected: boolean;
}

/** The Devices page (design section 4, amendment 7). */
export interface DevicesStatus {
  /** "Allow devices to connect" is on and the server is listening. */
  running: boolean;
  port?: number;
  /** This laptop's LAN addresses devices can connect to. */
  addresses: string[];
  /** SHA-256 fingerprint of the host certificate (devices pin it). */
  hostFingerprint?: string;
  /** Plain-language reason the server could not start. */
  error?: string;
  codes: IssuedPairingCode[];
  pendingJoins: PendingJoin[];
  connected: ConnectedDeviceInfo[];
  devices: PairedDeviceInfo[];
  succession: string[];
  pairableRoles: PairableRole[];
}

export type DeviceConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  /** The host removed this device; its copy was deleted. */
  | "removed"
  /** This laptop knows a newer host than the one it is paired with (that host was replaced). */
  | "superseded";

export interface QueuedEditInfo {
  id: string;
  opType: string;
  queuedAt: string;
}

export interface RejectedEditInfo extends QueuedEditInfo {
  /** The host's reasons, in plain language. */
  errors: string[];
  at: string;
}

/** This laptop runs as a staff device of another host (design section 4.1). */
export interface DeviceModeStatus {
  connection: DeviceConnectionState;
  /** This laptop's device id at the host. */
  deviceId: string;
  hostAddress: string;
  deviceName: string;
  roleId: string;
  roleName: string;
  lastConnectedAt?: string;
  error?: string;
  /** Edits waiting to be sent, oldest first. */
  queued: QueuedEditInfo[];
  /** Edits the host refused after a reconnect. */
  rejected: RejectedEditInfo[];
  presence: PresenceEntry[];
  /** Tab directors only: the full copy this laptop keeps for promotion. */
  copy?: { lastSeq: number; headHash?: string; error?: string };
  /** Tab directors only: this laptop's rank in the succession list (1 = promote first). */
  successionRank?: number;
  /** Better-ranked tab-director laptops, by name, so the person promotes the right one. */
  betterRanked?: string[];
}

/** Set when another host beat this one; the tournament is then read-only (section 4, step 7). */
export interface ReplacedInfo {
  hostNumber: number;
  hostRank: number;
  at: string;
  /** `<slug>.divergent.simpletab` with this host's ops after the fork point, for manual review. */
  divergentFile?: string;
  forkSeq: number;
}

/** Why a scanned QR ballot was not taken (the UI words each kind). */
export type QrIntakeFailureKind =
  | "empty"
  /** The host has no private links, so no QR ballot can be checked. */
  | "needs_links"
  /** No participant's link key matches: a forged, damaged or other tournament's code. */
  | "no_matching_key"
  | "wrong_tournament"
  | "invalid_payload"
  | "missing_ids"
  | "invalid"
  /** This ballot was already received (the same code scanned again). */
  | "duplicate"
  /** A device that cannot reach the host cannot check codes. */
  | "offline"
  /** The code was valid but the ballot op was refused (see errors). */
  | "rejected";

export type QrReceiveResult =
  | { ok: true; seq: number; roundId: string; debateId: string }
  | { ok: false; kind: QrIntakeFailureKind; errors: string[]; detail?: string };

export interface PromoteParams {
  /** Folder for the new host's tournament database. */
  directory: string;
  /** A `.simpletab` copy saved on another tab director's laptop, when it is newer than this one. */
  newerCopyPath?: string;
}

export type JoinState = "idle" | "connecting" | "waiting" | "joined" | "failed";

export interface JoinProgress {
  state: JoinState;
  /** The six words to compare with the host's screen, once connected. */
  words?: string[];
  error?: string;
}

export interface JoinHostParams {
  /** "192.168.1.20", "192.168.1.20:47820" or "wss://…". */
  address: string;
  code: string;
  deviceName: string;
}

export interface HostStatus {
  open: boolean;
  slug?: string;
  workspaceDir?: string;
  headSeq?: number;
  integrityOk?: boolean;
  canSync?: boolean;
  locks: HostLockInfo[];
  fastCheck?: HostIntegrityCheckResult;
  fullCheck?: HostIntegrityCheckResult;
  hostNumber?: number;
  queuedOps?: number;
  onlineSettings?: OnlineSettings;
  syncStatus?: SyncStatus;
  /** Present when this laptop is a staff device of another host. */
  device?: DeviceModeStatus;
  /** Who is working where (host: its connected devices; device: from the host). */
  presence?: PresenceEntry[];
  /** This host was replaced by a promoted one and is read-only. */
  replacedBy?: ReplacedInfo;
  /**
   * Organiser-installed extensions loaded in this process (id@version), until a restart. A laptop
   * promoted to host while they are loaded shows a warning (design section 11, item 6).
   */
  extensionsLoaded?: string[];
}

export interface CreateDemoResult {
  dbPath: string;
  workspaceDir: string;
  status: HostStatus;
}

export type SimpleTabFormatChoice = "bp" | "two-team";

export interface CreateTournamentParams {
  name: string;
  slug: string;
  format: SimpleTabFormatChoice;
  presetId: string;
  prelimRounds?: number;
  directory: string;
}

export interface ProjectedState extends ProjectableState {
  tournament: OpTournament;
  rounds: OpRound[];
  ballots: OpBallotSubmission[];
  seq: number;
  roleId: string;
  permissions?: readonly Permission[];
  lateSubmissions?: LateSubmissionRecord[];
  ballotIntake?: BallotIntakeRecord[];
  versions: Record<RecordKey, number>;
  /** AI proposals the role may see, with each proposed change projected for the role (M6). */
  proposals?: ProposalRecord[];
}

export interface CreateTournamentResult {
  dbPath: string;
  workspaceDir: string;
  status: HostStatus;
  state: ProjectedState;
}

export type SubmitErrorCode =
  | "NO_TOURNAMENT"
  | "FORBIDDEN"
  | "VERSION_CONFLICT"
  | "INVALID"
  | "UNKNOWN_OP"
  | "OVERRIDDEN_BY_HOST"
  | "LOCKED"
  | "CANCELLED"
  | "CANNOT_UNDO"
  /** A staff device is out of reach of the host: the edit waits on the device (section 4.1). */
  | "QUEUED";

export interface SubmitSuccessResult {
  ok: true;
  seq: number;
  writes: RecordKey[];
  committedPayload: unknown;
}

export interface SubmitFailureResult {
  ok: false;
  code: SubmitErrorCode;
  errors: string[];
  current?: Record<RecordKey, number>;
  lockId?: string;
  blockingSeqs?: number[];
}

export type SubmitResult = SubmitSuccessResult | SubmitFailureResult;

export interface StateChangedEvent {
  seq: number;
  type: string;
  writes: RecordKey[];
}

export interface HostServiceClient {
  onStateChanged(event: StateChangedEvent): void;
  onLocksChanged?(locks: HostLockInfo[]): void;
}

export interface OpUndoInfo {
  seq: number;
  writes: RecordKey[];
  hasInverse: boolean;
  inverseOf: number | null;
  undoable: boolean;
  blockingSeqs: number[];
}

export interface RequestServiceKeyParams {
  contact: string;
  note?: string;
}

export type RequestServiceKeyResult =
  | { ok: true; requestedAt: string }
  | { ok: false; error: string };

export type CloseOnlineBallotsResult =
  | { ok: true; closedAt: string; onlineSettings: OnlineSettings }
  | { ok: false; error: string };

export interface HostService extends RpcServer<HostServiceClient> {
  status(): Promise<HostStatus>;
  openTournament(dbPath: string): Promise<HostStatus>;
  createDemoTournament(dir: string): Promise<CreateDemoResult>;
  createTournament(params: CreateTournamentParams): Promise<CreateTournamentResult>;
  submit(request: OpRequest): Promise<SubmitResult>;
  undo(seq: number): Promise<SubmitResult>;
  getLocks(): Promise<HostLockInfo[]>;
  cancelLong(lockId: string): Promise<HostCancelLongResult>;
  getState(): Promise<ProjectedState | null>;
  getDisplayState(): Promise<ProjectedState | null>;
  runFullCheck(): Promise<HostIntegrityCheckResult>;
  getOnlineSettings(): Promise<OnlineSettings>;
  updateOnlineSettings(patch: Partial<OnlineSettings>): Promise<OnlineSettings>;
  requestServiceKey(params: RequestServiceKeyParams): Promise<RequestServiceKeyResult>;
  closeOnlineBallots(): Promise<CloseOnlineBallotsResult>;
  getSyncStatus(): Promise<SyncStatus>;
  pullNow(): Promise<SyncStatus>;
  retrySetAsideSubmission(submissionId: string): Promise<SyncStatus>;
  dismissSetAsideSubmission(submissionId: string): Promise<SyncStatus>;
  publishNow(): Promise<PublishStatus>;
  getPublishStatus(): Promise<PublishStatus>;
  /** Device mode (design section 4.1): join another host as a staff device. */
  startJoin(params: JoinHostParams): Promise<JoinProgress>;
  getJoinProgress(): Promise<JoinProgress>;
  /** Leaves the host and deletes this laptop's copy and pairing. */
  leaveHost(): Promise<void>;
  /** Clears the list of edits the host refused. */
  dismissRejectedEdits(): Promise<void>;
  /** Tells others what this person is looking at (presence chips). */
  setPresence(info: PresenceInfo): Promise<void>;
  /**
   * A scanned QR ballot (one code or all fragments). Always checked on the host, which holds the
   * link secrets; on a device it is forwarded and runs as the device's actor.
   */
  receiveQrBallot(codes: string[]): Promise<QrReceiveResult>;
  /** Tab-director device: become the host from this laptop's copy (design section 4). */
  promoteToHost(params: PromoteParams): Promise<HostStatus>;
  /** Tab-director device: saves this laptop's copy as a `.simpletab` file; returns its path. */
  exportDeviceCopy(directory: string): Promise<string>;
  /** Host: sets the succession list (tab-director device ids, rank 1 first). */
  setSuccession(order: string[]): Promise<void>;
  /** Devices page (design section 4). Every call needs `devices.manage`. */
  getDevicesStatus(): Promise<DevicesStatus>;
  setDevicesEnabled(enabled: boolean, port?: number): Promise<DevicesStatus>;
  issuePairingCode(roleId: string): Promise<IssuedPairingCode>;
  cancelPairingCode(code: string): Promise<void>;
  approveJoin(joinId: string): Promise<void>;
  rejectJoin(joinId: string): Promise<void>;
  removeDevice(deviceId: string): Promise<void>;
  /** "Archive to GitHub" (design section 10.1). */
  archiveNow(): Promise<ArchiveStatus>;
  getArchiveStatus(): Promise<ArchiveStatus>;
  getChangelog(afterSeq?: number, limit?: number): Promise<PublicChainItem[]>;
  getOpUndoInfo(): Promise<OpUndoInfo[]>;
}
