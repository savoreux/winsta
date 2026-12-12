// Klien bertipe untuk perintah di src-tauri/src/lib.rs (dipakai di mode native).
import { invoke } from "./native";
import type { Drive } from "./types";

export interface WingetPackage {
  name: string;
  id: string;
  version: string;
  available: string;
  /** "winget", "msstore", atau kosong bila tidak dikelola winget. */
  source: string;
}

export interface InstallArgs {
  id: string;
  version?: string;
  location?: string;
  scope?: "user" | "machine";
  interactive?: boolean;
  force?: boolean;
}

export interface InstallLocation {
  name: string;
  path: string;
  /** EstimatedSize di registry (KB), 0 bila tidak dicatat. */
  sizeKb?: number;
  publisher?: string;
}

/** Kunci registry yang tertinggal setelah uninstall. */
export interface RegLeftover {
  key: string;
  /** "app" (Software\...), "uninstall" (entri uninstall), "apppath". */
  kind: string;
  values: number;
  subkeys: number;
  subkeyNames: string[];
}

export interface TreeNode {
  path: string;
  isDir: boolean;
  bytes: number;
  files: number;
  children: { name: string; isDir: boolean; bytes: number }[];
  more: number;
}

export interface FolderSize {
  path: string;
  /** null bila folder tidak ada atau terlalu umum untuk dihitung (mis. Program Files). */
  bytes: number | null;
  files: number;
  complete: boolean;
}

export const winget = {
  version: () => invoke<string>("winget_version"),
  search: (query: string) => invoke<WingetPackage[]>("winget_search", { query }),
  listInstalled: () => invoke<WingetPackage[]>("winget_list"),
  listUpgrades: () => invoke<WingetPackage[]>("winget_upgrades"),
  versions: (id: string) => invoke<string[]>("winget_versions", { id }),
  /** Repo GitHub (owner/repo) yang disebut di manifest paket. */
  githubRepos: (id: string) => invoke<string[]>("winget_github_repos", { id }),
  install: (taskId: string, args: InstallArgs) => invoke<void>("winget_install", { taskId, args }),
  upgrade: (taskId: string, id: string) => invoke<void>("winget_upgrade", { taskId, id }),
  /**
   * `version`: hapus satu versi saja bila beberapa terpasang berdampingan.
   * `allVersions`: hapus semuanya (winget menolak uninstall biasa dalam keadaan itu).
   */
  uninstall: (taskId: string, id: string, o: { interactive?: boolean; version?: string; allVersions?: boolean } = {}) =>
    invoke<void>("winget_uninstall", {
      taskId, id, interactive: !!o.interactive, version: o.version ?? null, allVersions: !!o.allVersions,
    }),
  /** Simpan installer versi tertentu ke folder arsip. */
  archive: (taskId: string, id: string, version: string, dir: string) =>
    invoke<void>("winget_archive", { taskId, id, version, dir }),
  setPinned: (id: string, pinned: boolean) => invoke<void>("winget_pin", { id, pinned }),
  /** "module" bila Microsoft.WinGet.Client terpasang, "cli" bila belum. */
  engine: () => invoke<"module" | "cli">("winget_engine"),
  /** Pasang Microsoft.WinGet.Client untuk pengguna ini (tanpa admin). */
  installClient: () => invoke<void>("winget_install_client"),
};

export const system = {
  drives: () => invoke<Drive[]>("system_drives"),
  installLocations: () => invoke<InstallLocation[]>("install_locations"),
  /** Hitung ukuran folder (hanya membaca, tanpa mengikuti link). */
  folderSizes: (paths: string[]) => invoke<FolderSize[]>("folder_sizes", { paths }),
  pathsExist: (paths: string[]) => invoke<boolean[]>("paths_exist", { paths }),
  findRegistry: (name: string, publisher: string, path: string) => invoke<RegLeftover[]>("find_registry_leftovers", { name, publisher, path }),
  deleteRegistry: (keys: string[], name: string, publisher: string, path: string) =>
    invoke<{ failed: { path: string; reason: string }[]; backup: string }>("delete_registry_leftovers", { keys, name, publisher, path }),
  /** "created", "limited", "disabled", "canceled" atau "error: …". Windows meminta izin admin. */
  restorePoint: (description: string) => invoke<string>("create_restore_point", { description }),
  leftoverTree: (paths: string[]) => invoke<TreeNode[]>("leftover_tree", { paths }),
  localAppData: () => invoke<string>("local_app_data"),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
};

/** Output winget baris demi baris: event "winget://log" dengan { taskId, line }. */
export const WINGET_LOG_EVENT = "winget://log";
