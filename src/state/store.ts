// State aplikasi dengan dua mode:
// - "native": berjalan di Tauri dan menjalankan winget sungguhan.
// - "demo":   di browser biasa, memakai data contoh dan proses simulasi.
import { useRef, useSyncExternalStore } from "react";
import { BUNDLES, type Bundle, type CustomBundle } from "../data/bundles";
import { CATALOG } from "../data/catalog";
import { DEFAULT_SETTINGS, DEMO_DRIVES, UNMANAGED, fakeSha, seedInstalled, seedLog } from "../data/seed";
import { compareVersions, expandPath, folderName, glyphOf, hueOf, joinPath, nameKey, setLocalAppData } from "../lib/format";
import { t as tx, tr } from "../lib/i18n";
import { WINSTA_REPO, WINSTA_VERSION } from "../lib/version";
import { isNative, listen } from "../lib/native";
import type {
  App, CheckStatus, Drive, GhInstallResult, GhRecord, GhTaskAsset, Installed, LogEntry, ScopeChoice, Settings, SizeInfo, Task,
  TaskKind, Unmanaged, View,
} from "../lib/types";
import * as gh from "../lib/github";
import { invoke } from "../lib/native";
import { sampleRepo, sampleSearch } from "../data/githubSample";
import { WINGET_LOG_EVENT, system, winget, type InstallLocation, type RegLeftover, type TreeNode, type WingetPackage } from "../lib/winget";

export type Mode = "demo" | "native";

export interface Toast {
  id: string;
  tone: "success" | "error" | "info";
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
}

export interface Dialogs {
  install?: string;
  rollback?: string;
  uninstall?: string;
  detail?: string;
  /** Sisa file setelah uninstall. */
  leftovers?: boolean;
  /** Pindahkan aplikasi ke folder atau drive lain. */
  move?: string;
  /** Paket siap pasang (ID paket di data/bundles, atau paket buatan pengguna). */
  bundle?: string;
  /** Buat ("new") atau ubah paket buatan pengguna. */
  bundleEdit?: string;
  /** Versi baru Winsta, dengan catatan rilisnya. */
  selfUpdate?: boolean;
  /** Ajakan dukungan, sekali setelah 5 aplikasi terpasang. */
  support?: boolean;
}

export interface Leftover {
  path: string;
  /** "install" (folder aplikasi), "data" (AppData/ProgramData), "shortcut". */
  kind: string;
}

/** Pembersihan sisa file setelah uninstall. */
export interface Cleanup {
  appId: string;
  name: string;
  publisher: string;
  path: string;
  items: Leftover[];
  status: "ready" | "deleting" | "done";
  failed: { path: string; reason: string }[];
  /** "move": folder lama setelah aplikasi dipindahkan (bukan sisa uninstall). */
  reason?: "uninstall" | "move";
  /** Kunci registry yang tertinggal (deep uninstall). */
  reg: RegLeftover[];
  /** Isi tiap folder sisa, dimuat setelah dialog terbuka. */
  tree: Record<string, TreeNode>;
  /** Folder cadangan .reg setelah kunci registry dihapus. */
  backup?: string;
}

/** Yang diingat Winsta tentang aplikasi yang ia pasang (winget tidak mencatat lokasi). */
export interface AppRecord {
  path: string;
  scope: Installed["scope"];
  pinned: boolean;
  installedAt: number;
  /** Versi terakhir yang dipasang lewat Winsta; dipakai bila Windows mencatat beberapa versi. */
  version?: string;
  /**
   * `path` dipilih sendiri lewat dialog Install. Catatan dari rollback atau kunci versi hanya
   * menyalin lokasi yang dibaca dari Windows, jadi tidak dihitung sebagai lokasi "Kustom".
   */
  chosen?: boolean;
}

type Status = "idle" | "loading" | "done" | "error";

export interface State {
  mode: Mode;
  view: View;
  category: string;
  query: string;
  apps: Record<string, App>;
  installed: Record<string, Installed>;
  unmanaged: Unmanaged[];
  /** Versi terbaru per aplikasi dari cek update terakhir. */
  latest: Record<string, string>;
  records: Record<string, AppRecord>;
  versions: Record<string, { status: Status; list: string[] }>;
  scan: { status: Status; error?: string; at?: number };
  search: { query: string; status: Status; ids: string[]; error?: string };
  drives: Drive[];
  wingetVersion?: string;
  /** Cara membaca winget: modul resmi (lengkap) atau output CLI. */
  engine: { kind: "unknown" | "module" | "cli"; installing: boolean; error?: string };
  /** Sumber GitHub. */
  gh: {
    search: { query: string; status: Status; ids: string[]; error?: string };
    releases: Record<string, { status: Status; list: gh.GhRelease[]; error?: string }>;
    records: Record<string, GhRecord>;
    rate?: gh.RateInfo;
  };
  tasks: Task[];
  log: LogEntry[];
  settings: Settings;
  check: { status: CheckStatus; lastChecked?: number; error?: string };
  dialogs: Dialogs;
  cleanup: Cleanup | null;
  toasts: Toast[];
  queueOpen: boolean;
  selectedUpdates: string[];
  /** Versi baru Winsta sendiri (dari rilis GitHub savoreux/winsta). */
  self: SelfUpdate;
  /** Aplikasi yang menunggu restart Windows untuk menuntaskan install, update, atau uninstall. */
  restart: string[];
  /** Ukuran folder aplikasi yang sudah dihitung, dengan kunci path (huruf kecil). */
  sizes: Record<string, SizeInfo>;
  sizeScan: { status: Status; done: number; total: number };
  /** Filter drive di halaman Ruang disk ("all" = semua). */
  storageDrive: string;
  /** Paket buatan pengguna. */
  customBundles: CustomBundle[];
  /** Repo GitHub yang disebut manifest tiap paket winget (owner/repo, huruf kecil). */
  ghLinks: Record<string, string[]>;
}

export interface SelfUpdate {
  status: "idle" | "checking" | "current" | "available" | "installing" | "error";
  latest?: string;
  notesUrl?: string;
  /** Catatan rilis (Markdown) versi terbaru. */
  notes?: string;
  publishedAt?: string;
  /** File MSI rilis terbaru; kosong bila rilisnya tidak punya MSI. */
  asset?: { url: string; size: number; digest?: string };
  checkedAt?: number;
  /** Baris status terakhir saat mengunduh dan memasang. */
  progress?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Penyimpanan lokal (dibungkus try/catch: bisa tidak tersedia)
// ---------------------------------------------------------------------------
const MODE: Mode = isNative() ? "native" : "demo";
const KEY = `winsta.v2.${MODE}`;

interface Saved {
  installed?: Record<string, Installed>;
  records?: Record<string, AppRecord>;
  log?: LogEntry[];
  settings?: Partial<Settings>;
  lastChecked?: number;
  scannedOnce?: boolean;
  ghRecords?: Record<string, GhRecord>;
  sizes?: Record<string, SizeInfo>;
  customBundles?: CustomBundle[];
  ghLinks?: Record<string, string[]>;
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let scannedOnce = false;

function persist(s: State) {
  try {
    const data: Saved = {
      log: s.log,
      settings: s.settings,
      lastChecked: s.check.lastChecked,
      scannedOnce,
      ghRecords: s.gh.records,
      sizes: s.sizes,
      customBundles: s.customBundles,
      ghLinks: s.ghLinks,
      ...(s.mode === "demo" ? { installed: s.installed } : { records: s.records }),
    };
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* abaikan */
  }
}

const saved = load();
scannedOnce = !!saved.scannedOnce;

// Di mode native, versi dan ukuran di katalog contoh tidak dipakai: datanya diambil dari winget.
const initialApps: Record<string, App> = Object.fromEntries([
  ...CATALOG.map((a) => [a.id, MODE === "native" ? { ...a, versions: [], sizeMB: 0, downloads: "" } : a]),
  ...Object.values(saved.ghRecords ?? {}).map((r) => [r.appId, appFromRecord(r)]),
]);
// Aplikasi di paket buatan pengguna yang tidak ada di katalog (mis. diambil dari daftar terpasang).
for (const b of saved.customBundles ?? []) {
  for (const a of b.apps) {
    if (!initialApps[a.id]) initialApps[a.id] = stubApp(a.id, a.name);
  }
}

let state: State = {
  mode: MODE,
  view: "discover",
  category: "all",
  query: "",
  apps: initialApps,
  installed: MODE === "demo" ? saved.installed ?? seedInstalled() : {},
  unmanaged: MODE === "demo" ? UNMANAGED : [],
  latest: {},
  records: saved.records ?? {},
  versions: {},
  scan: { status: MODE === "demo" ? "done" : "idle" },
  search: { query: "", status: "idle", ids: [] },
  drives: MODE === "demo" ? DEMO_DRIVES : [],
  engine: { kind: MODE === "demo" ? "module" : "unknown", installing: false },
  gh: { search: { query: "", status: "idle", ids: [] }, releases: {}, records: saved.ghRecords ?? {} },
  tasks: [],
  log: saved.log ?? (MODE === "demo" ? seedLog() : []),
  settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) },
  check: { status: "idle", lastChecked: saved.lastChecked },
  dialogs: {},
  cleanup: null,
  toasts: [],
  queueOpen: false,
  selectedUpdates: [],
  self: { status: "idle" },
  restart: [],
  sizes: saved.sizes ?? {},
  sizeScan: { status: "idle", done: 0, total: 0 },
  storageDrive: "all",
  customBundles: saved.customBundles ?? [],
  ghLinks: saved.ghLinks ?? {},
};

gh.setToken(state.settings.githubToken);
gh.onRateChange((rate) => setState((s) => ({ gh: { ...s.gh, rate } })));

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  persist(state);
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  }
  return false;
}

/**
 * Ambil sebagian state. Hasil di-cache per versi state, sehingga selektor yang
 * membuat array baru (mis. daftar update) tidak memicu render tanpa henti.
 */
export function useStore<T>(selector: (s: State) => T): T {
  const cache = useRef<{ s: State; v: T } | null>(null);
  const get = () => {
    const c = cache.current;
    if (c && c.s === state) return c.v;
    const v = selector(state);
    if (c && shallowEqual(c.v, v)) {
      cache.current = { s: state, v: c.v };
      return c.v;
    }
    cache.current = { s: state, v };
    return v;
  };
  return useSyncExternalStore(subscribe, get, get);
}

// ---------------------------------------------------------------------------
// Aplikasi dari winget yang tidak ada di katalog
// ---------------------------------------------------------------------------
function appFromPackage(p: WingetPackage): App {
  const name = p.name.replace(/…$/, "").trim() || p.id;
  return {
    id: p.id,
    name,
    packageId: p.id,
    publisher: p.id.includes(".") ? p.id.split(".")[0] : "",
    category: "",
    tagline: "",
    description: "",
    license: "",
    homepage: "",
    versions: [],
    sizeMB: 0,
    installer: "unknown",
    needsAdmin: false,
    hue: hueOf(p.id),
    glyph: glyphOf(name),
    downloads: "",
    source: p.source,
  };
}

function withPackages(apps: Record<string, App>, pkgs: WingetPackage[]): Record<string, App> {
  let out = apps;
  for (const p of pkgs) {
    if (!out[p.id]) {
      if (out === apps) out = { ...apps };
      out[p.id] = appFromPackage(p);
    }
  }
  return out;
}

/**
 * Aplikasi yang dipasang dari GitHub juga tercatat di Windows, dan winget kadang mengenalinya
 * sebagai paketnya sendiri (Openscreen → OpenScreen.OpenScreen). Tampilkan sekali saja, sebagai
 * aplikasi GitHub: cocokkan nama tanpa versi/arsitektur/huruf besar, atau folder install-nya.
 */
export function isGithubDuplicate(name: string, location: string | undefined, recs: Pick<GhRecord, "displayName" | "name" | "path">[]): boolean {
  const key = nameKey(name);
  return recs.some((r) =>
    (!!key && [r.displayName, r.name].some((n) => !!n && nameKey(n) === key))
    || (!!location && !!r.path && samePath(location, r.path)),
  );
}

function samePath(a: string, b: string): boolean {
  const n = (p: string) => expandPath(p).replace(/[\\/]+$/, "").toLowerCase();
  return n(a) === n(b);
}

function norm(s: string) {
  return s.replace(/…$/, "").trim().toLowerCase();
}

/**
 * Cocokkan nama di `winget list` dengan nama di registry Uninstall Windows.
 * Urutan: nama persis, lalu nama tanpa versi/arsitektur ("VLC media player 3.0.21 (x64)" = "VLC media player"),
 * lalu awalan yang cukup panjang.
 */
