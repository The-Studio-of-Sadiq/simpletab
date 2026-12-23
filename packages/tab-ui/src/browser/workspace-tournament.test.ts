import { FileUri } from "@theia/core/lib/common/file-uri";
import URI from "@theia/core/lib/common/uri";
import type { FileStat } from "@theia/filesystem/lib/common/files";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@theia/filesystem/lib/browser/file-service", () => ({
  FileService: class {},
}));
vi.mock("@theia/workspace/lib/browser", () => ({
  WorkspaceService: class {},
}));

const {
  WorkspaceTournamentFinder,
  findSingleTournamentDb,
  isTournamentDbFile,
  selectSingleTournamentDb,
} = await import("./workspace-tournament");

const folderPath = path.resolve(path.sep, "tournaments", "spring-open");
const folderUri = FileUri.create(folderPath);

function makeEntry(
  name: string,
  overrides: Partial<FileStat> = {},
): FileStat {
  return {
    resource: FileUri.create(path.join(folderPath, name)),
    name,
    isFile: true,
    isDirectory: false,
    isSymbolicLink: false,
    isReadonly: false,
    size: 4096,
    ...overrides,
  };
}

function makeWorkspace(options: {
  roots?: Array<Pick<FileStat, "resource" | "isDirectory">>;
  multiRoot?: boolean;
}) {
  return {
    ready: Promise.resolve(),
    isMultiRootWorkspaceOpened: options.multiRoot ?? false,
    tryGetRoots: () =>
      options.roots ?? [{ resource: folderUri, isDirectory: true }],
  };
}

describe("findSingleTournamentDb", () => {
  it("returns the path when there is exactly one regular, non-empty .simpletab.db file", async () => {
    const dbName = "spring-open.simpletab.db";
    const resolve = vi.fn(async () => ({
      isDirectory: true,
      children: [
        makeEntry(dbName, { size: 8192 }),
        makeEntry(`${dbName}-wal`, { size: 4096 }),
        makeEntry(`${dbName}-shm`, { size: 32768 }),
        makeEntry("teams.csv", { size: 512 }),
      ],
    }));

    const result = await findSingleTournamentDb(makeWorkspace({}), { resolve });
    expect(result).toBe(FileUri.fsPath(FileUri.create(path.join(folderPath, dbName))));
    expect(resolve).toHaveBeenCalledWith(folderUri, { resolveMetadata: true });
  });

  it("returns undefined when there are no .simpletab.db files", async () => {
    const resolve = vi.fn(async () => ({
      isDirectory: true,
      children: [makeEntry("teams.csv"), makeEntry(".gitignore")],
    }));

    expect(await findSingleTournamentDb(makeWorkspace({}), { resolve })).toBeUndefined();
  });

  it("returns undefined when there are several non-empty .simpletab.db files", async () => {
    const resolve = vi.fn(async () => ({
      isDirectory: true,
      children: [
        makeEntry("one.simpletab.db", { size: 4096 }),
        makeEntry("two.simpletab.db", { size: 4096 }),
      ],
    }));

    expect(await findSingleTournamentDb(makeWorkspace({}), { resolve })).toBeUndefined();
  });

  it("ignores zero-byte .simpletab.db files", async () => {
    const emptyOnly = vi.fn(async () => ({
      isDirectory: true,
      children: [makeEntry("empty.simpletab.db", { size: 0 })],
    }));
    expect(
      await findSingleTournamentDb(makeWorkspace({}), { resolve: emptyOnly }),
    ).toBeUndefined();

    const oneValidOneEmpty = vi.fn(async () => ({
      isDirectory: true,
      children: [
        makeEntry("empty.simpletab.db", { size: 0 }),
        makeEntry("real.simpletab.db", { size: 4096 }),
      ],
    }));
    expect(
      await findSingleTournamentDb(makeWorkspace({}), { resolve: oneValidOneEmpty }),
    ).toBe(FileUri.fsPath(FileUri.create(path.join(folderPath, "real.simpletab.db"))));
  });

  it("ignores -wal and -shm siblings when no .simpletab.db file exists", async () => {
    const resolve = vi.fn(async () => ({
      isDirectory: true,
      children: [
        makeEntry("spring-open.simpletab.db-wal", { size: 4096 }),
        makeEntry("spring-open.simpletab.db-shm", { size: 32768 }),
      ],
    }));

    expect(await findSingleTournamentDb(makeWorkspace({}), { resolve })).toBeUndefined();
  });

  it("ignores directories, symlinks, and missing size metadata", () => {
    const folder = makeEntry("dir.simpletab.db", {
      isFile: false,
      isDirectory: true,
    });
    const symlink = makeEntry("link.simpletab.db", { isSymbolicLink: true });
    const noSize = makeEntry("nosize.simpletab.db", { size: undefined });

    expect(isTournamentDbFile(folder)).toBe(false);
    expect(isTournamentDbFile(symlink)).toBe(false);
    expect(isTournamentDbFile(noSize)).toBe(false);
    expect(
      selectSingleTournamentDb({
        isDirectory: true,
        children: [folder, symlink, noSize],
      }),
    ).toBeUndefined();
  });

  it("returns undefined for multi-root, empty, or non-file workspaces without resolving", async () => {
    const resolve = vi.fn();

    expect(
      await findSingleTournamentDb(
        makeWorkspace({ multiRoot: true, roots: [{ resource: folderUri, isDirectory: true }] }),
        { resolve },
      ),
    ).toBeUndefined();

    expect(
      await findSingleTournamentDb(
        makeWorkspace({
          roots: [
            { resource: folderUri, isDirectory: true },
            { resource: FileUri.create(path.join(folderPath, "other")), isDirectory: true },
          ],
        }),
        { resolve },
      ),
    ).toBeUndefined();

    expect(
      await findSingleTournamentDb(makeWorkspace({ roots: [] }), { resolve }),
    ).toBeUndefined();

    expect(
      await findSingleTournamentDb(
        makeWorkspace({
          roots: [{ resource: new URI("untitled:/folder"), isDirectory: true }],
        }),
        { resolve },
      ),
    ).toBeUndefined();

    expect(resolve).not.toHaveBeenCalled();
  });

  it("delegates via WorkspaceTournamentFinder", async () => {
    const finder = new WorkspaceTournamentFinder(
      makeWorkspace({}) as never,
      {
        resolve: vi.fn(async () => ({
          isDirectory: true,
          children: [makeEntry("auto.simpletab.db", { size: 1024 })],
        })),
      } as never,
    );

    expect(await finder.findSingleTournamentDb()).toBe(
      FileUri.fsPath(FileUri.create(path.join(folderPath, "auto.simpletab.db"))),
    );
  });
});
