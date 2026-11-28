import { useEffect, useMemo, useState } from "react";
import { LuChartPie, LuChevronDown, LuFolderInput, LuHardDrive, LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { Badge, Button, Empty, PageHeader, Skeleton, Spinner } from "../components/ui";
import { cx, dec, driveOf, expandPath, formatSize, middleTruncate } from "../lib/format";
import { t } from "../lib/i18n";
import { isNative } from "../lib/native";
import { system } from "../lib/winget";
import { measureSizes, moveBlocker, openDialog, setState, sizeKey, toast, useStore } from "../state/store";

interface Row {
  key: string;
  /** ID aplikasi bila dikelola Winsta (winget/GitHub). */
  appId?: string;
  name: string;
  version: string;
  path: string;
  drive: string;
  bytes?: number;
  /** Ukuran dari registry Windows, belum dihitung dari foldernya. */
  estimated: boolean;
  partial: boolean;
  source: "winget" | "github" | "other";
  blocker?: string;
}

const MB = 1024 * 1024;

type Sort = "size" | "movable" | "name";
const SORT_KEY = "winsta.storageSort";

function readSort(): Sort {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return v === "movable" || v === "name" ? v : "size";
  } catch {
    return "size";
  }
}

/** Versi yang layak ditampilkan (bukan kosong atau "Unknown"). */
function showVersion(v: string) {
  return !!v && !/^unknown$/i.test(v.trim());
}

function openFolder(path: string) {
  if (!path) return;
  if (isNative()) system.openPath(path).catch(() => toast({ tone: "error", title: t("Folder tidak bisa dibuka") }));
  else toast({ tone: "info", title: t("Membuka folder"), body: expandPath(path) });
}

/** Jumlah ukuran tanpa menghitung folder yang sama (atau folder di dalamnya) dua kali. */
function uniqueTotal(rows: Row[]): number {
  const seen: string[] = [];
  let total = 0;
  for (const r of [...rows].filter((r) => r.bytes !== undefined).sort((a, b) => a.key.length - b.key.length)) {
    if (seen.some((k) => r.key === k || r.key.startsWith(k + "\\"))) continue;
    seen.push(r.key);
    total += r.bytes ?? 0;
  }
  return total;
}