export function matchLocation(name: string, locs: InstallLocation[]): string | undefined {
  return matchEntry(name, locs)?.path;
}

export function matchEntry(name: string, locs: InstallLocation[]): InstallLocation | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const exact = locs.find((l) => norm(l.name) === n);
  if (exact) return exact;
  const k = nameKey(name);
  if (k.length < 3) return undefined;
  const keyed = locs.find((l) => nameKey(l.name) === k);
  if (keyed) return keyed;
  if (k.length < 5) return undefined;
  return locs.find((l) => {
    const m = nameKey(l.name);
    return m.length >= 5 && (m.startsWith(k) || k.startsWith(m));
  });
}

// ---------------------------------------------------------------------------
// Selektor
// ---------------------------------------------------------------------------
export function getApp(id: string): App | undefined {
  return state.apps[id];
}

export interface UpdateInfo {
  app: App;
  inst: Installed;
  latest: string;
}

/** Update hanya diketahui setelah pengecekan selesai. */
export function availableUpdates(s: State): UpdateInfo[] {
  // Selama cek ulang (atau setelah gagal) pakai hasil cek terakhir, supaya update yang sudah
  // diketahui tidak hilang sesaat dan aplikasi tidak tampil "Versi terbaru" sebelum waktunya.
  if (s.check.status === "idle") return [];
  const out: UpdateInfo[] = [];
  for (const inst of Object.values(s.installed)) {
    const app = s.apps[inst.appId];
    if (!app) continue;
    const latest = s.mode === "demo" && !isGhId(inst.appId) ? app.versions[0] : s.latest[inst.appId];
    if (latest && compareVersions(latest, inst.version) > 0) out.push({ app, inst, latest });
  }
  return out.sort((a, b) => a.app.name.localeCompare(b.app.name));
}

export function updatesToRun(s: State): UpdateInfo[] {
  return availableUpdates(s).filter((u) => !u.inst.pinned);
}

export function pinnedUpdates(s: State): UpdateInfo[] {
  return availableUpdates(s).filter((u) => u.inst.pinned);
}

export function activeTaskFor(s: State, appId: string): Task | undefined {
  return s.tasks.find((t) => t.appId === appId && (t.status === "queued" || t.status === "running"));
}

/** Daftar versi di repositori winget (terbaru dulu). Di mode native diambil saat dibutuhkan. */
export function versionsOf(s: State, appId: string): { status: Status; list: string[] } {
  if (isGhId(appId)) {
    const r = s.gh.releases[appId];
    return r ? { status: r.status, list: r.list.filter((x) => x.assets.length).map((x) => x.version) } : { status: "idle", list: [] };
  }
  if (s.mode === "demo") return { status: "done", list: s.apps[appId]?.versions ?? [] };
  return s.versions[appId] ?? { status: "idle", list: [] };
}

export async function ensureVersions(appId: string) {
  if (isGhId(appId)) {
    await loadReleases(appId);
    return;
  }
  if (state.mode === "demo") return;
  const cur = state.versions[appId];
  if (cur && (cur.status === "loading" || cur.status === "done")) return;
  setState((s) => ({ versions: { ...s.versions, [appId]: { status: "loading", list: [] } } }));
  try {
    const list = (await winget.versions(appId)).sort((a, b) => compareVersions(b, a));
    setState((s) => ({ versions: { ...s.versions, [appId]: { status: "done", list } } }));
  } catch {
    setState((s) => ({ versions: { ...s.versions, [appId]: { status: "error", list: [] } } }));
  }
}

export interface RollbackOption {
  version: string;
  source: "archive" | "repo";
  archivedAt?: number;
  sha256?: string;
}

/** Hingga `limit` versi lebih lama dari versi aktif: dari arsip lokal dulu, lalu dari repositori winget. */
export function rollbackOptions(s: State, appId: string): RollbackOption[] {
  const inst = s.installed[appId];
  if (!inst) return [];
  const limit = s.settings.keepVersions;
  const seen = new Set<string>();
  const opts: RollbackOption[] = [];
  for (const a of inst.archive) {
    if (compareVersions(a.version, inst.version) >= 0 || seen.has(a.version)) continue;
    seen.add(a.version);
    opts.push({ version: a.version, source: "archive", archivedAt: a.archivedAt, sha256: a.sha256 });
  }
  for (const v of versionsOf(s, appId).list) {
    if (compareVersions(v, inst.version) >= 0 || seen.has(v)) continue;
    seen.add(v);
    opts.push({ version: v, source: "repo" });
  }
  return opts.sort((a, b) => compareVersions(b.version, a.version)).slice(0, limit);
}

/** Apakah tombol Rollback layak ditampilkan aktif untuk aplikasi ini. */
export function canRollback(s: State, appId: string): boolean {
  if (!s.installed[appId]) return false;
  if (isGhId(appId)) return true;
  if (s.mode === "demo") return rollbackOptions(s, appId).length > 0;
  return s.apps[appId]?.source === "winget";
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------
export function isGhId(id: string) {
  return id.startsWith("gh:");
}

function appFromRepo(r: gh.GhRepo): App {
  const name = gh.prettyName(r.name);
  return {
    id: gh.ghAppId(r.owner, r.name),
    name,
    packageId: r.fullName,
    publisher: r.owner,
    category: "",
    tagline: r.description,
    description: r.description,
    license: "",
    homepage: r.homepage || r.htmlUrl,
    versions: [],
    sizeMB: 0,
    installer: "unknown",
    needsAdmin: false,
    hue: hueOf(r.fullName),
    glyph: glyphOf(name),
    downloads: "",
    source: "github",
    stars: r.stars,
    repoUrl: r.htmlUrl,
  };
}

/** Aplikasi minimal dari ID dan nama saja (paket buatan pengguna yang disimpan). */
function stubApp(id: string, name: string): App {
  const ref = gh.parseGhAppId(id);
  if (!ref) return appFromPackage({ id, name, version: "", available: "", source: "winget" });
  return {
    ...appFromPackage({ id, name, version: "", available: "", source: "github" }),
    packageId: `${ref.owner}/${ref.repo}`, publisher: ref.owner, repoUrl: `https://github.com/${ref.owner}/${ref.repo}`,
  };
}

function appFromRecord(r: GhRecord): App {
  const app = appFromRepo({
    owner: r.owner, name: r.repo, fullName: `${r.owner}/${r.repo}`, description: r.description, stars: r.stars,
    htmlUrl: `https://github.com/${r.owner}/${r.repo}`, homepage: r.homepage, archived: false,
  });
  return { ...app, name: r.name || app.name, glyph: glyphOf(r.name || app.name) };
}

function installedFromRecord(r: GhRecord): Installed {
  const scope = r.kind.startsWith("portable") ? "user" : "unknown";
  return { appId: r.appId, version: r.version, path: r.path, scope, installedAt: r.installedAt, pinned: r.pinned, archive: [] };
}

function withRepos(apps: Record<string, App>, repos: gh.GhRepo[]): Record<string, App> {
  const out = { ...apps };
  for (const r of repos) {
    const id = gh.ghAppId(r.owner, r.name);
    out[id] = { ...appFromRepo(r), ...(out[id]?.source === "github" ? { name: out[id].name } : {}) };
  }
  return out;
}

/** Mode demo di pratinjau tidak bisa menghubungi GitHub: pakai data contoh. */
async function demoFallback<T>(run: () => Promise<T>, sample: () => T | undefined): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (state.mode === "demo" && e instanceof gh.GhError && e.code === "network") {
      const v = sample();
      if (v !== undefined) return v;
    }
    throw e;
  }
}

let ghSeq = 0;
/** Cari di GitHub: alamat repo langsung, atau pencarian nama. */
export async function searchGithub(query: string) {
  const q = query.trim();
  const seq = ++ghSeq;
  const ref = gh.parseRepoRef(q);
  if (!ref && q.length < 3) {
    setState((s) => ({ gh: { ...s.gh, search: { query: q, status: "idle", ids: [] } } }));
    return;
  }
  setState((s) => ({ gh: { ...s.gh, search: { query: q, status: "loading", ids: s.gh.search.ids } } }));
  try {
    const repos: gh.GhRepo[] = [];
    if (ref) {
      const r = await demoFallback(() => gh.getRepo(ref.owner, ref.repo), () => sampleRepo(ref.owner, ref.repo)?.repo);
      repos.push(r);
    } else {
      repos.push(...(await demoFallback(() => gh.searchRepos(q), () => sampleSearch(q))));
    }
    if (seq !== ghSeq) return;
    setState((s) => ({
      apps: withRepos(s.apps, repos),
      gh: { ...s.gh, search: { query: q, status: "done", ids: repos.map((r) => gh.ghAppId(r.owner, r.name)) } },
    }));
    void linkSearchResults();
  } catch (e) {
    if (seq !== ghSeq) return;
    setState((s) => ({ gh: { ...s.gh, search: { query: q, status: "error", ids: [], error: errText(e) } } }));
  }
}

// ---------------------------------------------------------------------------
// Aplikasi yang sama di winget dan GitHub
// ---------------------------------------------------------------------------
/**
 * Aplikasi terpasang yang sebenarnya sama dengan `appId` dari sumber lain: paket winget yang
 * manifestnya menunjuk ke repo GitHub ini, atau sebaliknya. `undefined` bila tidak ada.
 */
export function linkedInstall(s: State, appId: string): string | undefined {
  const ref = gh.parseGhAppId(appId);
  if (ref) {
    const repo = `${ref.owner}/${ref.repo}`.toLowerCase();
    return Object.keys(s.installed).find((w) => !isGhId(w) && s.ghLinks[w]?.includes(repo));
  }
  const repos = s.ghLinks[appId];
  if (!repos?.length) return undefined;
  return Object.values(s.gh.records).find((r) => repos.includes(`${r.owner}/${r.repo}`.toLowerCase()) && s.installed[r.appId])?.appId;
}

const linking = new Set<string>();

/** Baca repo GitHub dari manifest winget (sekali per paket, disimpan). */
async function ensureLink(wingetId: string) {
  if (state.mode !== "native" || state.ghLinks[wingetId] || linking.has(wingetId)) return;
  linking.add(wingetId);
  try {
    const repos = await winget.githubRepos(wingetId);
    setState((s) => ({ ghLinks: { ...s.ghLinks, [wingetId]: repos } }));
  } catch {
    /* coba lagi lain kali */
  } finally {
    linking.delete(wingetId);
  }
}

/** Nama repo cocok dengan nama paket winget (atau bagian akhir ID-nya). */
function sameName(repoName: string, wingetId: string, s: State): boolean {
  const c = compactName(repoName);
  if (c.length < 3) return false;
  const app = s.apps[wingetId];
  return (!!app && compactName(app.name) === c) || compactName(wingetId.split(".").pop() ?? "") === c;
}

/**
 * Setelah pencarian: untuk hasil GitHub yang namanya sama dengan aplikasi winget terpasang (dan
 * sebaliknya), periksa manifest winget-nya agar kedua kartu menunjukkan status yang sama.
 */
