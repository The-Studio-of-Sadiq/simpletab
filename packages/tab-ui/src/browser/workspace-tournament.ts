import { FileUri } from "@theia/core/lib/common/file-uri";
import { inject, injectable } from "@theia/core/shared/inversify";
import { FileService } from "@theia/filesystem/lib/browser/file-service";
import type { FileStat } from "@theia/filesystem/lib/common/files";
import { WorkspaceService } from "@theia/workspace/lib/browser";

export const TOURNAMENT_DB_SUFFIX = ".simpletab.db";

export interface WorkspaceFolderReader {
  ready: Promise<void>;
  isMultiRootWorkspaceOpened: boolean;
  tryGetRoots(): readonly Pick<FileStat, "resource" | "isDirectory">[];
}

export interface DirectoryResolver {
  resolve(
    resource: FileStat["resource"],
    options: { resolveMetadata: true },
  ): Promise<Pick<FileStat, "isDirectory" | "children">>;
}

/**
 * True when a directory entry is an existing regular, non-empty `<slug>.simpletab.db` file.
 * Excludes directories, symlinks, zero-byte files, and `-wal` / `-shm` / `-journal` siblings.
 */
export function isTournamentDbFile(
  entry: Pick<
    FileStat,
    "name" | "isFile" | "isDirectory" | "isSymbolicLink" | "size" | "resource"
  >,
): boolean {
  return (
    entry.resource.scheme === "file" &&
    entry.isFile &&
    !entry.isDirectory &&
    !entry.isSymbolicLink &&
    typeof entry.size === "number" &&
    entry.size > 0 &&
    entry.name.endsWith(TOURNAMENT_DB_SUFFIX)
  );
}

/**
 * Returns the filesystem path of the single `.simpletab.db` file in `folder`, or `undefined`
 * when there are zero or multiple matching files.
 */
export function selectSingleTournamentDb(
  folder: Pick<FileStat, "isDirectory" | "children"> | undefined,
): string | undefined {
  if (!folder?.isDirectory || !Array.isArray(folder.children)) {
    return undefined;
  }
  const matches = folder.children.filter((entry) => isTournamentDbFile(entry));
  if (matches.length !== 1) {
    return undefined;
  }
  return FileUri.fsPath(matches[0].resource);
}

/**
 * Lists the single open workspace folder (rejecting empty or multi-root workspaces) and returns
 * the listed `.simpletab.db` path when exactly one valid database file is present directly inside.
 */
export async function findSingleTournamentDb(
  workspace: WorkspaceFolderReader,
  files: DirectoryResolver,
): Promise<string | undefined> {
  await workspace.ready;
  if (workspace.isMultiRootWorkspaceOpened) {
    return undefined;
  }
  const roots = workspace.tryGetRoots();
  if (roots.length !== 1) {
    return undefined;
  }
  const root = roots[0];
  if (!root.isDirectory || root.resource.scheme !== "file") {
    return undefined;
  }
  const resolved = await files.resolve(root.resource, { resolveMetadata: true });
  return selectSingleTournamentDb(resolved);
}

/**
 * Looks up a single `.simpletab.db` file in the current single-folder Theia workspace at start-up.
 * Kept separate from TournamentStore to avoid an injection cycle with GuardedFileService.
 */
@injectable()
export class WorkspaceTournamentFinder {
  constructor(
    @inject(WorkspaceService)
    private readonly workspaceService: WorkspaceService,
    @inject(FileService)
    private readonly fileService: FileService,
  ) {}

  findSingleTournamentDb(): Promise<string | undefined> {
    return findSingleTournamentDb(this.workspaceService, this.fileService);
  }
}