export function Storage() {
  const installed = useStore((s) => s.installed);
  const unmanaged = useStore((s) => s.unmanaged);
  const apps = useStore((s) => s.apps);
  const sizes = useStore((s) => s.sizes);
  const scan = useStore((s) => s.sizeScan);
  const appScan = useStore((s) => s.scan.status);
  const drives = useStore((s) => s.drives);
  const filterDrive = useStore((s) => s.storageDrive);
  const query = useStore((s) => s.query.trim().toLowerCase());
  const blockers = useStore((s) => Object.fromEntries(Object.keys(s.installed).map((id) => [id, moveBlocker(s, id)])));
  const [showUnknown, setShowUnknown] = useState(false);
  const [sort, setSortState] = useState<Sort>(readSort);
  const setSort = (v: Sort) => {
    setSortState(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {
      /* abaikan */
    }
  };

  // Hitung folder yang belum pernah diukur: saat halaman dibuka dan setelah daftar aplikasi berubah.
  const pathCount = Object.values(installed).filter((i) => i.path).length + unmanaged.filter((u) => u.path).length;
  useEffect(() => {
    if (appScan !== "loading") void measureSizes(false);
  }, [pathCount, appScan]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const sizeOf = (path: string, estKB?: number) => {
      const got = path ? sizes[sizeKey(path)] : undefined;
      if (got) return { bytes: got.bytes, estimated: false, partial: !!got.partial };
      if (estKB) return { bytes: estKB * 1024, estimated: true, partial: false };
      return { bytes: undefined, estimated: false, partial: false };
    };
    for (const inst of Object.values(installed)) {
      const app = apps[inst.appId];
      if (!app) continue;
      out.push({
        key: inst.path ? sizeKey(inst.path) : `id:${inst.appId}`,
        appId: inst.appId,
        name: app.name,
        version: inst.version,
        path: inst.path,
        drive: inst.path ? driveOf(inst.path) : "?",
        ...sizeOf(inst.path, inst.estKB),
        source: app.source === "github" ? "github" : "winget",
        blocker: blockers[inst.appId],
      });
    }
    for (const u of unmanaged) {
      out.push({
        key: u.path ? sizeKey(u.path) : `u:${u.id}`,
        name: u.name,
        version: u.version,
        path: u.path ?? "",
        drive: u.path ? driveOf(u.path) : "?",
        ...sizeOf(u.path ?? "", u.estKB),
        source: "other",
      });
    }
    return out;
  }, [installed, unmanaged, apps, sizes, blockers]);

  const known = rows.filter((r) => r.drive !== "?");
  const unknown = rows.filter((r) => r.drive === "?");
  const byDrive = (id: string) => known.filter((r) => r.drive === id);

  // Drive yang tercatat di Windows, ditambah drive yang hanya muncul di lokasi aplikasi.
  const driveCards = [
    ...drives.map((d) => ({ id: d.id, label: d.label, free: d.freeGB, total: d.totalGB })),
    ...[...new Set(known.map((r) => r.drive))].filter((id) => !drives.some((d) => d.id === id)).map((id) => ({ id, label: `${id}:`, free: 0, total: 0 })),
  ];

  const visible = known
    .filter((r) => filterDrive === "all" || r.drive === filterDrive)
    .filter((r) => !query || r.name.toLowerCase().includes(query) || r.path.toLowerCase().includes(query))
    .sort((a, b) => {
      const bySize = (b.bytes ?? -1) - (a.bytes ?? -1);
      const byName = a.name.localeCompare(b.name);
      if (sort === "name") return byName;
      if (sort === "movable") {
        const m = (r: Row) => (r.appId && !r.blocker ? 0 : 1);
        return m(a) - m(b) || bySize || byName;
      }
      return bySize || byName;
    });
  // Beberapa aplikasi bisa tercatat di folder yang sama (mis. beberapa aplikasi Adobe di F:\Adobe).
  const sharedCount = new Map<string, number>();
  for (const r of known) sharedCount.set(r.key, (sharedCount.get(r.key) ?? 0) + 1);
  const movableCount = visible.filter((r) => r.appId && !r.blocker).length;
  const max = Math.max(1, ...visible.map((r) => r.bytes ?? 0));
  const shownUnknown = unknown.filter((r) => !query || r.name.toLowerCase().includes(query));

  // Saran saat drive sistem hampir penuh.
  const sys = drives.find((d) => d.id === "C");
  const sysMovable = byDrive("C").filter((r) => r.appId && !r.blocker && (r.bytes ?? 0) > 0);
  const sysMovableBytes = sysMovable.reduce((n, r) => n + (r.bytes ?? 0), 0);
  const sysLow = !!sys && sys.totalGB > 0 && (sys.freeGB < 20 || sys.freeGB / sys.totalGB < 0.15);
  const otherDrive = drives.filter((d) => d.id !== "C").sort((a, b) => b.freeGB - a.freeGB)[0];

  const loading = scan.status === "loading";
  const firstScan = appScan === "loading" && rows.length === 0;
  const anyMeasured = rows.some((r) => r.bytes !== undefined);

  return (
    <div>
      <PageHeader
        title={t("Ruang disk")}
        sub={t("Seberapa besar tiap aplikasi dan di drive mana. Pindahkan aplikasi besar untuk mengosongkan drive yang penuh.")}
        actions={
          <Button
            onClick={() => void measureSizes(true)}
            loading={loading}
            disabled={loading || appScan === "loading"}
            icon={<LuRefreshCw className="size-4" aria-hidden />}
          >
            {loading ? t("Menghitung {done} dari {total}…", { done: scan.done, total: scan.total }) : t("Hitung ulang")}
          </Button>
        }
      />

      {firstScan ? (
        <div className="space-y-3" aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
          <Skeleton className="h-64" />
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={<LuChartPie className="size-5" />} title={t("Belum ada aplikasi terpasang")} body={t("Aplikasi yang terpasang di Windows akan muncul di sini beserta ukurannya.")} />
      ) : (
        <div className="space-y-6">
          {driveCards.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={t("Filter drive")}>
              {driveCards.map((d) => {
                const list = byDrive(d.id);
                const appBytes = uniqueTotal(list);
                const usedGB = d.total > 0 ? d.total - d.free : 0;
                const appGB = appBytes / 1024 / MB;
                const pct = (gb: number) => (d.total > 0 ? Math.min(100, Math.max(0, (gb / d.total) * 100)) : 0);
                const active = filterDrive === d.id;
                const low = d.total > 0 && (d.free < 2 || (d.id === "C" && sysLow));
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setState({ storageDrive: active ? "all" : d.id })}
                    className={cx(
                      "rounded-xl border bg-surface p-4 text-left transition-colors",
                      active ? "border-accent ring-1 ring-accent" : "border-line hover:bg-surface-2/60",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <LuHardDrive className="size-4 text-mute" aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">{d.label}</span>
                      {d.total > 0 && (
                        <span className={cx("text-xs tabular-nums", low ? "font-medium text-error" : "text-mute")}>
                          {t("{gb} GB kosong", { gb: dec(d.free) })}
                        </span>
                      )}
                    </span>
                    {d.total > 0 && (
                      <span className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                        <span className="h-full bg-accent" style={{ width: `${pct(appGB)}%` }} />
                        <span className="h-full bg-ink-2/35" style={{ width: `${pct(Math.max(0, usedGB - appGB))}%` }} />
                      </span>
                    )}
                    <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                      <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-accent" aria-hidden />
                        {list.length ? `${t("Aplikasi {size}", { size: appBytes > 0 ? formatSize(appBytes / MB) : "—" })} · ${t("{n} aplikasi", { n: list.length })}` : t("Tidak ada aplikasi")}
                      </span>
                      {d.total > 0 && (
                        <span className="flex items-center gap-1.5">
                          <span className="size-2 rounded-full bg-ink-2/35" aria-hidden />
                          {t("Lainnya {size}", { size: formatSize(Math.max(0, usedGB - appGB) * 1024) })}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {sysLow && sys && sysMovable.length > 0 && filterDrive !== "C" && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-warning/40 bg-warning-soft p-4">
              <LuTriangleAlert className="size-5 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{t("Drive C: tinggal {gb} GB", { gb: dec(sys.freeGB) })}</p>
                <p className="text-sm text-ink-2">
                  {t("{n} aplikasi di C: bisa dipindah, totalnya {size}.", { n: sysMovable.length, size: formatSize(sysMovableBytes / MB) })}
                  {otherDrive && ` ${t("Drive {d}: masih punya {gb} GB kosong.", { d: otherDrive.id, gb: dec(otherDrive.freeGB) })}`}
                </p>
              </div>
              <Button onClick={() => setState({ storageDrive: "C" })}>{t("Lihat aplikasi di C:")}</Button>
            </div>
          )}

          <section aria-labelledby="storage-list">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="storage-list" className="font-display text-lg font-semibold text-ink">
                {filterDrive === "all" ? t("Semua aplikasi") : t("Aplikasi di {d}:", { d: filterDrive })}
                <span className="ml-2 text-sm font-normal text-mute">
                  {t("{n} aplikasi", { n: visible.length })} · {t("{n} bisa dipindah", { n: movableCount })}
                </span>
              </h2>
              <span className="flex flex-wrap items-center gap-3 text-sm text-mute">
                {filterDrive !== "all" && (
                  <button type="button" onClick={() => setState({ storageDrive: "all" })} className="font-medium text-accent hover:underline">
                    {t("Tampilkan semua drive")}
                  </button>
                )}
                <span className="flex items-center gap-2">
                  <span id="storage-sort">{t("Urutkan")}</span>
                  <span role="radiogroup" aria-labelledby="storage-sort" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
                    {([["size", "Ukuran"], ["movable", "Bisa dipindah"], ["name", "Nama A–Z"]] as const).map(([v, label]) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={sort === v}
                        onClick={() => setSort(v)}
                        className={cx(
                          "h-7 rounded-md px-2.5 text-[13px] font-medium transition-colors",
                          sort === v ? "bg-primary text-on-primary" : "text-ink-2 hover:text-ink",
                        )}
                      >
                        {t(label)}
                      </button>
                    ))}
                  </span>
                </span>
              </span>
            </div>

            {visible.length === 0 ? (
              <p className="rounded-xl border border-line bg-surface px-4 py-8 text-center text-sm text-mute">
                {t(query ? "Tidak ada aplikasi yang cocok dengan pencarian." : "Belum ada aplikasi di drive ini.")}
              </p>
            ) : (
              <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-surface">
                {visible.map((r) => <SizeRow key={r.key + (r.appId ?? r.name)} r={r} max={max} measuring={loading && !anyMeasured} shared={sharedCount.get(r.key) ?? 1} />)}
              </ul>
            )}
            {anyMeasured && (
              <p className="mt-2 text-xs text-mute">
                {t("Ukuran dihitung dari isi folder aplikasi. Data di AppData dan file buatanmu di folder lain tidak termasuk.")}
              </p>
            )}
          </section>

          {shownUnknown.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <button
                type="button"
                onClick={() => setShowUnknown((v) => !v)}
                aria-expanded={showUnknown}
                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-surface-2"
              >
                <span className="flex-1">
                  <span className="font-medium text-ink">{t("Lokasi tidak dicatat ({n})", { n: shownUnknown.length })}</span>
                  <span className="block text-xs text-mute">{t("Installer aplikasi ini tidak mencatat foldernya di Windows, jadi ukurannya tidak bisa dihitung dan aplikasinya tidak bisa dipindah.")}</span>
                </span>
                <LuChevronDown className={cx("size-4 text-mute transition-transform", showUnknown && "rotate-180")} aria-hidden />
              </button>
              {showUnknown && (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {shownUnknown.sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
                    <li key={r.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span className="min-w-0 truncate text-ink">{r.name}</span>
                      <span className="shrink-0 text-xs text-mute tabular-nums">
                        {r.bytes !== undefined ? `≈ ${formatSize(r.bytes / MB)}` : showVersion(r.version) ? `v${r.version}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function SizeRow({ r, max, measuring, shared }: { r: Row; max: number; measuring: boolean; shared: number }) {
  const width = r.bytes !== undefined ? Math.max(1.5, (r.bytes / max) * 100) : 0;
  return (
    <li className="grid grid-cols-1 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2/50 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_132px] md:gap-5">
      <div className="min-w-0">
        <p className="flex items-center gap-2 font-medium text-ink">
          <span className="truncate">{r.name}</span>
          {r.source === "github" && <Badge>GitHub</Badge>}
          {r.source === "other" && <Badge>{t("Di luar winget")}</Badge>}
          {shared > 1 && (
            <span title={t("{n} aplikasi tercatat di folder ini. Ukurannya untuk seluruh folder, dan hanya dihitung sekali di total drive.", { n: shared })}>
              <Badge tone="warning">{t("Folder bersama")}</Badge>
            </span>
          )}
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-mute">
          {showVersion(r.version) && <span className="shrink-0 tabular-nums">v{r.version} ·</span>}
          <button
            type="button"
            onClick={() => openFolder(r.path)}
            title={`${expandPath(r.path)}\n${t("Klik untuk membuka folder")}`}
            className="truncate font-mono text-ink-2 hover:text-accent hover:underline"
          >
            {middleTruncate(r.path, 46)}
          </button>
        </p>
      </div>

      <div className="flex items-center gap-3">
        <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div className={cx("h-full rounded-full", r.estimated ? "bg-accent/50" : "bg-accent")} style={{ width: `${width}%` }} />
        </div>
        <span
          className="w-[76px] shrink-0 text-right text-sm font-medium text-ink tabular-nums"
          title={r.estimated ? t("Perkiraan dari Windows; belum dihitung dari foldernya.") : r.partial ? t("Sebagian isi folder tidak terbaca, jadi ukuran sebenarnya bisa lebih besar.") : undefined}
        >
          {r.bytes !== undefined
            ? `${r.estimated || r.partial ? "≈ " : ""}${formatSize(r.bytes / MB)}`
            : measuring ? <Spinner className="ml-auto size-3.5 text-mute" label={t("Menghitung")} /> : <span className="text-mute">—</span>}
        </span>
      </div>

      <div className="flex justify-start md:justify-end">
        {r.appId ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!!r.blocker}
            title={r.blocker ? t(r.blocker) : t("Pindahkan {name} ke folder atau drive lain", { name: r.name })}
            icon={<LuFolderInput className="size-3.5" aria-hidden />}
            onClick={() => openDialog({ move: r.appId })}
          >
            {t("Pindahkan…")}
          </Button>
        ) : (
          <span className="text-xs text-mute" title={t("Aplikasi ini dipasang di luar winget, jadi Winsta tidak bisa memindahkannya.")}>
            {t("Tidak bisa dipindah")}
          </span>
        )}
      </div>
    </li>
  );
}