async function linkSearchResults() {
  const s = state;
  if (s.mode !== "native") return;
  const todo: string[] = [];
  const installedWinget = Object.keys(s.installed).filter((id) => !isGhId(id) && s.apps[id]?.source === "winget");
  for (const g of s.gh.search.ids) {
    const ref = gh.parseGhAppId(g);
    if (!ref || s.installed[g]) continue;
    for (const w of installedWinget) if (sameName(ref.repo, w, s)) todo.push(w);
  }
  for (const w of s.search.ids) {
    if (s.installed[w]) continue;
    for (const r of Object.values(s.gh.records)) if (sameName(r.repo, w, s)) todo.push(w);
  }
  for (const w of [...new Set(todo)].slice(0, 6)) await ensureLink(w);
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Muat rilis sebuah repo (terbaru dulu). `force` = abaikan yang sudah dimuat (ETag tetap dipakai). */
export async function loadReleases(appId: string, force = false): Promise<gh.GhRelease[]> {
  const ref = gh.parseGhAppId(appId);
  if (!ref) return [];
  const cur = state.gh.releases[appId];
  if (!force && cur?.status === "done") return cur.list;
  if (!force && cur?.status === "loading") return cur.list;
  setState((s) => ({ gh: { ...s.gh, releases: { ...s.gh.releases, [appId]: { status: "loading", list: cur?.list ?? [] } } } }));
  try {
    const list = await demoFallback(() => gh.getReleases(ref.owner, ref.repo), () => sampleRepo(ref.owner, ref.repo)?.releases);
    const better = gh.nameFromAssets(ref.repo, list.flatMap((r) => r.assets.slice(0, 1)));
    setState((s) => ({
      gh: { ...s.gh, releases: { ...s.gh.releases, [appId]: { status: "done", list } } },
      ...(better && s.apps[appId] ? { apps: { ...s.apps, [appId]: { ...s.apps[appId], name: better, glyph: glyphOf(better) } } } : {}),
    }));
    return list;
  } catch (e) {
    setState((s) => ({ gh: { ...s.gh, releases: { ...s.gh.releases, [appId]: { status: "error", list: cur?.list ?? [], error: errText(e) } } } }));
    throw e;
  }
}

/** Rilis terbaru yang punya file untuk Windows. */
export function latestGhRelease(s: State, appId: string): gh.GhRelease | undefined {
  return s.gh.releases[appId]?.list.find((r) => r.assets.length);
}

/** Cek update aplikasi GitHub yang terpasang (satu permintaan per repo, 304 tidak dihitung). */
async function refreshGithubLatest() {
  const latest: Record<string, string> = {};
  const renamed: Record<string, string> = {};
  for (const rec of Object.values(state.gh.records)) {
    try {
      const list = await loadReleases(rec.appId, true);
      const top = list.find((r) => r.assets.length);
      if (top) latest[rec.appId] = top.version;
      // Cara membaca versi dari tag bisa berubah antarversi Winsta (mis. "KytyPS5-2026-11-07-…"
      // dulu terbaca "5"). Samakan catatan lewat tag-nya, supaya tidak muncul update palsu.
      const same = rec.tag ? list.find((r) => r.tag === rec.tag) : undefined;
      if (same && same.version !== rec.version) renamed[rec.appId] = same.version;
    } catch {
      /* lewati repo yang gagal; lainnya tetap dicek */
    }
  }
  setState((s) => {
    const records = { ...s.gh.records };
    const installed = { ...s.installed };
    for (const [id, version] of Object.entries(renamed)) {
      if (!records[id]) continue;
      records[id] = { ...records[id], version };
      installed[id] = installedFromRecord(records[id]);
    }
    return { latest: { ...s.latest, ...latest }, gh: { ...s.gh, records }, installed };
  });
}

/** Pilih file untuk update/rollback: sejenis dan searsitektur dengan yang terpasang. */
export function matchAsset(assets: gh.GhAsset[], rec?: GhRecord): gh.GhAsset | undefined {
  if (!rec) return assets[0];
  const same = assets.filter((a) => a.kind === rec.assetKind);
  const prevArch = gh.classifyAsset(rec.assetName)?.arch;
  return same.find((a) => a.arch === prevArch) ?? same[0] ?? assets[0];
}

export function installGithub(appId: string, release: gh.GhRelease, asset: gh.GhAsset, path: string) {
  enqueue({
    kind: "install", appId, targetVersion: release.version, path, scope: "user",
    gh: { name: asset.name, url: asset.url, size: asset.size, digest: asset.digest, kind: asset.kind, tag: release.tag },
  });
}

export function setGithubToken(token: string) {
  gh.setToken(token);
  updateSettings({ githubToken: token.trim() });
}

// ---------------------------------------------------------------------------
// Navigasi, dialog, toast
// ---------------------------------------------------------------------------
export function go(view: View) {
  setState({ view, queueOpen: false, query: "" });
}

export function openDialog(d: Dialogs) {
  setState({ dialogs: d });
}

export function closeDialogs() {
  setState({ dialogs: {} });
}

let toastSeq = 0;
export function toast(t: Omit<Toast, "id">, ms = 5500) {
  const id = `t${++toastSeq}`;
  setState((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-3) }));
  window.setTimeout(() => dismissToast(id), ms);
}

export function dismissToast(id: string) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function updateSettings(patch: Partial<Settings>) {
  setState((s) => ({ settings: { ...s.settings, ...patch } }));
}

export function resetDemo() {
  setState((s) => ({
    gh: { ...s.gh, records: {} },
    installed: seedInstalled(),
    log: seedLog(),
    tasks: [],
    settings: { ...DEFAULT_SETTINGS },
    check: { status: "idle" },
    selectedUpdates: [],
  }));
  checkUpdates();
}

// ---------------------------------------------------------------------------
// Saat aplikasi dibuka: pindai aplikasi terpasang, lalu cek update (tanpa proses latar belakang)
// ---------------------------------------------------------------------------
let started = false;

export async function startup() {
  if (started) return;
  started = true;
  if (state.mode === "demo") {
    if (state.settings.checkOnLaunch) checkUpdates();
    return;
  }
  listen<{ taskId: string; line: string }>(WINGET_LOG_EVENT, onWingetLine);
  system.localAppData().then(setLocalAppData).catch(() => {});
  system.drives().then((drives) => setState({ drives })).catch(() => {});
  winget.version().then((wingetVersion) => setState({ wingetVersion })).catch(() => {});
  try {
    const kind = await winget.engine();
    setState((s) => ({ engine: { ...s.engine, kind } }));
  } catch {
    setState((s) => ({ engine: { ...s.engine, kind: "cli" } }));
  }
  if (state.settings.checkOnLaunch) void checkSelfUpdate();
  await scanInstalled();
  if (state.settings.checkOnLaunch) await checkUpdates();
}

// ---------------------------------------------------------------------------
// Versi baru Winsta sendiri. Diperiksa saat dibuka (paling sering tiap 6 jam) lewat rilis
// GitHub; tanpa proses latar belakang. Hasil disimpan agar notifikasi muncul sekali per versi.
// ---------------------------------------------------------------------------
const SELF_KEY = "winsta.self";
const SELF_EVERY = 6 * 60 * 60 * 1000;

interface SelfSaved {
  checkedAt?: number;
  latest?: string;
  notesUrl?: string;
  asset?: SelfUpdate["asset"];
  notes?: string;
  publishedAt?: string;
  /** Versi yang dipilih "Lewati versi ini": tidak ditawarkan lagi saat Winsta dibuka. */
  skipped?: string;
  /** "Ingatkan nanti": jangan tampilkan jendela versi baru sebelum waktu ini. */
  remindAt?: number;
}

function readSelf(): SelfSaved {
  try {
    return JSON.parse(localStorage.getItem(SELF_KEY) ?? "{}") as SelfSaved;
  } catch {
    return {};
  }
}

function writeSelf(v: SelfSaved) {
  try {
    localStorage.setItem(SELF_KEY, JSON.stringify(v));
  } catch {
    /* abaikan */
  }
}

function setSelf(patch: Partial<SelfUpdate>) {
  setState((s) => ({ self: { ...s.self, ...patch } }));
}

const REMIND_AFTER = 24 * 60 * 60 * 1000;

function applySelf(r: SelfSaved, manual: boolean) {
  const newer = !!r.latest && compareVersions(r.latest, WINSTA_VERSION) > 0;
  setSelf({
    status: newer ? "available" : "current", latest: r.latest, notesUrl: r.notesUrl, notes: r.notes,
    publishedAt: r.publishedAt, asset: r.asset, checkedAt: r.checkedAt, error: undefined,
  });
  const saved = readSelf();
  const wanted = manual || (saved.skipped !== r.latest && (saved.remindAt ?? 0) <= Date.now());
  if (newer && wanted) {
    showSelfUpdate();
  } else if (!newer && manual) {
    toast({ tone: "success", title: tx("Winsta sudah versi terbaru ({v})", { v: WINSTA_VERSION }) });
  }
}

/** Tampilkan jendela versi baru; bila dialog lain sedang terbuka, tunggu sampai ditutup. */
function showSelfUpdate(tries = 0) {
  if (state.self.status !== "available") return;
  if (Object.keys(state.dialogs).length) {
    if (tries < 40) window.setTimeout(() => showSelfUpdate(tries + 1), 3000);
    return;
  }
  setState({ dialogs: { selfUpdate: true } });
}

/** "Ingatkan nanti": jendela versi baru muncul lagi paling cepat 24 jam lagi. */
export function remindSelfLater() {
  writeSelf({ ...readSelf(), remindAt: Date.now() + REMIND_AFTER });
  closeDialogs();
}

/** "Lewati versi ini": versi ini tidak ditawarkan lagi saat Winsta dibuka (tetap ada di Pengaturan). */
export function skipSelfVersion() {
  const v = state.self.latest;
  writeSelf({ ...readSelf(), skipped: v, remindAt: undefined });
  closeDialogs();
  if (v) toast({ tone: "info", title: tx("Winsta {v} dilewati", { v }), body: tx("Kamu tetap bisa memasangnya dari Pengaturan → Tentang.") });
}

/** Periksa rilis terbaru Winsta di GitHub. `manual`: dari tombol, abaikan jeda 6 jam. */
export async function checkSelfUpdate(manual = false) {
  if (state.mode !== "native" || state.self.status === "checking" || state.self.status === "installing") return;
  const saved = readSelf();
  if (!manual && saved.checkedAt && Date.now() - saved.checkedAt < SELF_EVERY) {
    applySelf(saved, false);
    return;
  }
  setSelf({ status: "checking", error: undefined });
  try {
    const rel = (await gh.getReleases(WINSTA_REPO.owner, WINSTA_REPO.repo))[0];
    const msi = rel?.assets.find((a) => a.kind === "msi" && (a.arch === "x64" || a.arch === "any"));
    const result: SelfSaved = {
      checkedAt: Date.now(),
      latest: rel?.version,
      notesUrl: rel?.htmlUrl,
      notes: rel?.notes,
      publishedAt: rel?.publishedAt,
      asset: msi ? { url: msi.url, size: msi.size, digest: msi.digest } : undefined,
    };
    writeSelf({ ...readSelf(), ...result });
    applySelf(result, manual);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setSelf({ status: "error", error: msg });
    if (manual) toast({ tone: "error", title: tx("Versi Winsta tidak bisa diperiksa"), body: tr(msg) });
  }
}

/** Unduh MSI baru, cocokkan SHA-256, lalu Winsta ditutup dan installer berjalan. */
export async function installSelfUpdate() {
  const s = state.self;
  if (state.mode !== "native" || s.status !== "available" || !s.asset) return;
  if (state.tasks.some((x) => x.status === "running" || x.status === "queued")) {
    toast({ tone: "error", title: tx("Tunggu antrian selesai dulu"), body: tx("Winsta akan ditutup sebentar saat versi baru dipasang.") });
    return;
  }
  const taskId = `self-${Date.now()}`;
  const off = await listen<{ taskId: string; line: string }>(WINGET_LOG_EVENT, (p) => {
    if (p.taskId === taskId) setSelf({ progress: p.line });
  });
  setSelf({ status: "installing", progress: undefined, error: undefined });
  try {
    await invoke("self_update", { taskId, args: { url: s.asset.url, size: s.asset.size, digest: s.asset.digest ?? "" } });
    setSelf({ progress: "Menutup Winsta untuk memasang versi baru" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setSelf({ status: "available", progress: undefined, error: msg });
    toast({ tone: "error", title: tx("Update Winsta gagal"), body: tr(msg) });
  } finally {
    off();
  }
}

/** Baca semua aplikasi yang terpasang di Windows lewat `winget list`. */
export async function scanInstalled() {
  if (state.mode !== "native" || state.scan.status === "loading") return;
  setState((s) => ({ scan: { ...s.scan, status: "loading" } }));
  try {
    const pkgs = await winget.listInstalled();
    const locs = await system.installLocations().catch(() => [] as InstallLocation[]);
    // Aplikasi GitHub yang sudah dihapus di luar Winsta (lewat Settings Windows atau folder dihapus).
    const allRecs = Object.values(state.gh.records);
    const byFolder = allRecs.filter((r) => r.path && !(REGISTERED_KINDS.includes(r.kind) && r.displayName));
    const exists = byFolder.length ? await system.pathsExist(byFolder.map((r) => r.path)).catch(() => [] as boolean[]) : [];
    const existMap = new Map(byFolder.map((r, i) => [r.appId, exists[i]]));
    const regNames = [...pkgs.map((p) => p.name), ...locs.map((l) => l.name)];
    const regPaths = locs.map((l) => l.path);
    // Tanpa data registry, jangan menyimpulkan apa pun.
    const gone = pkgs.length && locs.length
      ? allRecs.filter((r) => githubGone(r, regNames, regPaths, existMap.get(r.appId)))
      : [];
    const s = state;
    const installed: Record<string, Installed> = {};
    const unmanaged: Unmanaged[] = [];
    const managed = pkgs.filter((p) => p.source);
    const records = { ...s.records };
    const ignored: string[] = [];
    // Aplikasi dari GitHub juga tercatat di Windows: tampilkan sekali saja, sebagai aplikasi GitHub.
    const goneIds = new Set(gone.map((r) => r.appId));
    const ghRecs = Object.values(s.gh.records).filter((r) => !goneIds.has(r.appId));
    // Satu ID bisa muncul beberapa kali bila beberapa versi terpasang berdampingan.
    const sideBySide = groupVersions(pkgs.filter((p) => p.source));
    const seen = new Set<string>();
    for (const p0 of pkgs) {
      if (isGithubDuplicate(p0.name, matchLocation(p0.name, locs), ghRecs)) continue;
      let p = p0;
      let versions: string[] | undefined;
      if (p0.source) {
        if (seen.has(p0.id)) continue;
        seen.add(p0.id);
        const all = sideBySide.get(p0.id) ?? [p0];
        if (all.length > 1) {
          p = pickActive(all, s.records[p0.id]?.version);
          versions = all.map((x) => x.version);
        }
      }
      const entry = matchEntry(p.name, locs);
      const found = entry?.path;
      const estKB = entry?.sizeKb || undefined;
      if (p.source) {
        const rec = s.records[p.id];
        // Lokasi yang dicatat Windows adalah yang sebenarnya. Bila berbeda dari pilihan
        // saat install, berarti installer mengabaikan --location.
        if (rec?.path && found && samePath(rec.path, found) === false && Date.now() - rec.installedAt < 30 * 60e3) {
          ignored.push(`${p.name.replace(/…$/, "")}: ${found}`);
          // Pilihan lokasi tidak dipakai installer: jangan tandai sebagai lokasi kustom.
          records[p.id] = { ...rec, path: "" };
        }
        installed[p.id] = {
          appId: p.id,
          version: p.version,
          path: found || rec?.path || "",
          scope: rec?.scope ?? "unknown",
          installedAt: rec?.installedAt ?? 0,
          pinned: rec?.pinned ?? false,
          archive: [],
          versions,
          estKB,
        };
      } else {
        const name = p.name.replace(/…$/, "").trim();
        unmanaged.push({ id: p.id, name, publisher: entry?.publisher ?? "", version: p.version, glyph: glyphOf(name), hue: hueOf(p.id), path: found, estKB });
      }
    }
    unmanaged.sort((a, b) => a.name.localeCompare(b.name));
    for (const rec of ghRecs) installed[rec.appId] = installedFromRecord(rec);
    const first = !scannedOnce;
    scannedOnce = true;
    setState((cur) => ({
      apps: withPackages(cur.apps, managed),
      installed,
      unmanaged,
      records,
      scan: { status: "done", at: Date.now() },
      gh: goneIds.size
        ? { ...cur.gh, records: Object.fromEntries(Object.entries(cur.gh.records).filter(([id]) => !goneIds.has(id))) }
        : cur.gh,
    }));
    if (gone.length) {
      toast({
        tone: "info",
        title: gone.length === 1
          ? tx("{name} sudah tidak terpasang", { name: gone[0].displayName || gone[0].name })
          : tx("{n} aplikasi GitHub sudah tidak terpasang", { n: gone.length }),
        body: gone.length === 1
          ? tx("Aplikasi ini dihapus di luar Winsta, jadi Winsta menghapusnya dari daftar.")
          : tx("{names}. Aplikasinya dihapus di luar Winsta, jadi Winsta menghapusnya dari daftar.", { names: gone.map((r) => r.displayName || r.name).join(", ") }),
      }, 9000);
    }
    if (ignored.length) {
      toast({
        tone: "info",
        title: "Installer memakai lokasinya sendiri",
        body: `Pilihan lokasi diabaikan oleh installer. ${ignored.join("; ")}`,
      }, 12000);
    }
    if (first) {
      toast({
        tone: "info",
        title: `Winsta menemukan ${pkgs.length} aplikasi terpasang`,
        body: `${managed.length} di antaranya bisa di-update dan di-rollback lewat Winsta.`,
        action: { label: "Lihat daftar", run: () => go("installed") },
      }, 9000);
    }
  } catch (e) {
    setState({ scan: { status: "error", error: String(e) } });
  }
}

/** Jenis installer GitHub yang selalu tercatat di daftar aplikasi Windows. */
const REGISTERED_KINDS = ["msi", "inno", "nsis"];

/**
 * Aplikasi GitHub dianggap sudah dihapus bila:
 * - installernya selalu tercatat di Windows (MSI/Inno/NSIS) dan namanya tidak ada lagi di sana; atau
 * - selain itu (portable, installer tak dikenal), foldernya sudah tidak ada.
 * `exists` kosong berarti folder tidak bisa diperiksa: aplikasi tetap dianggap terpasang.
 */
export function githubGone(
  rec: Pick<GhRecord, "kind" | "displayName" | "name" | "path">, regNames: string[], regPaths: string[], exists: boolean | undefined,
): boolean {
  const keys = [rec.displayName, rec.name].filter((n): n is string => !!n).map(nameKey).filter((k) => k.length >= 3);
  const inRegistry = regNames.some((n) => keys.includes(nameKey(n))) || (!!rec.path && regPaths.some((p) => samePath(p, rec.path)));
  if (REGISTERED_KINDS.includes(rec.kind) && rec.displayName) return !inRegistry;
  return exists === false && !inRegistry;
}

/** Pasang modul resmi Microsoft.WinGet.Client, lalu baca ulang daftar aplikasi. */
export async function installWingetClient() {
  if (state.mode !== "native" || state.engine.installing) return;
  setState((s) => ({ engine: { ...s.engine, installing: true, error: undefined } }));
  try {
    await winget.installClient();
    setState({ engine: { kind: "module", installing: false } });
    toast({ tone: "success", title: "Modul Microsoft.WinGet.Client terpasang", body: "Daftar aplikasi dibaca ulang dengan data lengkap." });
    await scanInstalled();
    await checkUpdates();
  } catch (e) {
    setState({ engine: { kind: "cli", installing: false, error: cleanError(e) } });
  }
}

function demoOffline(): boolean {
  try {
    return new URLSearchParams(location.search).has("offline");
  } catch {
    return false;
  }
}

export async function checkUpdates() {
  if (state.check.status === "checking") return;
  setState((s) => ({ check: { ...s.check, status: "checking", error: undefined } }));
  if (state.mode === "demo") {
    window.setTimeout(() => {
      if (demoOffline()) setState((s) => ({ check: { ...s.check, status: "error" } }));
      else setState({ check: { status: "done", lastChecked: Date.now() } });
      void refreshGithubLatest();
    }, 1700);
    return;
  }
  try {
    const ups = await winget.listUpgrades();
    const latest: Record<string, string> = {};
    for (const u of ups) if (u.available) latest[u.id] = u.available;
    setState((s) => ({
      latest: { ...Object.fromEntries(Object.entries(s.latest).filter(([k]) => isGhId(k))), ...latest },
      apps: withPackages(s.apps, ups),
      check: { status: "done", lastChecked: Date.now() },
    }));
  } catch (e) {
    setState((s) => ({ check: { ...s.check, status: "error", error: String(e) } }));
  }
  await refreshGithubLatest();
}

/** Cari langsung di repositori winget (mode native). */
let searchSeq = 0;
export async function searchWinget(query: string) {
  const q = query.trim();
  const seq = ++searchSeq;
  if (state.mode !== "native" || q.length < 2) {
    setState({ search: { query: q, status: "idle", ids: [] } });
    return;
  }
  setState({ search: { query: q, status: "loading", ids: state.search.ids } });
  try {
    const pkgs = await winget.search(q);
    if (seq !== searchSeq) return;
    setState((s) => ({ apps: withPackages(s.apps, pkgs), search: { query: q, status: "done", ids: pkgs.map((p) => p.id) } }));
    void linkSearchResults();
  } catch (e) {
    if (seq !== searchSeq) return;
    setState({ search: { query: q, status: "error", ids: [], error: String(e) } });
  }
}

// ---------------------------------------------------------------------------
// Antrian: satu tugas winget berjalan pada satu waktu
// ---------------------------------------------------------------------------
const PHASES: Record<TaskKind, string[]> = {
  install: ["Mengunduh installer", "Memverifikasi SHA-256", "Memasang"],
  update: ["Mengarsipkan versi lama", "Mengunduh", "Memverifikasi SHA-256", "Memasang"],
  rollback: ["Melepas kunci versi", "Menyiapkan installer", "Memasang versi lama", "Menyelesaikan"],
  uninstall: ["Menghapus aplikasi"],
  move: ["Memeriksa versi di winget", "Menghapus dari lokasi lama", "Mengunduh installer", "Memasang di lokasi baru"],
};
const SPEED: Record<TaskKind, number> = { install: 3.2, update: 3, rollback: 3, uninstall: 7, move: 2.6 };

let taskSeq = 0;

function patchTask(id: string, patch: Partial<Task>) {
  setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
}

function enqueue(t: Omit<Task, "id" | "status" | "progress" | "phase" | "createdAt">) {
  const task: Task = {
    ...t,
    id: `k${Date.now().toString(36)}${++taskSeq}`,
    status: "queued",
    progress: 0,
    phase: "Menunggu giliran",
    createdAt: Date.now(),
  };
  setState((s) => ({ tasks: [...s.tasks, task] }));
  ensureRunner();
  return task;
}

/** `version` kosong berarti versi terbaru. */
export function installApp(appId: string, opts: { version: string; path: string; scope: ScopeChoice }) {
  enqueue({ kind: "install", appId, targetVersion: opts.version, path: opts.path, scope: opts.scope });
}

export function updateApps(appIds: string[]) {
  const ups = new Map(availableUpdates(state).map((u) => [u.app.id, u.latest]));
  for (const id of appIds) {
    const inst = state.installed[id];
    if (!inst || activeTaskFor(state, id)) continue;
    enqueue({
      kind: "update", appId: id, targetVersion: ups.get(id) ?? "", fromVersion: inst.version,
      path: inst.path, scope: inst.scope === "unknown" ? "auto" : inst.scope,
    });
  }
  setState({ selectedUpdates: [] });
}

/**
 * Rollback = hapus versi yang terpasang, lalu pasang versi pilihan. Jadi hanya satu versi yang
 * tersisa, dan Winsta membaca versi yang benar (beberapa installer, mis. Audacity 3 dan 4, tidak
 * saling menimpa, sehingga memasang di atasnya meninggalkan dua versi).
 */
export function rollbackApp(appId: string, opt: { version: string; fromArchive: boolean; pin: boolean }) {
  const inst = state.installed[appId];
  if (!inst) return;
  enqueue({
    kind: "rollback", appId, targetVersion: opt.version, fromVersion: inst.version,
    path: inst.path, scope: inst.scope === "unknown" ? "auto" : inst.scope, fromArchive: opt.fromArchive,
    uninstallFirst: true, pin: opt.pin,
  });
}

export function uninstallApp(appId: string, dropArchive: boolean, interactive = false, restorePoint = false) {
  const inst = state.installed[appId];
  if (!inst) return;
  enqueue({
    kind: "uninstall", appId, targetVersion: inst.version, path: inst.path,
    scope: inst.scope === "unknown" ? "auto" : inst.scope, dropArchive, interactive, restorePoint,
  });
}

/** Aplikasi di luar Winsta (dari daftar aplikasi Windows) sebagai entri yang bisa dibuka di dialog. */
export function adoptOutside(id: string): App | undefined {
  const u = state.unmanaged.find((x) => x.id === id);
  if (!u) return state.apps[id];
  if (!state.apps[id]) {
    const app = { ...appFromPackage({ id, name: u.name, version: u.version, available: "", source: "" }), publisher: u.publisher };
    setState((s) => ({ apps: { ...s.apps, [id]: app } }));
  }
  return state.apps[id];
}

/** Uninstall aplikasi di luar Winsta lewat entrinya di daftar aplikasi Windows (winget menjalankan uninstaller-nya). */
export function uninstallOutside(id: string, opts: { interactive: boolean; restorePoint: boolean }) {
  const u = state.unmanaged.find((x) => x.id === id);
  if (!u || activeTaskFor(state, id)) return;
  adoptOutside(id);
  enqueue({
    kind: "uninstall", appId: id, targetVersion: u.version, path: u.path ?? "", scope: "auto",
    interactive: opts.interactive, restorePoint: opts.restorePoint,
  });
}

/** Buat restore point sebelum uninstall. Gagal = tugas berhenti sebelum apa pun dihapus. */
async function makeRestorePoint(t: Task) {
  const name = state.apps[t.appId]?.name ?? t.appId;
  patchTask(t.id, { phase: "Membuat restore point (izinkan di jendela Windows)", progress: 4 });
  let status: string;
  if (state.mode === "native") {
    status = await system.restorePoint(`Winsta: sebelum uninstall ${name}`).catch((e) => `error: ${cleanError(e)}`);
  } else {
    await new Promise((r) => setTimeout(r, 900));
    status = "created";
  }
  if (status === "created") {
    patchTask(t.id, { restoreDone: true, progress: 8 });
    return;
  }
  const why: Record<string, string> = {
    limited: "Windows hanya membuat satu restore point tiap 24 jam, dan sudah ada yang dibuat hari ini.",
    disabled: "Perlindungan sistem (System Protection) mati untuk drive C:.",
    canceled: "Izin admin untuk membuat restore point ditolak.",
  };
  throw new Error(tx("Restore point tidak dibuat, jadi {name} belum dihapus. {why}", {
    name, why: why[status] ? tx(why[status]) : status.replace(/^error:\s*/, ""),
  }));
}

// ---------------------------------------------------------------------------
// Pindahkan aplikasi ke folder atau drive lain
// ---------------------------------------------------------------------------
/**
 * Paket yang tidak boleh dipindah: Winsta sendiri (akan menghapus dirinya di tengah jalan),
 * winget, dan runtime yang dipakai aplikasi lain.
 */
const NO_MOVE = [
  /^savoreux\.winsta$/i,
  /^microsoft\.(appinstaller|winget\.|vcredist\.|dotnet\.|windowsappruntime|ui\.xaml|edge$|edgewebview2runtime|vclibs)/i,
];

/** Alasan aplikasi tidak bisa dipindah, atau `undefined` bila bisa. */
export function moveBlocker(s: State, appId: string): string | undefined {
  const inst = s.installed[appId];
  const app = s.apps[appId];
  if (!inst || !app) return "Aplikasi ini tidak terpasang.";
  if (NO_MOVE.some((r) => r.test(appId)) || /^winsta$/i.test(app.name)) return "Winsta, winget, dan runtime sistem tidak dipindah.";
  if (/^microsoft\.visualstudio\./i.test(appId)) return "Visual Studio dipindah lewat Visual Studio Installer, bukan lewat winget.";
  if (app.installer === "msix") return "Paket MSIX selalu dipasang Windows di lokasinya sendiri.";
  if (app.source !== "winget" && app.source !== "github") return "Hanya aplikasi dari winget atau GitHub yang bisa dipindah.";
  if (!inst.path) return "Lokasinya tidak dicatat installer, jadi tidak bisa dipindah dengan aman.";
  if (inst.versions && inst.versions.length > 1) return "Beberapa versi terpasang berdampingan. Rapikan dulu lewat Rollback.";
  if (activeTaskFor(s, appId)) return "Aplikasi ini sedang diproses di antrian.";
  return undefined;
}

/** `version`: versi yang dipasang di lokasi baru (biasanya sama dengan yang terpasang sekarang). */
export function moveApp(appId: string, opt: { path: string; version: string }) {
  const inst = state.installed[appId];
  if (!inst || moveBlocker(state, appId)) return;
  enqueue({
    kind: "move", appId, targetVersion: opt.version, fromVersion: inst.version, path: opt.path, fromPath: inst.path,
    scope: inst.scope === "unknown" ? "auto" : inst.scope, uninstallFirst: true, pin: inst.pinned,
  });
}

/** `child` sama dengan `parent` atau berada di dalamnya. */
export function insidePath(child: string, parent: string): boolean {
  const c = sizeKey(child);
  const p = sizeKey(parent);
  return c === p || c.startsWith(p + "\\");
}

/**
 * Setelah pindah: bila folder lama masih ada (uninstaller sering meninggalkan log atau file
 * buatan pengguna), tawarkan untuk menghapusnya. Data di AppData tidak disentuh.
 */
async function afterMove(t: Task) {
  const from = t.fromPath;
  const inst = state.installed[t.appId];
  const app = state.apps[t.appId];
  if (!from || !inst) return;
  // Installer mengabaikan lokasi baru dan memasang lagi di folder lama: folder itu masih dipakai.
  if (inst.path && samePath(inst.path, from)) return;
  if (insidePath(inst.path || t.path, from)) return;
  const name = app?.name ?? t.appId;
  let items: Leftover[] = [];
  try {
    items = state.mode === "native"
      ? (await invoke<Leftover[]>("find_leftovers", { name, publisher: app?.publisher ?? "", path: from }))
        .filter((l) => l.kind === "install" && samePath(l.path, from))
      : [{ path: expandPath(from), kind: "install" }];
  } catch {
    return;
  }
  if (!items.length) return;
  setState({
    cleanup: { appId: t.appId, name, publisher: app?.publisher ?? "", path: from, items, status: "ready", failed: [], reason: "move", reg: [], tree: {} },
    dialogs: { leftovers: true },
  });
}

// ---------------------------------------------------------------------------
// Paket siap pasang dan paket buatan pengguna
// ---------------------------------------------------------------------------
export function bundleById(s: State, id: string | undefined): Bundle | undefined {
  if (!id) return undefined;
  const built = BUNDLES.find((b) => b.id === id);
  if (built) return built;
  const c = s.customBundles.find((b) => b.id === id);
  return c && { id: c.id, name: c.name, description: "Paket buatanmu", apps: c.apps.map((a) => a.id), custom: true };
}

/** Aplikasi yang bisa dimasukkan ke paket: katalog dan aplikasi winget yang terpasang (tanpa runtime). */
export function bundleCandidates(s: State): App[] {
  const out = new Map<string, App>();
  for (const a of CATALOG) out.set(a.id, s.apps[a.id] ?? a);
  for (const id of Object.keys(s.installed)) {
    const a = s.apps[id];
    if (a && (a.source === "winget" || a.source === "github") && !NO_MOVE.some((r) => r.test(id))) out.set(id, a);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Simpan paket buatan pengguna. Mengembalikan ID-nya. */
export function saveCustomBundle(b: { id?: string; name: string; apps: string[] }): string {
  const id = b.id ?? `c${Date.now().toString(36)}`;
  const apps = b.apps.map((appId) => ({
    id: appId, name: state.apps[appId]?.name ?? appId, source: isGhId(appId) ? "github" as const : "winget" as const,
  }));
  setState((s) => {
    const prev = s.customBundles.find((x) => x.id === id);
    const next: CustomBundle = { id, name: b.name.trim(), apps, createdAt: prev?.createdAt ?? Date.now() };
    return {
      customBundles: prev ? s.customBundles.map((x) => (x.id === id ? next : x)) : [...s.customBundles, next],
    };
  });
  return id;
}

/** Huruf kecil tanpa spasi dan tanda baca: "Film Craft" cocok dengan "FilmCraft". */
export function compactName(s: string): string {
  return s.toLowerCase().replace(/[\s._\-]+/g, "");
}

/**
 * Cari aplikasi untuk paket buatan pengguna di winget dan GitHub, tanpa mengubah hasil
 * pencarian di Jelajahi. Mengembalikan ID aplikasi (sudah ditambahkan ke daftar aplikasi).
 */
export async function searchForBundle(query: string): Promise<{ winget: string[]; github: string[] }> {
  const q = query.trim();
  if (q.length < 2) return { winget: [], github: [] };
  const wingetPart = (async () => {
    if (state.mode !== "native") {
      const c = compactName(q);
      return CATALOG.filter((a) => compactName(a.name).includes(c) || compactName(a.packageId).includes(c)).map((a) => a.id);
    }
    let pkgs = await winget.search(q).catch(() => [] as WingetPackage[]);
    // winget mencocokkan potongan teks: "film craft" tidak menemukan "FilmCraft", jadi coba tanpa spasi.
    if (!pkgs.length && /\s/.test(q)) pkgs = await winget.search(q.replace(/\s+/g, "")).catch(() => [] as WingetPackage[]);
    pkgs = pkgs.filter((p) => p.source === "winget" || !p.source);
    setState((s) => ({ apps: withPackages(s.apps, pkgs.map((p) => ({ ...p, source: "winget" }))) }));
    return pkgs.map((p) => p.id);
  })();
  const githubPart = (async () => {
    if (q.length < 3) return [] as string[];
    const repos = await demoFallback(() => gh.searchRepos(q.replace(/\s+/g, "")), () => sampleSearch(q)).catch(() => [] as gh.GhRepo[]);
    setState((s) => ({ apps: withRepos(s.apps, repos) }));
    return repos.slice(0, 8).map((r) => gh.ghAppId(r.owner, r.name));
  })();
  const [w, g] = await Promise.all([wingetPart, githubPart]);
  return { winget: w, github: g };
}

export function deleteCustomBundle(id: string) {
  setState((s) => ({ customBundles: s.customBundles.filter((b) => b.id !== id) }));
}

// ---------------------------------------------------------------------------
// Ukuran aplikasi (halaman Ruang disk)
// ---------------------------------------------------------------------------
export function sizeKey(path: string): string {
  return expandPath(path).replace(/[\\/]+$/, "").toLowerCase();
}

/** Semua folder aplikasi yang diketahui: dari winget, GitHub, dan aplikasi di luar winget. */
function knownPaths(s: State): string[] {
  const out = new Map<string, string>();
  for (const i of Object.values(s.installed)) if (i.path) out.set(sizeKey(i.path), i.path);
  for (const u of s.unmanaged) if (u.path) out.set(sizeKey(u.path), u.path);
  return [...out.values()];
}

/** Ukuran contoh yang stabil untuk mode demo. */
function demoBytes(path: string): number {
  const inst = Object.values(state.installed).find((i) => sizeKey(i.path) === sizeKey(path));
  const mb = (inst && state.apps[inst.appId]?.sizeMB) || 80;
  const h = parseInt(fakeSha(sizeKey(path)).slice(0, 6), 16) / 0xffffff;
  return Math.round(mb * (2.2 + h * 2.5) * 1024 * 1024);
}

let measuring = false;

/** Hitung ukuran folder aplikasi. Tanpa `force`, folder yang sudah dihitung dilewati. */
export async function measureSizes(force = false) {
  if (measuring) return;
  const all = knownPaths(state);
  const todo = force ? all : all.filter((p) => !state.sizes[sizeKey(p)]);
  if (!todo.length) {
    setState((s) => ({ sizeScan: { ...s.sizeScan, status: "done" } }));
    return;
  }
  measuring = true;
  setState({ sizeScan: { status: "loading", done: 0, total: todo.length } });
  try {
    const CHUNK = 6;
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      const now = Date.now();
      let got: { path: string; bytes: number | null; complete: boolean }[];
      if (state.mode === "native") {
        got = await system.folderSizes(part).catch(() => part.map((path) => ({ path, bytes: null, files: 0, complete: false })));
      } else {
        await new Promise((r) => setTimeout(r, 160));
        got = part.map((path) => ({ path, bytes: demoBytes(path), complete: true }));
      }
      setState((s) => {
        const sizes = { ...s.sizes };
        for (const g of got) {
          const k = sizeKey(g.path);
          if (g.bytes === null) delete sizes[k];
          else sizes[k] = { bytes: g.bytes, partial: !g.complete || undefined, at: now };
        }
        return { sizes, sizeScan: { ...s.sizeScan, done: Math.min(s.sizeScan.total, i + part.length) } };
      });
    }
    setState((s) => ({ sizeScan: { ...s.sizeScan, status: "done" } }));
  } catch {
    setState((s) => ({ sizeScan: { ...s.sizeScan, status: "error" } }));
  } finally {
    measuring = false;
  }
}

// ---------------------------------------------------------------------------
// Pembersihan sisa file setelah uninstall
// ---------------------------------------------------------------------------
interface Removed { appId: string; name: string; publisher: string; path: string; interactive: boolean }

/** Contoh sisa file untuk mode demo. */
function demoLeftovers(r: Removed): Leftover[] {
  const folder = folderName(r.name);
  const items: Leftover[] = [];
  if (r.path) items.push({ path: expandPath(r.path), kind: "install" });
  items.push({ path: expandPath(`%APPDATA%\\${folder}`), kind: "data" });
  items.push({ path: expandPath(`%LOCALAPPDATA%\\${folder}`), kind: "data" });
  items.push({ path: expandPath(`%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\${r.name}.lnk`), kind: "shortcut" });
  return items;
}

/**
 * Setelah uninstall: pastikan aplikasinya benar-benar hilang, lalu tawarkan menghapus folder, data,
 * dan shortcut yang ditinggalkan uninstaller.
 */
async function afterUninstall(r: Removed) {
  if (state.mode === "native") {
    const k = nameKey(r.name);
    const still = !!state.installed[r.appId] || state.unmanaged.some((u) => nameKey(u.name) === k);
    if (still) {
      toast({
        tone: "error",
        title: tx("{name} masih terdeteksi di Windows", { name: r.name }),
        body: tx("Uninstaller-nya tidak menghapus aplikasi secara diam-diam. Jalankan uninstaller dengan jendelanya sendiri, lalu ikuti langkahnya."),
        action: r.interactive
          ? undefined
          : state.installed[r.appId]
          ? { label: tx("Uninstall dengan jendela installer"), run: () => uninstallApp(r.appId, false, true) }
          : state.unmanaged.some((u) => u.id === r.appId)
          ? { label: tx("Uninstall dengan jendela installer"), run: () => uninstallOutside(r.appId, { interactive: true, restorePoint: false }) }
          : undefined,
      }, 15000);
      return;
    }
  }
  let items: Leftover[] = [];
  let reg: RegLeftover[] = [];
  if (state.mode === "native") {
    const [files, keys] = await Promise.all([
      invoke<Leftover[]>("find_leftovers", { name: r.name, publisher: r.publisher, path: r.path }).catch(() => [] as Leftover[]),
      system.findRegistry(r.name, r.publisher, r.path).catch(() => [] as RegLeftover[]),
    ]);
    items = files;
    reg = keys;
  } else {
    items = demoLeftovers(r);
    reg = demoRegistry(r);
  }
  if (!items.length && !reg.length) {
    toast({ tone: "success", title: tx("{name} terhapus bersih", { name: r.name }), body: tx("Tidak ada folder, shortcut, atau kunci registry yang tertinggal.") });
    return;
  }
  setState({ cleanup: { ...r, items, reg, tree: {}, status: "ready", failed: [], reason: "uninstall" }, dialogs: { leftovers: true } });
  void loadCleanupTree();
}

/** Contoh sisa registry untuk mode demo. */
function demoRegistry(r: Removed): RegLeftover[] {
  const name = folderName(r.name);
  const out: RegLeftover[] = [
    { key: `HKEY_CURRENT_USER\\Software\\${name}`, kind: "app", values: 6, subkeys: 3, subkeyNames: ["Settings", "Recent", "Window"] },
  ];
  if (r.publisher) {
    out.push({ key: `HKEY_LOCAL_MACHINE\\SOFTWARE\\${folderName(r.publisher)}\\${name}`, kind: "app", values: 3, subkeys: 1, subkeyNames: ["Capabilities"] });
  }
  out.push({ key: `HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${name.toLowerCase()}.exe`, kind: "apppath", values: 2, subkeys: 0, subkeyNames: [] });
  return out;
}

/** Isi tiap folder sisa (ukuran dan isi langsungnya) untuk pohon di dialog deep uninstall. */
async function loadCleanupTree() {
  const c = state.cleanup;
  if (!c) return;
  const paths = c.items.filter((i) => i.kind !== "shortcut").map((i) => i.path);
  if (!paths.length) return;
  let nodes: TreeNode[];
  if (state.mode === "native") {
    nodes = await system.leftoverTree(paths).catch(() => [] as TreeNode[]);
  } else {
    await new Promise((r) => setTimeout(r, 300));
    nodes = paths.map((path, i) => {
      const children = i === 0
        ? [{ name: "plugins", isDir: true, bytes: 38_000_000 }, { name: `${folderName(c.name)}.exe`, isDir: false, bytes: 21_500_000 }, { name: "locale", isDir: true, bytes: 6_200_000 }, { name: "uninstall.log", isDir: false, bytes: 48_000 }]
        : [{ name: "cache", isDir: true, bytes: 92_000_000 }, { name: "settings.json", isDir: false, bytes: 4_100 }, { name: "logs", isDir: true, bytes: 1_300_000 }];
      return { path, isDir: true, bytes: children.reduce((n, x) => n + x.bytes, 0), files: i === 0 ? 214 : 57, children, more: 0 };
    });
  }
  setState((s) => (s.cleanup && s.cleanup.appId === c.appId
    ? { cleanup: { ...s.cleanup, tree: { ...s.cleanup.tree, ...Object.fromEntries(nodes.map((n) => [n.path, n])) } } }
    : {}));
}

/**
 * Hapus sisa yang dipilih: folder dan file, lalu kunci registry (dicadangkan dulu ke .reg).
 * Daftar dari dialog diperiksa ulang oleh Winsta sebelum apa pun dihapus.
 */
export async function deleteLeftovers(paths: string[], regKeys: string[] = []) {
  const c = state.cleanup;
  if (!c || (!paths.length && !regKeys.length)) return;
  setState({ cleanup: { ...c, status: "deleting" } });
  let failed: Cleanup["failed"] = [];
  let backup = c.backup;
  if (state.mode === "native") {
    if (paths.length) {
      try {
        failed = await invoke<Cleanup["failed"]>("delete_leftovers", { paths, name: c.name, publisher: c.publisher, path: c.path });
      } catch (e) {
        failed = paths.map((p) => ({ path: p, reason: cleanError(e) }));
      }
    }
    if (regKeys.length) {
      try {
        const r = await system.deleteRegistry(regKeys, c.name, c.publisher, c.path);
        failed = [...failed, ...r.failed];
        backup = r.backup;
      } catch (e) {
        failed = [...failed, ...regKeys.map((k) => ({ path: k, reason: cleanError(e) }))];
      }
    }
  } else {
    await new Promise((r) => setTimeout(r, 600));
    if (regKeys.length) backup = expandPath(`%LOCALAPPDATA%\\Winsta\\backup\\${folderName(c.name)}`);
  }
  const gone = (x: string, list: string[]) => list.includes(x) && !failed.some((f) => f.path === x);
  const removedFiles = paths.filter((p) => gone(p, paths)).length;
  const removedKeys = regKeys.filter((k) => gone(k, regKeys)).length;
  setState({
    cleanup: {
      ...c, status: "done", failed, backup,
      items: c.items.filter((i) => !gone(i.path, paths)),
      reg: c.reg.filter((k) => !gone(k.key, regKeys)),
    },
  });
  if (!failed.length) {
    closeDialogs();
    toast({
      tone: "success",
      title: tx("Sisa {name} dibersihkan", { name: c.name }),
      body: regKeys.length
        ? tx("{n} folder dan file, {k} kunci registry dihapus. Cadangan registry: {backup}", { n: removedFiles, k: removedKeys, backup: backup ?? "" })
        : tx("{n} folder dan file dihapus.", { n: removedFiles }),
      action: backup && regKeys.length && state.mode === "native"
        ? { label: tx("Buka cadangan"), run: () => void system.openPath(backup!).catch(() => {}) }
        : undefined,
    }, regKeys.length ? 12000 : undefined);
  }
}

export function retryTask(id: string, patch: Partial<Task> = {}) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  setState((s) => ({ tasks: s.tasks.filter((x) => x.id !== id) }));
  enqueue({
    kind: t.kind, appId: t.appId, targetVersion: t.targetVersion, fromVersion: t.fromVersion,
    path: t.path, fromPath: t.fromPath, scope: t.scope, uninstallFirst: t.uninstallFirst, oldRemoved: t.oldRemoved, pin: t.pin,
    fromArchive: t.fromArchive, dropArchive: t.dropArchive, interactive: t.interactive,
    restorePoint: t.restorePoint, restoreDone: t.restoreDone, ...patch,
  });
}

export function cancelTask(id: string) {
  setState((s) => ({ tasks: s.tasks.filter((t) => !(t.id === id && t.status === "queued")) }));
}

export function clearFinished() {
  setState((s) => ({ tasks: s.tasks.filter((t) => t.status === "queued" || t.status === "running") }));
}

export async function setPinned(appId: string, pinned: boolean) {
  const app = state.apps[appId];
  if (state.mode === "native" && !isGhId(appId)) {
    try {
      await winget.setPinned(appId, pinned);
    } catch (e) {
      toast({ tone: "error", title: `Kunci ${app?.name ?? appId} gagal diubah`, body: String(e) });
      return;
    }
  }
  setState((s) => {
    const inst = s.installed[appId];
    if (!inst) return {};
    const ghRec = s.gh.records[appId];
    return {
      installed: { ...s.installed, [appId]: { ...inst, pinned } },
      ...(ghRec
        ? { gh: { ...s.gh, records: { ...s.gh.records, [appId]: { ...ghRec, pinned } } } }
        : { records: { ...s.records, [appId]: { ...recordOf(s, appId), pinned } } }),
    };
  });
  toast({ tone: "info", title: pinned ? `${app?.name} dikunci` : `Kunci ${app?.name} dibuka`, body: pinned ? "Tidak ikut Update semua." : "Akan ikut Update semua lagi." });
}

function recordOf(s: State, appId: string): AppRecord {
  const inst = s.installed[appId];
  return s.records[appId] ?? { path: "", scope: inst?.scope ?? "unknown", pinned: inst?.pinned ?? false, installedAt: inst?.installedAt ?? 0 };
}

export function defaultInstallPath(app: App, root = state.settings.defaultRoot) {
  return joinPath(root, folderName(app.name));
}

function ensureRunner() {
  if (state.mode === "native") void runNativeQueue();
  else ensureDemoRunner();
}

// --- Mode native: jalankan winget sungguhan -------------------------------
let nativeRunning = false;

async function runNativeQueue() {
  if (nativeRunning) return;
  nativeRunning = true;
  let changed = false;
  const removed: Removed[] = [];
  const moved: Task[] = [];
  try {
    for (;;) {
      const t = state.tasks.find((x) => x.status === "queued");
      if (!t) break;
      patchTask(t.id, { status: "running", progress: 2, phase: "Menyiapkan winget", log: [] });
      try {
        const app = state.apps[t.appId];
        const rec = state.gh.records[t.appId];
        if (t.kind === "uninstall" && t.restorePoint && !currentTask(t).restoreDone) await makeRestorePoint(t);
        await runWinget(t);
        finish(t, true);
        if (currentTask(t).restart) markRestart(app?.name ?? t.appId);
        if (t.kind === "move") moved.push(currentTask(t));
        if (t.kind === "uninstall") {
          removed.push({
            appId: t.appId, name: rec?.displayName || app?.name || t.appId, publisher: app?.publisher ?? "",
            path: t.path || rec?.path || "", interactive: !!t.interactive,
          });
        }
      } catch (e) {
        const msg = cleanError(e);
        finish(t, false, msg);
        if (currentTask(t).restart || needsRestart(msg)) markRestart(state.apps[t.appId]?.name ?? t.appId);
      }
      changed = true;
    }
  } finally {
    nativeRunning = false;
  }
  if (changed) {
    // Samakan daftar dengan keadaan Windows yang sebenarnya.
    await scanInstalled();
    for (const r of removed) await afterUninstall(r);
    for (const m of moved) await afterMove(m);
    if (moved.length) void measureSizes(true);
    if (state.check.status === "done") await checkUpdates();
  }
}

function cleanError(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return s.replace(/^Error:\s*/, "");
}

/** Tugas untuk aplikasi GitHub: unduh file rilis lalu pasang lewat Rust. */
async function runGithub(t: Task) {
  const app = state.apps[t.appId];
  const rec = state.gh.records[t.appId];
  const name = app?.name ?? t.appId;
  if (t.kind === "uninstall") {
    if (!rec) throw new Error("Catatan aplikasi ini tidak ditemukan.");
    patchTask(t.id, { phase: "Menghapus", progress: 40 });
    await invoke("gh_uninstall", { taskId: t.id, args: { kind: rec.kind, path: rec.path, displayName: rec.displayName ?? null, name } });
    return;
  }
  let asset = t.gh;
  if (!asset) {
    patchTask(t.id, { phase: "Membaca rilis GitHub", progress: 3 });
    const list = await loadReleases(t.appId);
    // Tanpa versi (mis. dari paket): pakai rilis terbaru yang punya file untuk Windows.
    if (!t.targetVersion) {
      const latest = list.find((r) => !r.prerelease && matchAsset(r.assets, rec)) ?? list.find((r) => matchAsset(r.assets, rec));
      if (!latest) throw new Error("Repo ini belum punya rilis dengan file untuk Windows.");
      t = { ...t, targetVersion: latest.version };
      patchTask(t.id, { targetVersion: latest.version });
    }
    const rel = list.find((r) => r.version === t.targetVersion);
    const a = rel && matchAsset(rel.assets, rec);
    if (!rel || !a) throw new Error(`Rilis ${t.targetVersion} tidak punya file untuk Windows.`);
    asset = { name: a.name, url: a.url, size: a.size, digest: a.digest, kind: a.kind, tag: rel.tag };
    patchTask(t.id, { gh: asset });
  }
  // Installer biasa: uninstall dulu bila diminta (aplikasi portable diganti utuh oleh Rust).
  if (t.kind === "rollback" && t.uninstallFirst && !currentTask(t).oldRemoved && rec && !rec.kind.startsWith("portable") && rec.displayName) {
    patchTask(t.id, { phase: tx("Menghapus versi {v}", { v: t.fromVersion ?? "" }), progress: 5 });
    await invoke("gh_uninstall", { taskId: t.id, args: { kind: rec.kind, path: rec.path, displayName: rec.displayName, name } });
    patchTask(t.id, { oldRemoved: true });
  }
  // Pindah: hapus dari folder lama (termasuk aplikasi portable), lalu pasang di folder baru.
  if (t.kind === "move" && !currentTask(t).oldRemoved && rec) {
    patchTask(t.id, { phase: tx("Menghapus dari {path}", { path: t.fromPath ?? rec.path }), progress: 8 });
    await invoke("gh_uninstall", { taskId: t.id, args: { kind: rec.kind, path: rec.path, displayName: rec.displayName ?? null, name } });
    patchTask(t.id, { oldRemoved: true });
  }
  const ref = gh.parseGhAppId(t.appId)!;
  if (t.kind === "move") patchTask(t.id, { phase: tx("Memasang di {path}", { path: t.path }), progress: 35 });
  let result: GhInstallResult;
  try {
    result = await invoke<GhInstallResult>("gh_install", {
      taskId: t.id,
      args: {
        url: asset.url, fileName: asset.name, size: asset.size, digest: asset.digest ?? null,
        location: t.path || null, name, repo: `${ref.owner}/${ref.repo}`, version: t.targetVersion,
      },
    });
  } catch (e) {
    if (t.kind === "move" && currentTask(t).oldRemoved) throw new Error(movedButFailed(t, e));
    throw e;
  }
  patchTask(t.id, { ghResult: result });
}

async function runWinget(t: Task) {
  if (isGhId(t.appId)) return runGithub(t);
  const id = t.appId;
  const scope = t.scope === "auto" ? undefined : t.scope;
  const location = t.path || undefined;
  switch (t.kind) {
    case "install":
      await winget.install(t.id, { id, version: t.targetVersion || undefined, location, scope });
      return;
    case "update":
      await winget.upgrade(t.id, id);
      return;
    case "uninstall": {
      const many = (state.installed[id]?.versions?.length ?? 0) > 1;
      await winget.uninstall(t.id, id, { interactive: !!t.interactive, allVersions: many });
      return;
    }
    case "rollback":
      // 1) Hapus versi yang terpasang (semua versi, bila ada yang berdampingan).
      if (t.uninstallFirst && !currentTask(t).oldRemoved) {
        patchTask(t.id, { phase: tx("Menghapus versi {v}", { v: t.fromVersion ?? "" }), progress: 5 });
        const many = (state.installed[id]?.versions?.length ?? 0) > 1;
        try {
          await winget.uninstall(t.id, id, { allVersions: many });
        } catch (e) {
          // Sudah tidak terpasang (mis. dihapus manual): lanjut pasang versi pilihan.
          if (!isNotInstalled(e)) throw e;
        }
        patchTask(t.id, { oldRemoved: true });
      }
      // 2) Pasang versi pilihan di folder yang sama.
      patchTask(t.id, { phase: tx("Memasang versi {v}", { v: t.targetVersion }), progress: 30 });
      await winget.setPinned(id, false).catch(() => {});
      try {
        await winget.install(t.id, { id, version: t.targetVersion, location, scope, force: true });
      } catch (e) {
        if (!currentTask(t).oldRemoved) throw e;
        throw new Error(`Versi ${t.fromVersion} sudah dihapus, tapi versi ${t.targetVersion} gagal dipasang. ${cleanError(e)}`);
      }
      // Jaga-jaga bila uninstaller meninggalkan versi lama.
      await removeReplacedVersion(t);
      if (t.pin) {
        patchTask(t.id, { phase: "Mengunci versi", progress: 98 });
        await winget.setPinned(id, true);
      }
      return;
    case "move": {
      const name = state.apps[id]?.name ?? id;
      if (!currentTask(t).oldRemoved) {
        // Pastikan versi tujuan masih bisa diunduh SEBELUM menghapus apa pun.
        patchTask(t.id, { phase: "Memeriksa versi di winget", progress: 3 });
        let avail: string[];
        try {
          avail = await winget.versions(id);
        } catch {
          throw new Error(tx("Versi di repositori winget tidak bisa diperiksa, jadi {name} tidak diubah. Periksa koneksi internet, lalu coba lagi.", { name }));
        }
        if (!avail.includes(t.targetVersion)) {
          throw new Error(tx("Versi {v} tidak ada di repositori winget, jadi {name} tidak diubah. Buka Pindahkan lagi dan pilih versi terbaru.", { v: t.targetVersion, name }));
        }
        patchTask(t.id, { phase: tx("Menghapus dari {path}", { path: t.fromPath ?? "" }), progress: 8 });
        try {
          await winget.uninstall(t.id, id, {});
        } catch (e) {
          if (!isNotInstalled(e)) throw e;
        }
        patchTask(t.id, { oldRemoved: true });
      }
      patchTask(t.id, { phase: tx("Memasang di {path}", { path: t.path }), progress: 35 });
      await winget.setPinned(id, false).catch(() => {});
      try {
        await winget.install(t.id, { id, version: t.targetVersion, location, scope, force: true });
      } catch (e) {
        throw new Error(movedButFailed(t, e));
      }
      if (t.pin) {
        patchTask(t.id, { phase: "Mengunci versi", progress: 98 });
        await winget.setPinned(id, true).catch(() => {});
      }
      return;
    }
  }
}

function movedButFailed(t: Task, e: unknown): string {
  return tx("{name} sudah dihapus dari {from}, tapi gagal dipasang di {to}. {err}", {
    name: state.apps[t.appId]?.name ?? t.appId, from: t.fromPath ?? "", to: t.path, err: tr(cleanError(e)),
  });
}

/**
 * Rollback memasang versi lama di atas versi aktif. Sebagian installer (mis. Audacity 3 → 4
 * memakai installer berbeda) tidak menimpa versi baru, jadi keduanya terpasang berdampingan:
 * file lama tertinggal dan Winsta membaca versi yang salah. Hapus versi yang digantikan.
 */
async function removeReplacedVersion(t: Task) {
  const from = t.fromVersion;
  if (!from || from === t.targetVersion) return;
  patchTask(t.id, { phase: "Memeriksa versi yang terpasang", progress: 94 });
  const mine = (await winget.listInstalled().catch(() => [] as WingetPackage[])).filter((p) => p.id === t.appId);
  if (!replacedStillInstalled(mine.map((p) => p.version), from)) return;
  patchTask(t.id, { phase: tx("Menghapus versi {v}", { v: from }), progress: 95 });
  try {
    await winget.uninstall(t.id, t.appId, { version: from });
  } catch {
    const name = state.apps[t.appId]?.name ?? t.appId;
    toast({
      tone: "error",
      title: tx("{name} {v} masih terpasang", { name, v: from }),
      body: tx("Versi {to} sudah terpasang, tapi versi {v} tidak bisa dihapus otomatis. Hapus lewat Settings > Apps di Windows.", { to: t.targetVersion, v: from }),
    }, 15000);
  }
}

/** Baris status dari Rust (winget::RESTART_LINE) saat Windows perlu di-restart. */
export const RESTART_LINE = "Windows perlu di-restart untuk menyelesaikan proses ini.";

/** Pesan error yang berarti Windows harus di-restart dulu. */
export function needsRestart(message: string): boolean {
  return /Windows perlu di-restart|Restart Windows dulu/i.test(message);
}

/** Catat aplikasi yang menunggu restart dan beri tahu pengguna (sekali per aplikasi). */
function markRestart(name: string) {
  if (state.restart.includes(name)) return;
  setState((s) => ({ restart: [...s.restart, name] }));
  toast({
    tone: "info",
    title: tx("Restart Windows untuk menuntaskan {name}", { name }),
    body: tx("Simpan pekerjaanmu dulu. Setelah restart, buka Winsta lagi untuk memeriksa hasilnya."),
  }, 15000);
}

export function dismissRestart() {
  setState({ restart: [] });
}

/** Keadaan tugas terbaru (patchTask tidak mengubah objek `t` yang sedang dipegang). */
function currentTask(t: Task): Task {
  return state.tasks.find((x) => x.id === t.id) ?? t;
}

/** winget: tidak ada paket terpasang yang cocok. */
export function isNotInstalled(e: unknown): boolean {
  return /0x8A150014|Paket tidak ditemukan|No installed package/i.test(cleanError(e));
}

/** Versi yang digantikan rollback masih ada di samping versi lain. */
export function replacedStillInstalled(installedVersions: string[], from: string): boolean {
  return installedVersions.includes(from) && installedVersions.some((v) => v !== from);
}

/** Kelompokkan baris `winget list` per ID; versi terbaru dulu. */
export function groupVersions(pkgs: WingetPackage[]): Map<string, WingetPackage[]> {
  const m = new Map<string, WingetPackage[]>();
  for (const p of pkgs) m.set(p.id, [...(m.get(p.id) ?? []), p]);
  for (const list of m.values()) list.sort((a, b) => compareVersions(b.version, a.version));
  return m;
}

/** Dari beberapa versi berdampingan: yang terakhir dipasang lewat Winsta, atau yang terbaru. */
export function pickActive(all: WingetPackage[], recorded?: string): WingetPackage {
  return all.find((p) => p.version === recorded) ?? all[0];
}

const UNIT_MB: Record<string, number> = { kb: 1 / 1024, mb: 1, gb: 1024 };

/** Terjemahkan output winget menjadi fase dan progres untuk antrian. */
export function interpretLine(line: string, t: Pick<Task, "phase" | "progress" | "kind">): { phase: string; progress: number } {
  let phase = t.phase;
  let p = t.progress;
  const dl = line.match(/([\d.,]+)\s*(KB|MB|GB)\s*\/\s*([\d.,]+)\s*(KB|MB|GB)/i);
  const num = (v: string) => Number(v.replace(",", "."));
  if (dl) {
    const done = num(dl[1]) * UNIT_MB[dl[2].toLowerCase()];
    const total = num(dl[3]) * UNIT_MB[dl[4].toLowerCase()];
    if (total > 0) {
      phase = "Mengunduh installer";
      p = Math.max(p, 8 + Math.min(1, done / total) * 60);
    }
  } else {
    const pc = line.match(/(\d{1,3})\s?%/);
    if (pc) {
      const v = Math.min(100, Number(pc[1]));
      p = Math.max(p, phase.startsWith("Memasang") || phase.startsWith("Menghapus") ? 72 + v * 0.25 : 8 + v * 0.6);
    }
  }
  if (/^Found\b/i.test(line)) { phase = "Menemukan paket"; p = Math.max(p, 5); }
  if (/^Downloading\b/i.test(line)) { phase = "Mengunduh installer"; p = Math.max(p, 8); }
  if (/verified installer hash/i.test(line)) { phase = "Hash SHA-256 cocok"; p = Math.max(p, 70); }
  if (/Starting package install/i.test(line)) { phase = "Memasang"; p = Math.max(p, 72); }
  if (/Starting package uninstall/i.test(line)) { phase = "Menghapus"; p = Math.max(p, 40); }
  if (/^Successfully\b/i.test(line)) { phase = "Menyelesaikan"; p = Math.max(p, 97); }
  // Baris dari pemasang GitHub (Rust).
  if (/^Mengunduh .* dari GitHub/.test(line)) { phase = "Mengunduh"; p = Math.max(p, 5); }
  if (/^Memverifikasi SHA-256/.test(line)) { phase = "Memverifikasi SHA-256"; p = Math.max(p, 68); }
  if (/^Hash SHA-256 cocok/.test(line)) { phase = "Hash SHA-256 cocok"; p = Math.max(p, 70); }
  if (/verifikasi dilewati/.test(line)) { phase = "Tanpa hash dari GitHub"; p = Math.max(p, 70); }
  if (/^Memasang/.test(line)) { phase = line.replace(/\s*\(.*\)$/, ""); p = Math.max(p, 72); }
  if (/^Selesai$/.test(line)) { phase = "Menyelesaikan"; p = Math.max(p, 97); }
  return { phase, progress: Math.min(p, 98) };
}

function onWingetLine({ taskId, line }: { taskId: string; line: string }) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t) return;
  if (line === RESTART_LINE) patchTask(taskId, { restart: true });
  const next = interpretLine(line, t);
  patchTask(taskId, { ...next, log: [...(t.log ?? []), line].slice(-300) });
}

// --- Mode demo: simulasi --------------------------------------------------
let runner: number | undefined;

function ensureDemoRunner() {
  if (runner !== undefined) return;
  runner = window.setInterval(tick, 110);
}

/** Demo: installer MSI menolak downgrade bila versi aktif tidak di-uninstall dulu. */
function shouldFail(t: Task): string | undefined {
  const app = state.apps[t.appId];
  if (t.kind === "rollback" && app?.installer === "msi" && !t.uninstallFirst) {
    return "Installer menolak downgrade karena versi yang lebih baru sudah terpasang (kode 0x80070666).";
  }
  return undefined;
}

function tick() {
  const s = state;
  const current = s.tasks.find((t) => t.status === "running") ?? s.tasks.find((t) => t.status === "queued");
  if (!current) {
    window.clearInterval(runner);
    runner = undefined;
    return;
  }
  const phases = PHASES[current.kind];
  const progress = Math.min(100, current.progress + SPEED[current.kind] * (0.7 + Math.random() * 0.6));
  const failure = shouldFail(current);
  if (failure && progress >= 68) {
    finish(current, false, failure);
    return;
  }
  if (progress >= 100) {
    finish(current, true);
    return;
  }
  const phase = phases[Math.min(phases.length - 1, Math.floor((progress / 100) * phases.length))];
  patchTask(current.id, { status: "running", progress, phase });
}

// --- Selesai (kedua mode) -------------------------------------------------
function finish(taskIn: Task, ok: boolean, error?: string) {
  // Pakai versi tugas terbaru: runGithub menyimpan file terpilih dan hasil install di sana.
  const task = state.tasks.find((x) => x.id === taskIn.id) ?? taskIn;
  const app = state.apps[task.appId];
  const name = app?.name ?? task.appId;
  const now = Date.now();
  const target = task.targetVersion || app?.versions[0] || "versi terbaru";

  if (!ok) {
    setState((s) => ({
      tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, status: "error", error, phase: "Gagal", finishedAt: now } : t)),
      log: [{ id: `${task.id}-log`, time: now, appId: task.appId, kind: task.kind, text: `${KIND_VERB[task.kind]} ${name} gagal`, ok: false, from: task.fromVersion, to: task.targetVersion }, ...s.log].slice(0, 200),
    }));
    toast({
      tone: "error",
      title: `${KIND_VERB[task.kind]} ${name} gagal`,
      body: error?.split("\n")[0],
      action: retryAction(task, error),
    }, 9000);
    return;
  }

  const installed = { ...state.installed };
  const records = { ...state.records };
  const latest = { ...state.latest };
  const keep = state.settings.keepVersions;
  const cur = installed[task.appId];
  const demo = state.mode === "demo";
  const archived = (v: string) => (demo ? [{ version: v, archivedAt: now, sha256: fakeSha(task.appId + v) }] : []);
  let text = "";
  let action: Toast["action"];

  switch (task.kind) {
    case "install": {
      const scope = task.scope === "auto" ? "unknown" : task.scope;
      // Versi lama yang dipasang lewat dialog Install tidak dikunci: update-nya tetap tampil
      // di halaman Update. Mengunci versi hanya lewat Rollback (kotak "Kunci versi ini").
      const pinned = false;
      installed[task.appId] = { appId: task.appId, version: target, path: task.path, scope, installedAt: now, pinned, archive: [] };
      records[task.appId] = { path: task.path, scope, pinned, installedAt: now, version: target, chosen: !!task.path };
      const ver = task.targetVersion ? ` ${task.targetVersion}` : "";
      // Di mode native lokasi akhirnya diperiksa saat pindai ulang (installer bisa mengabaikan --location).
      text = task.path && demo ? `${name}${ver} dipasang di ${task.path}` : `${name}${ver} terpasang`;
      break;
    }
    case "update": {
      if (cur) {
        installed[task.appId] = {
          ...cur, version: target, installedAt: now,
          archive: [...archived(cur.version), ...cur.archive].slice(0, keep),
        };
      }
      delete latest[task.appId];
      if (records[task.appId]) records[task.appId] = { ...records[task.appId], version: target };
      text = `${name} diperbarui ${task.fromVersion} → ${target}`;
      action = { label: `Kembalikan ke ${task.fromVersion}`, run: () => openDialog({ rollback: task.appId }) };
      break;
    }
    case "rollback": {
      if (cur) {
        installed[task.appId] = {
          ...cur, version: target, installedAt: now, pinned: !!task.pin,
          archive: [...archived(cur.version), ...cur.archive.filter((a) => a.version !== target)].slice(0, keep),
        };
        records[task.appId] = { ...recordOf(state, task.appId), pinned: !!task.pin, version: target };
      }
      text = `${name} dikembalikan ke ${target} (dari ${task.fromVersion})${task.pin ? " · versi dikunci" : ""}`;
      break;
    }
    case "move": {
      if (cur) installed[task.appId] = { ...cur, version: target, path: task.path, installedAt: now, pinned: !!task.pin };
      // installedAt baru: pindai ulang memeriksa apakah installer benar-benar memakai folder baru.
      records[task.appId] = { ...recordOf(state, task.appId), path: task.path, chosen: true, installedAt: now, version: target, pinned: !!task.pin };
      text = `${name} dipindahkan ke ${task.path}`;
      if (demo) window.setTimeout(() => { void afterMove(task); void measureSizes(true); }, 400);
      break;
    }
    case "uninstall": {
      delete installed[task.appId];
      delete records[task.appId];
      text = `${name} dihapus${task.path ? ` dari ${task.path}` : ""}${task.dropArchive ? " beserta arsipnya" : ""}`;
      if (demo) {
        const r: Removed = { appId: task.appId, name, publisher: app?.publisher ?? "", path: task.path, interactive: false };
        if (state.unmanaged.some((u) => u.id === task.appId)) setState((s) => ({ unmanaged: s.unmanaged.filter((u) => u.id !== task.appId) }));
        window.setTimeout(() => void afterUninstall(r), 400);
      }
      break;
    }
  }

  let ghRecords = state.gh.records;
  if (isGhId(task.appId)) {
    delete records[task.appId];
    ghRecords = { ...ghRecords };
    if (task.kind === "uninstall") {
      delete ghRecords[task.appId];
    } else {
      const ref = gh.parseGhAppId(task.appId)!;
      const prev = ghRecords[task.appId];
      const res = task.ghResult;
      let asset: GhTaskAsset | undefined = task.gh;
      if (!asset) {
        const rel = state.gh.releases[task.appId]?.list.find((r) => r.version === target);
        const a = rel && matchAsset(rel.assets, prev);
        if (rel && a) asset = { name: a.name, url: a.url, size: a.size, digest: a.digest, kind: a.kind, tag: rel.tag };
      }
      const assetKind = asset?.kind ?? prev?.assetKind ?? "setup";
      const rustKind = { zip: "portable", exe: "portable-exe", msi: "msi", setup: "exe" }[assetKind];
      const rec: GhRecord = {
        appId: task.appId,
        owner: ref.owner,
        repo: ref.repo,
        name: app?.name ?? ref.repo,
        description: app?.description ?? prev?.description ?? "",
        homepage: app?.homepage ?? prev?.homepage ?? "",
        stars: app?.stars ?? prev?.stars ?? 0,
        version: target,
        tag: asset?.tag ?? prev?.tag ?? target,
        assetName: asset?.name ?? prev?.assetName ?? "",
        assetKind,
        kind: res?.kind ?? prev?.kind ?? rustKind,
        path: res?.path || task.path || prev?.path || "",
        displayName: res?.displayName ?? prev?.displayName,
        exe: res?.exe ?? prev?.exe,
        installedAt: now,
        // Hanya rollback yang bisa mengunci versi (kotak "Kunci versi ini"); install versi lama tidak.
        pinned: task.kind === "rollback"
          ? !!task.pin
          : task.kind === "install"
            ? false
            : prev?.pinned ?? false,
      };
      ghRecords[task.appId] = rec;
      installed[task.appId] = installedFromRecord(rec);
    }
  }

  setState((s) => ({
    installed,
    records,
    latest,
    gh: { ...s.gh, records: ghRecords },
    tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, status: "done", progress: 100, phase: "Selesai", finishedAt: now } : t)),
    log: [{ id: `${task.id}-log`, time: now, appId: task.appId, kind: task.kind, text, ok: true, from: task.fromVersion, to: target }, ...s.log].slice(0, 200),
  }));
  toast({ tone: "success", title: text, action });
  noteAction();
}

// ---------------------------------------------------------------------------
// Ajakan dukungan: sekali saja, setelah 5 tugas berhasil (install, update, rollback, uninstall,
// atau pindah drive, dalam kombinasi apa pun), saat antrian sepi.
// ---------------------------------------------------------------------------
const SUPPORT_KEY = "winsta.support";
export const SUPPORT_AFTER = 5;

interface SupportSaved {
  /** Jumlah tugas yang berhasil. */
  actions?: number;
  /** Nama lama (versi awal fitur ini hanya menghitung install). */
  installs?: number;
  /** Sudah pernah ditampilkan; tidak muncul lagi. */
  asked?: boolean;
}

function readSupport(): SupportSaved {
  try {
    return JSON.parse(localStorage.getItem(SUPPORT_KEY) ?? "{}") as SupportSaved;
  } catch {
    return {};
  }
}

function writeSupport(v: SupportSaved) {
  try {
    localStorage.setItem(SUPPORT_KEY, JSON.stringify(v));
  } catch {
    /* abaikan */
  }
}

function noteAction() {
  const saved = readSupport();
  const actions = (saved.actions ?? saved.installs ?? 0) + 1;
  writeSupport({ actions, asked: saved.asked });
  if (!saved.asked && actions >= SUPPORT_AFTER) window.setTimeout(() => askSupport(), 2500);
}

/** Tampilkan ajakan bila Winsta sedang tidak sibuk: antrian kosong dan tidak ada dialog lain. */
function askSupport(tries = 0) {
  if (readSupport().asked) return;
  const busy = state.tasks.some((t) => t.status === "running" || t.status === "queued") || Object.keys(state.dialogs).length > 0;
  if (busy) {
    // Coba lagi sebentar; bila tetap sibuk, tunggu aplikasi berikutnya selesai terpasang.
    if (tries < 12) window.setTimeout(() => askSupport(tries + 1), 5000);
    return;
  }
  writeSupport({ ...readSupport(), asked: true });
  setState({ dialogs: { support: true } });
}

/** Tombol coba lagi yang paling mungkin berhasil untuk kegagalan ini. */
export function retryAction(task: Task, error?: string): { label: string; run: () => void } {
  if (task.scope !== "auto" && /cakupan Otomatis|No applicable installer/i.test(error ?? "")) {
    return { label: "Coba lagi dengan cakupan Otomatis", run: () => retryTask(task.id, { scope: "auto" }) };
  }
  if (task.kind === "uninstall" && task.restorePoint && !task.restoreDone && /Restore point/i.test(error ?? "")) {
    return { label: "Uninstall tanpa restore point", run: () => retryTask(task.id, { restorePoint: false }) };
  }
  if (task.kind === "uninstall" && !task.interactive && !isGhId(task.appId)) {
    return { label: "Uninstall dengan jendela installer", run: () => retryTask(task.id, { interactive: true }) };
  }
  if ((task.kind === "rollback" || task.kind === "move") && task.oldRemoved) {
    return { label: "Coba pasang lagi", run: () => retryTask(task.id) };
  }
  if (task.kind === "rollback" && task.uninstallFirst && !isGhId(task.appId) && !needsRestart(error ?? "")) {
    // Uninstaller gagal: versi aktif masih utuh, jadi aman memasang versi lama di atasnya.
    // Bila keduanya lalu terpasang berdampingan, versi baru dihapus setelahnya.
    return { label: "Pasang di atas versi sekarang", run: () => retryTask(task.id, { uninstallFirst: false }) };
  }
  return { label: "Coba lagi", run: () => retryTask(task.id) };
}

export const KIND_VERB: Record<TaskKind, string> = {
  install: "Install",
  update: "Update",
  rollback: "Rollback",
  uninstall: "Uninstall",
  move: "Pindah",
};

export const KIND_LABEL: Record<TaskKind, string> = {
  install: "Install",
  update: "Update",
  rollback: "Rollback",
  uninstall: "Uninstall",
  move: "Pindah",
};
