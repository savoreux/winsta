import {
  Dialog, DialogBackdrop, DialogPanel, DialogTitle, Listbox, ListboxButton, ListboxOption, ListboxOptions,
} from "@headlessui/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LuArchive, LuCheck, LuChevronDown, LuChevronRight, LuDatabase, LuCircleAlert, LuCircleCheck, LuCloudDownload, LuCopy, LuDownload,
  LuFile, LuFolder, LuFolderInput, LuFolderOpen, LuHeart, LuPencil, LuGlobe, LuInfo, LuRotateCcw, LuTrash2, LuTriangleAlert, LuX,
} from "react-icons/lu";
import type { Bundle } from "../data/bundles";
import {
  INSTALLER_LABEL, cx, driveOf, expandPath, folderName, formatCount, formatSize, joinPath, locationSupport, timeAgo,
} from "../lib/format";
import { locale, t, tr } from "../lib/i18n";
import { pickFolder } from "../lib/native";
import { openLink } from "../lib/support";
import { WINSTA_VERSION } from "../lib/version";
import type { App, ScopeChoice } from "../lib/types";
import {
  bundleById, bundleCandidates, canRollback, compactName, getState, searchForBundle, closeDialogs, defaultInstallPath, deleteCustomBundle, deleteLeftovers, ensureVersions, getApp,
  insidePath, installApp, moveApp, moveBlocker, saveCustomBundle,
  SUPPORT_AFTER, installSelfUpdate, remindSelfLater, skipSelfVersion,
  openDialog, rollbackApp, rollbackOptions, setState, sizeKey, toast, uninstallApp, uninstallOutside, useStore, versionsOf,
} from "../state/store";
import { AppAction } from "./AppAction";
import { ExternalLink } from "./ExternalLink";
import { GhInstallBody } from "./GhInstall";
import { ReleaseNotes } from "./ReleaseNotes";
import { DonateButton, FeedbackButton } from "./Support";
import { Badge, Button, Kbd, Segmented, Spinner } from "./ui";

/** Simpan nilai terakhir agar isi dialog tetap terlihat selama animasi tutup. */
function useSticky<T>(value: T | undefined): T | undefined {
  const ref = useRef(value);
  if (value !== undefined) ref.current = value;
  return ref.current;
}

export function Dialogs() {
  const d = useStore((s) => s.dialogs);
  const install = useSticky(d.install);
  const rollback = useSticky(d.rollback);
  const uninstall = useSticky(d.uninstall);
  const detail = useSticky(d.detail);
  const move = useSticky(d.move);
  const bundle = useSticky(d.bundle);
  // Selektor useStore hanya dihitung ulang saat state berubah, jadi jangan bergantung pada `bundle` di dalamnya.
  useStore((s) => s.customBundles);
  const bundleData = bundleById(getState(), bundle);
  const bundleEdit = useSticky(d.bundleEdit);
  const cleanupId = useStore((s) => s.cleanup?.appId);
  const cleanupReason = useStore((s) => s.cleanup?.reason);
  return (
    <>
      <Modal open={!!d.install} wide>
        {install && (getApp(install)?.source === "github"
          ? <GhInstallBody key={install} app={getApp(install)!} />
          : <InstallBody key={install} app={getApp(install)!} />)}
      </Modal>
      <Modal open={!!d.rollback}>{rollback && <RollbackBody key={rollback} app={getApp(rollback)!} />}</Modal>
      <Modal open={!!d.uninstall}>{uninstall && <UninstallBody key={uninstall} app={getApp(uninstall)!} />}</Modal>
      <Modal open={!!d.detail} wide>{detail && <DetailBody key={detail} app={getApp(detail)!} />}</Modal>
      <Modal open={!!d.move} wide>{move && getApp(move) && <MoveBody key={move} app={getApp(move)!} />}</Modal>
      <Modal open={!!d.bundle} wide>{bundleData && <BundleBody key={bundleData.id} bundle={bundleData} />}</Modal>
      <Modal open={!!d.bundleEdit} wide>{bundleEdit && <BundleEditBody key={bundleEdit} id={bundleEdit} />}</Modal>
      <Modal open={!!d.selfUpdate} wide><SelfUpdateBody /></Modal>
      <Modal open={!!d.support}><SupportBody /></Modal>
      <Modal open={!!d.leftovers} wide>{cleanupReason === "uninstall" ? <DeepCleanBody key={cleanupId} /> : <LeftoversBody key={cleanupId} />}</Modal>
    </>
  );
}

function Modal({ open, wide, children }: { open: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <Dialog open={open} onClose={closeDialogs} className="relative z-50">
      <DialogBackdrop transition className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition duration-150 data-closed:opacity-0" />
      <div className="fixed inset-0 flex items-center justify-center overflow-y-auto p-4">
        <DialogPanel
          transition
          className={cx(
            "relative max-h-[calc(100vh-32px)] w-full overflow-y-auto rounded-2xl border border-line bg-surface shadow-pop transition duration-150 ease-out data-closed:translate-y-2 data-closed:scale-[.98] data-closed:opacity-0",
            wide ? "max-w-[600px]" : "max-w-[520px]",
          )}
        >
          <button type="button" onClick={closeDialogs} aria-label={t("Tutup")} className="absolute top-4 right-4 rounded-md p-1 text-mute hover:bg-surface-2 hover:text-ink">
            <LuX className="size-4" />
          </button>
          {children}
        </DialogPanel>
      </div>
    </Dialog>
  );
}

export function Header({ app, title, sub }: { app: App; title: string; sub: ReactNode }) {
  return (
    <div className="px-6 pt-6 pr-12" data-app={app.id}>
      <div className="min-w-0">
        <DialogTitle className="font-display text-xl font-semibold text-ink">{title}</DialogTitle>
        <p className="text-[13px] text-mute">{sub}</p>
      </div>
    </div>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-sm font-medium text-ink">{children}</p>;
}

// ---------------------------------------------------------------------------
// Install
// ---------------------------------------------------------------------------
function InstallBody({ app }: { app: App }) {
  const drives = useStore((s) => s.drives);
  const versions = useStore((s) => versionsOf(s, app.id));
  useEffect(() => void ensureVersions(app.id), [app.id]);
  // "" = versi terbaru (winget memilih sendiri).
  const [version, setVersion] = useState("");
  const support = locationSupport(app.installer);
  const [mode, setMode] = useState<"default" | "custom">("default");
  const [customRoot, setCustomRoot] = useState("D:\\Apps");
  const [subfolder, setSubfolder] = useState(true);
  const [scope, setScope] = useState<ScopeChoice>("auto");

  // Paket MSIX selalu dipasang Windows di lokasinya sendiri: jangan kirim --location.
  const path = support === "no"
    ? ""
    : mode === "default"
      ? defaultInstallPath(app)
      : subfolder ? joinPath(customRoot || "D:\\Apps", folderName(app.name)) : customRoot;
  const drive = drives.find((d) => d.id === driveOf(path || "C:"));
  const needMB = app.sizeMB > 0 ? Math.round(app.sizeMB * 1.7) : 0;
  const enough = !drive || drive.freeGB * 1024 > Math.max(needMB, 50);
  const canInstall = enough && (mode === "default" || support === "no" || customRoot.trim().length > 2);

  const submit = () => {
    if (!canInstall) return;
    installApp(app.id, { version, path, scope });
    closeDialogs();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <Header app={app} title={t("Install {name}", { name: app.name })} sub={[app.publisher || app.packageId, app.sizeMB > 0 && formatSize(app.sizeMB), t("{type} via winget", { type: INSTALLER_LABEL[app.installer] })].filter(Boolean).join(" · ")} />
      <div className="space-y-5 px-6 py-5">
        <div>
          <Label>{t("Versi")}</Label>
          <VersionSelect versions={versions.list} loading={versions.status === "loading"} value={version} onChange={setVersion} />
          {version !== "" && version !== versions.list[0] && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-mute">
              <LuInfo className="size-3.5" aria-hidden /> {t("Versi yang lebih baru tetap muncul di halaman Update.")}
            </p>
          )}
        </div>

        <div>
          <Label>{t("Lokasi instalasi")}</Label>
          <SupportNote installer={app.installer} />
          {support !== "no" && (
            <div className="mt-3 space-y-2" role="radiogroup" aria-label={t("Lokasi instalasi")}>
              <LocationCard
                checked={mode === "default"}
                onSelect={() => setMode("default")}
                title={t("Lokasi default Winsta")}
                desc={t("Tanpa izin admin · mudah dikelola dan di-rollback")}
              >
                <p className="mt-2 truncate font-mono text-xs text-ink-2">{defaultInstallPath(app)}</p>
              </LocationCard>
              <LocationCard
                checked={mode === "custom"}
                onSelect={() => setMode("custom")}
                title={t("Folder pilihan sendiri")}
                desc={t("Misalnya drive D: untuk menghemat SSD sistem")}
              >
                {mode === "custom" && (
                  <div className="mt-3 space-y-2">
                    <div className="flex gap-2">
                      <input
                        value={customRoot}
                        onChange={(e) => setCustomRoot(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={t("Folder tujuan")}
                        spellCheck={false}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                      />
                      <Button
                        icon={<LuFolderOpen className="size-4" aria-hidden />}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const p = await pickFolder(customRoot);
                          if (p) setCustomRoot(p);
                        }}
                      >
                        {t("Pilih…")}
                      </Button>
                    </div>
                    <label className="flex items-center gap-2 text-sm text-ink-2" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={subfolder} onChange={(e) => setSubfolder(e.target.checked)} className="size-4 accent-[var(--w-accent)]" />
                      {t("Buat subfolder “{name}”", { name: folderName(app.name) })}
                    </label>
                    <p className="truncate font-mono text-xs text-ink-2">{t("Dipasang ke:")} {path}</p>
                  </div>
                )}
              </LocationCard>
            </div>
          )}
          <p className={cx("mt-2.5 flex items-center gap-1.5 text-xs", !drive ? "text-mute" : enough ? "text-success" : "text-error")}>
            {enough ? <LuCircleCheck className="size-3.5" aria-hidden /> : <LuCircleAlert className="size-3.5" aria-hidden />}
            {drive
              ? <>{t("{drive}: {gb} GB tersisa", { drive: t(drive.label).replace(/:\s*$/, ""), gb: drive.freeGB.toLocaleString(locale(), { maximumFractionDigits: 1 }) })}{needMB > 0 && t(", butuh ±{size}", { size: formatSize(needMB) })}{!enough && t(" · pilih drive lain")}</>
              : t("Ruang disk akan diperiksa oleh installer.")}
          </p>
        </div>

        <div>
          <Label>{t("Cakupan")}</Label>
          <Segmented<ScopeChoice>
            label={t("Cakupan instalasi")}
            value={scope}
            onChange={setScope}
            options={[
              { value: "auto", label: t("Otomatis"), hint: t("Ikuti installer") },
              { value: "user", label: t("Hanya saya"), hint: t("Tanpa UAC") },
              { value: "machine", label: t("Semua pengguna"), hint: t("Butuh izin admin") },
            ]}
          />
        </div>

      </div>
      <Footer
        left={<span className="hidden items-center gap-1.5 text-xs text-mute sm:flex"><Kbd>Ctrl</Kbd><Kbd>↵</Kbd> {t("install")}</span>}
      >
        <Button variant="ghost" onClick={closeDialogs}>{t("Batal")}</Button>
        <Button variant="primary" disabled={!canInstall} onClick={submit} icon={<LuDownload className="size-4" aria-hidden />}>
          {t("Install {v}", { v: version || (versions.list[0] ?? t("versi terbaru")) })}
        </Button>
      </Footer>
    </>
  );
}

function SupportNote({ installer }: { installer: App["installer"] }) {
  const s = locationSupport(installer);
  const label = INSTALLER_LABEL[installer];
  if (s === "yes") {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-success-soft px-3 py-2 text-[13px] text-ink">
        <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {t("Installer {label}: lokasi kustom didukung.", { label })}
      </p>
    );
  }
  if (s === "maybe") {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">
        <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        {installer === "unknown"
          ? t("Jenis installer belum diketahui. Lokasi kustom dipakai bila installer mendukung; Winsta memeriksa foldernya setelah install.")
          : t("Installer {label}: lokasi kustom biasanya didukung, tapi tidak dijamin. Winsta memeriksa foldernya setelah install.", { label })}
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px] text-ink-2">
      <LuInfo className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
      {t("Paket {label} dipasang oleh Windows di lokasinya sendiri, jadi pilihan lokasi tidak berlaku.", { label })}
    </p>
  );
}

export function LocationCard({ checked, onSelect, title, desc, children }: { checked: boolean; onSelect: () => void; title: string; desc: string; children?: ReactNode }) {
  return (
    <div
      role="radio"
      aria-checked={checked}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && e.target === e.currentTarget && (e.preventDefault(), onSelect())}
      className={cx(
        "cursor-pointer rounded-xl border p-3.5 transition-colors",
        checked ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2",
      )}
    >
      <div className="flex items-start gap-3">
        <span className={cx("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-2", checked ? "border-accent" : "border-line")}>
          {checked && <span className="size-2 rounded-full bg-accent" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">{title}</p>
          <p className="text-xs text-mute">{desc}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

function VersionSelect({ versions, loading, value, onChange }: { versions: string[]; loading: boolean; value: string; onChange: (v: string) => void }) {
  const label = (v: string) => (v === "" ? `${t("Terbaru")}${versions[0] ? ` (${versions[0]})` : ""}` : v);
  return (
    <Listbox value={value} onChange={onChange}>
      <ListboxButton className="flex h-10 w-full items-center justify-between rounded-lg border border-line bg-bg px-3 text-left text-sm text-ink data-open:border-accent">
        <span className="tabular-nums">{label(value)}</span>
        {loading
          ? <span className="flex items-center gap-1.5 text-xs text-mute"><Spinner className="size-3.5" /> {t("memuat versi")}</span>
          : <LuChevronDown className="size-4 text-mute" aria-hidden />}
      </ListboxButton>
      <ListboxOptions
        anchor={{ to: "bottom start", gap: 4 }}
        transition
        className="z-[60] max-h-72 w-(--button-width) overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-pop transition duration-100 focus:outline-none data-closed:opacity-0"
      >
        {["", ...versions].map((v) => (
          <ListboxOption key={v || "latest"} value={v} className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm text-ink tabular-nums data-focus:bg-surface-2">
            <span>{label(v)}</span>
            {v === value && <LuCheck className="size-4 text-accent" aria-hidden />}
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}

export function Footer({ left, children }: { left?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-line-soft bg-surface px-6 py-4">
      <div className="min-w-0">{left}</div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rollback
// ---------------------------------------------------------------------------
function RollbackBody({ app }: { app: App }) {
  const inst = useStore((s) => s.installed[app.id]);
  const options = useStore((s) => rollbackOptions(s, app.id));
  const keep = useStore((s) => s.settings.keepVersions);
  const pinDefault = useStore((s) => s.settings.pinAfterRollback);
  const demo = useStore((s) => s.mode === "demo");
  const fromGh = app.source === "github";
  const loading = useStore((s) => versionsOf(s, app.id).status === "loading");
  const failed = useStore((s) => versionsOf(s, app.id).status === "error");
  useEffect(() => void ensureVersions(app.id), [app.id]);
  const [picked, setTarget] = useState<string | undefined>();
  const target = picked ?? options[0]?.version;
  const [pin, setPin] = useState(pinDefault);
  if (!inst) return null;
  const chosen = options.find((o) => o.version === target);

  return (
    <>
      <Header
        app={app}
        title={t("Rollback {name}", { name: app.name })}
        sub={fromGh
          ? t("Versi aktif {v} · versi lama diambil dari rilis GitHub", { v: inst.version })
          : demo ? t("Versi aktif {v} · {n}/{k} versi tersimpan di arsip lokal", { v: inst.version, n: inst.archive.length, k: keep }) : t("Versi aktif {v} · versi lama diambil dari repositori winget", { v: inst.version })}
      />
      <div className="px-6 py-5">
        {loading && options.length === 0 ? (
          <p className="flex items-center gap-2 rounded-xl bg-surface-2 p-4 text-sm text-ink-2">
            <Spinner className="size-4 text-accent" /> {t(fromGh ? "Mengambil daftar rilis dari GitHub…" : "Mengambil daftar versi dari winget…")}
          </p>
        ) : options.length === 0 ? (
          <p className="rounded-xl bg-surface-2 p-4 text-sm text-ink-2">
            {t(failed
              ? "Daftar versi tidak bisa diambil. Periksa koneksi internet, lalu buka dialog ini lagi."
              : demo
                ? "Belum ada versi lama. Arsip dibuat otomatis setiap kali aplikasi ini di-update lewat Winsta."
                : fromGh ? "Tidak ada rilis GitHub yang lebih lama dengan file untuk Windows." : "Repositori winget tidak punya versi yang lebih lama dari versi yang terpasang.")}
          </p>
        ) : (
          <ol className="relative space-y-1.5" role="radiogroup" aria-label={t("Versi tujuan")}>
            <span className="absolute top-5 bottom-5 left-[19px] w-px bg-line" aria-hidden />
            <li className="relative flex items-start gap-3 rounded-xl px-3 py-2.5">
              <span className="relative z-10 mt-1 size-3.5 rounded-full border-2 border-surface bg-success ring-2 ring-success/30" aria-hidden />
              <div>
                <p className="flex items-center gap-2 font-semibold text-ink tabular-nums">{inst.version} <Badge tone="success">{t("Aktif")}</Badge></p>
                <p className="text-xs text-mute">{inst.installedAt ? t("Dipasang {when}", { when: timeAgo(inst.installedAt) }) : t("Versi yang terpasang sekarang")}</p>
              </div>
            </li>
            {options.map((o, i) => {
              const on = o.version === target;
              return (
                <li key={o.version}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setTarget(o.version)}
                    className={cx(
                      "relative flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                      on ? "border-accent bg-accent-soft" : "border-transparent hover:bg-surface-2",
                    )}
                  >
                    <span className={cx("relative z-10 mt-1 flex size-3.5 items-center justify-center rounded-full border-2 bg-surface", on ? "border-accent" : "border-line")} aria-hidden>
                      {on && <span className="size-1.5 rounded-full bg-accent" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-semibold text-ink tabular-nums">
                        {o.version} <span className="text-xs font-normal text-mute">{i === 0 ? t("−1 versi") : t("−{n} versi", { n: i + 1 })}</span>
                      </p>
                      {o.source === "archive" ? (
                        <p className="flex items-center gap-1.5 truncate font-mono text-xs text-mute">
                          <LuArchive className="size-3 shrink-0" aria-hidden /> {t("arsip lokal")} · {timeAgo(o.archivedAt!)} · sha256 {o.sha256!.slice(0, 12)}…
                        </p>
                      ) : (
                        <p className="flex items-center gap-1.5 text-xs text-mute">
                          <LuCloudDownload className="size-3 shrink-0" aria-hidden /> {t(fromGh ? "dari rilis GitHub" : "dari repositori winget")} · {t("perlu diunduh")}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {options.length > 0 && (
          <div className="mt-5 space-y-3 border-t border-line-soft pt-4">
            <p className="flex items-start gap-2.5 text-sm text-ink-2">
              <LuInfo className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
              <span>
                {t("Winsta menghapus versi {from} dulu, lalu memasang versi {to} di folder yang sama.", { from: inst.version, to: target ?? "…" })}
                <span className="block text-xs text-mute">{t("Hanya satu versi yang tersisa. Pengaturan aplikasi biasanya tetap tersimpan.")}</span>
              </span>
            </p>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} className="mt-0.5 size-4 accent-[var(--w-accent)]" />
              <span>
                {t("Kunci versi ini")}
                <span className="block text-xs text-mute">{t("Tidak ikut Update semua sampai kuncinya dibuka.")}</span>
              </span>
            </label>
          </div>
        )}
      </div>
      <Footer left={demo && <span className="hidden items-center gap-1.5 text-xs text-mute sm:flex"><LuArchive className="size-3.5" aria-hidden /> {t("Versi aktif ikut diarsipkan")}</span>}>
        <Button variant="ghost" onClick={closeDialogs}>{t("Batal")}</Button>
        <Button
          variant="primary"
          disabled={!chosen}
          icon={<LuRotateCcw className="size-4" aria-hidden />}
          onClick={() => {
            if (!chosen) return;
            rollbackApp(app.id, { version: chosen.version, fromArchive: chosen.source === "archive", pin });
            closeDialogs();
          }}
        >
          {t("Kembalikan ke {v}", { v: target ?? "…" })}
        </Button>
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Uninstall
// ---------------------------------------------------------------------------
function UninstallBody({ app }: { app: App }) {
  const inst = useStore((s) => s.installed[app.id]);
  const ghRec = useStore((s) => s.gh.records[app.id]);
  const [drop, setDrop] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [restore, setRestore] = useState(false);
  const outside = useStore((s) => (inst ? undefined : s.unmanaged.find((u) => u.id === app.id)));
  if (!inst && !outside) return null;
  const path = inst?.path ?? outside?.path ?? "";
  const version = inst?.version ?? outside?.version ?? "";
  const run = () => {
    if (inst) uninstallApp(app.id, drop, interactive, restore);
    else uninstallOutside(app.id, { interactive, restorePoint: restore });
    closeDialogs();
  };
  return (
    <>
      <Header app={app} title={t("Uninstall {name}?", { name: app.name })} sub={[version && t("Versi {v}", { v: version }), outside && t("Dipasang di luar Winsta")].filter(Boolean).join(" · ")} />
      <div className="space-y-4 px-6 py-5 text-sm text-ink-2">
        <p>
          {ghRec?.kind.startsWith("portable")
            ? <>{t("Folder ini akan dihapus beserta isinya, termasuk shortcut di Start Menu. Simpan dulu file milikmu yang ada di folder itu:")} <span className="font-mono text-xs text-ink">{expandPath(inst.path)}</span></>
            : path
            ? <>{t("Aplikasi akan dihapus dari:")} <span className="font-mono text-xs text-ink">{expandPath(path)}</span></>
            : t("winget akan menjalankan uninstaller bawaan aplikasi ini.")}
        </p>
        {!ghRec?.kind.startsWith("portable") && (
          <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px]">
            <LuInfo className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
            {t("Setelah uninstaller selesai, Winsta memindai folder dan registry, lalu menampilkan sisa yang ditemukan. Kamu yang memilih: deep uninstall, atau hapus folder intinya saja.")}
          </p>
        )}
        <label className="flex items-start gap-2.5 text-ink">
          <input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} className="mt-0.5 size-4 accent-[var(--w-accent)]" />
          <span>
            {t("Buat restore point dulu")}
            <span className="block text-xs text-mute">{t("Titik pemulihan Windows sebelum apa pun dihapus. Windows akan meminta izin admin, dan hanya membuat satu restore point per 24 jam.")}</span>
          </span>
        </label>
        {!ghRec && (
          <label className="flex items-start gap-2.5 text-ink">
            <input type="checkbox" checked={interactive} onChange={(e) => setInteractive(e.target.checked)} className="mt-0.5 size-4 accent-[var(--w-accent)]" />
            <span>
              {t("Tampilkan jendela uninstaller")}
              <span className="block text-xs text-mute">{t("Pakai bila uninstall diam-diam tidak menghapus aplikasinya. Ikuti langkah di jendela yang muncul.")}</span>
            </span>
          </label>
        )}
        {inst && inst.archive.length > 0 && (
          <label className="flex items-start gap-2.5 text-ink">
            <input type="checkbox" checked={drop} onChange={(e) => setDrop(e.target.checked)} className="mt-0.5 size-4 accent-[var(--w-accent)]" />
            <span>
              {t("Hapus juga {n} versi lama di arsip", { n: inst.archive.length })}
              <span className="block text-xs text-mute">{t("Biarkan tidak dicentang bila mungkin memasangnya lagi nanti.")}</span>
            </span>
          </label>
        )}
      </div>
      <Footer>
        <Button variant="ghost" onClick={closeDialogs}>{t("Batal")}</Button>
        <Button variant="danger" icon={<LuTrash2 className="size-4" aria-hidden />} onClick={run}>
          {t("Uninstall")}
        </Button>
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Detail aplikasi
// ---------------------------------------------------------------------------
function DetailBody({ app }: { app: App }) {
  const inst = useStore((s) => s.installed[app.id]);
  const rollbackable = useStore((s) => canRollback(s, app.id));
  const versions = useStore((s) => versionsOf(s, app.id));
  useEffect(() => void ensureVersions(app.id), [app.id]);
  const support = locationSupport(app.installer);
  const fromGh = app.source === "github";
  const facts = useMemo(() => [
    [t(fromGh ? "Rilis terbaru" : "Versi terbaru"), versions.list[0] ?? (versions.status === "loading" ? t("memuat…") : versions.status === "done" && fromGh ? t("tidak ada file untuk Windows") : "")],
    [t("Bintang di GitHub"), fromGh ? formatCount(app.stars ?? 0) : ""],
    [t("Ukuran"), app.sizeMB > 0 ? formatSize(app.sizeMB) : ""],
    [t("Lisensi"), app.license],
    [t("Installer"), app.installer === "unknown" ? "" : `${INSTALLER_LABEL[app.installer]} · ${t(support === "yes" ? "lokasi kustom didukung" : support === "maybe" ? "lokasi kustom biasanya didukung" : "lokasi diatur Windows")}`],
  ].filter(([, v]) => v), [app, support, versions, fromGh]);

  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <div className="min-w-0">
          <DialogTitle className="font-display text-2xl font-semibold text-ink">{app.name}</DialogTitle>
          <p className="text-sm text-mute">{[app.publisher, app.downloads && t("{n} unduhan", { n: app.downloads })].filter(Boolean).join(" · ") || app.packageId}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {inst ? <AppAction app={app} size="md" /> : (
              <Button variant="primary" icon={<LuDownload className="size-4" aria-hidden />} onClick={() => openDialog({ install: app.id })}>{t("Install")}</Button>
            )}
            {inst && rollbackable && (
              <Button variant="ghost" icon={<LuRotateCcw className="size-4" aria-hidden />} onClick={() => openDialog({ rollback: app.id })}>{t("Rollback")}</Button>
            )}
          </div>
        </div>
      </div>
      <div className="space-y-5 px-6 py-6">
        {app.description && <p className="text-sm leading-relaxed text-ink-2">{t(app.description)}</p>}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-surface-2 p-4 text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-mute">{k}</dt>
              <dd className="truncate text-ink">{v}</dd>
            </div>
          ))}
          <div className="col-span-2 min-w-0">
            <dt className="text-xs text-mute">{t(fromGh ? "Repositori GitHub" : "ID paket winget")}</dt>
            <dd className="flex items-center gap-2">
              <code className="truncate font-mono text-[13px] text-ink">{app.packageId}</code>
              <button
                type="button"
                aria-label={t("Salin ID paket")}
                onClick={() => {
                  navigator.clipboard?.writeText(app.packageId).then(
                    () => toast({ tone: "success", title: t("ID paket disalin"), body: app.packageId }, 2500),
                    () => {},
                  );
                }}
                className="text-mute hover:text-ink"
              >
                <LuCopy className="size-3.5" />
              </button>
            </dd>
          </div>
        </dl>
        {inst && (
          <p className="text-sm text-ink-2">
            {t("Terpasang")} <span className="font-medium text-ink tabular-nums">{inst.version}</span>
            {inst.path ? <> {t("di")} <span className="font-mono text-xs">{expandPath(inst.path)}</span></> : ` ${t("(lokasi tidak dicatat installer)")}`}
          </p>
        )}
        {(versions.list.length > 0 || versions.status === "loading" || versions.status === "error") && <div>
          <p className="mb-2 text-xs font-semibold tracking-wider text-mute uppercase">{t(fromGh ? "Rilis dengan file untuk Windows" : "Versi tersedia di winget")}</p>
          {versions.status === "loading" && <p className="flex items-center gap-1.5 text-xs text-mute"><Spinner className="size-3.5" /> {t("Memuat…")}</p>}
          {versions.status === "error" && <p className="text-xs text-mute">{t("Daftar versi tidak bisa diambil.")}</p>}
          <div className="flex flex-wrap gap-1.5">
            {versions.list.slice(0, 20).map((v, i) => (
              <span key={v} className={cx("rounded-md border px-2 py-0.5 font-mono text-xs", i === 0 ? "border-accent/50 text-accent" : "border-line text-ink-2")}>{v}</span>
            ))}
          </div>
        </div>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {app.homepage && app.homepage !== app.repoUrl && <span className="flex items-center gap-1.5 text-mute"><LuGlobe className="size-3.5" aria-hidden /> {app.homepage}</span>}
          {app.repoUrl && <ExternalLink href={app.repoUrl}>{t("Buka di GitHub")}</ExternalLink>}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sisa file setelah uninstall
// ---------------------------------------------------------------------------
const KIND_TEXT: Record<string, string> = {
  install: "Folder aplikasi",
  data: "Data dan pengaturan",
  shortcut: "Shortcut",
};

// ---------------------------------------------------------------------------
// Pindahkan ke folder atau drive lain
// ---------------------------------------------------------------------------
function MoveBody({ app }: { app: App }) {
  const inst = useStore((s) => s.installed[app.id]);
  const drives = useStore((s) => s.drives);
  const size = useStore((s) => (inst?.path ? s.sizes[sizeKey(inst.path)] : undefined));
  const blocker = useStore((s) => moveBlocker(s, app.id));
  const versions = useStore((s) => versionsOf(s, app.id));
  useEffect(() => void ensureVersions(app.id), [app.id]);

  const fromDrive = driveOf(inst?.path || "C:");
  // Tujuan awal: drive lain dengan ruang kosong terbanyak.
  const firstDrive = drives.filter((d) => d.id !== fromDrive).sort((a, b) => b.freeGB - a.freeGB)[0]?.id ?? fromDrive;
  const [root, setRoot] = useState(`${firstDrive}:\\Apps`);
  const [useLatest, setUseLatest] = useState(false);
  if (!inst) return null;

  const path = joinPath(root.trim() || `${firstDrive}:\\Apps`, folderName(app.name));
  const toDrive = driveOf(path);
  const drive = drives.find((d) => d.id === toDrive);
  const bytes = size?.bytes ?? (inst.estKB ? inst.estKB * 1024 : 0);
  const needMB = bytes > 0 ? Math.round((bytes / 1024 / 1024) * 1.2) : 0;
  const enough = !drive || toDrive === fromDrive || drive.freeGB * 1024 > Math.max(needMB, 50);
  const absolute = /^[A-Za-z]:\\./.test(expandPath(path));
  const overlap = insidePath(path, inst.path) || insidePath(inst.path, path);

  const loading = versions.status === "loading" || versions.status === "idle";
  const sameAvailable = versions.list.includes(inst.version);
  const latest = versions.list[0];
  const target = sameAvailable ? inst.version : useLatest && latest ? latest : "";
  const canMove = !blocker && absolute && !overlap && enough && !!target && !loading;

  const submit = () => {
    if (!canMove) return;
    moveApp(app.id, { path, version: target });
    closeDialogs();
  };

  return (
    <>
      <Header
        app={app}
        title={t("Pindahkan {name}", { name: app.name })}
        sub={[`v${inst.version}`, bytes > 0 && formatSize(bytes / 1024 / 1024), app.source === "github" ? "GitHub" : t("{type} via winget", { type: INSTALLER_LABEL[app.installer] })].filter(Boolean).join(" · ")}
      />
      <div className="space-y-5 px-6 py-5">
        <div>
          <Label>{t("Lokasi sekarang")}</Label>
          <p className="truncate rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs text-ink-2" title={expandPath(inst.path)}>{inst.path}</p>
        </div>

        <div>
          <Label>{t("Pindahkan ke")}</Label>
          {drives.length > 1 && (
            <div className="mb-2.5 flex flex-wrap gap-2" role="radiogroup" aria-label={t("Drive tujuan")}>
              {drives.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="radio"
                  aria-checked={toDrive === d.id}
                  onClick={() => setRoot(`${d.id}:\\Apps`)}
                  className={cx(
                    "flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] transition-colors",
                    toDrive === d.id ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-2 hover:bg-surface-2",
                  )}
                >
                  <span className="font-medium">{d.id}:</span>
                  <span className="text-xs text-mute tabular-nums">{t("{gb} GB kosong", { gb: d.freeGB.toLocaleString(locale(), { maximumFractionDigits: d.freeGB < 10 ? 1 : 0 }) })}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input
              value={root}
              onChange={(e) => setRoot(e.target.value)}
              aria-label={t("Folder tujuan")}
              spellCheck={false}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
            />
            <Button
              icon={<LuFolderOpen className="size-4" aria-hidden />}
              onClick={async () => {
                const p = await pickFolder(root);
                if (p) setRoot(p);
              }}
            >
              {t("Pilih…")}
            </Button>
          </div>
          <p className="mt-2 truncate font-mono text-xs text-ink-2">{t("Dipasang ke:")} {path}</p>
          {overlap ? (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-error">
              <LuCircleAlert className="size-3.5" aria-hidden /> {t("Folder tujuan tidak boleh sama dengan folder sekarang atau berada di dalamnya.")}
            </p>
          ) : !absolute ? (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-error">
              <LuCircleAlert className="size-3.5" aria-hidden /> {t("Tulis folder lengkap yang diawali huruf drive.")}
            </p>
          ) : (
            <p className={cx("mt-2 flex items-center gap-1.5 text-xs", !drive ? "text-mute" : enough ? "text-success" : "text-error")}>
              {enough ? <LuCircleCheck className="size-3.5" aria-hidden /> : <LuCircleAlert className="size-3.5" aria-hidden />}
              {drive
                ? <>{t("{drive}: {gb} GB tersisa", { drive: t(drive.label).replace(/:\s*$/, ""), gb: drive.freeGB.toLocaleString(locale(), { maximumFractionDigits: 1 }) })}{needMB > 0 && t(", butuh ±{size}", { size: formatSize(needMB) })}{!enough && t(" · pilih drive lain")}</>
                : t("Ruang disk akan diperiksa oleh installer.")}
            </p>
          )}
        </div>

        {app.source !== "github" && <SupportNote installer={app.installer} />}

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-mute"><Spinner className="size-4" /> {t("Memeriksa versi {v} di winget…", { v: inst.version })}</p>
        ) : !sameAvailable && (
          <div className="rounded-xl border border-warning/40 bg-warning-soft p-3.5">
            <p className="flex items-start gap-2 text-sm text-ink">
              <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              {latest
                ? t("Versi {v} sudah tidak tersedia untuk diunduh, jadi tidak bisa dipasang ulang di folder baru.", { v: inst.version })
                : t("Daftar versi tidak bisa dibaca. Periksa koneksi internet, lalu buka dialog ini lagi.")}
            </p>
            {latest && (
              <label className="mt-2.5 ml-6 flex items-center gap-2 text-sm text-ink-2">
                <input type="checkbox" checked={useLatest} onChange={(e) => setUseLatest(e.target.checked)} className="size-4 accent-[var(--w-accent)]" />
                {t("Pindahkan sekaligus update ke versi {v}", { v: latest })}
              </label>
            )}
          </div>
        )}

        <div className="rounded-xl border border-line-soft bg-surface-2/50 p-3.5 text-[13px] text-ink-2">
          <p className="mb-1.5 font-medium text-ink">{t("Yang dilakukan Winsta")}</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>{t("Menghapus {name} dari folder sekarang dengan uninstaller-nya.", { name: app.name })}</li>
            <li>{t("Memasang versi {v} di folder baru.", { v: target || inst.version })}</li>
            <li>{t("Menawarkan untuk menghapus folder lama bila masih tersisa.")}</li>
          </ol>
          <p className="mt-2 text-xs text-mute">
            {t("Pengaturan di AppData biasanya tetap ada. Tutup aplikasinya dulu, dan simpan di tempat lain file buatanmu yang ada di folder aplikasi.")}
          </p>
        </div>
        {blocker && <p className="rounded-lg bg-error-soft px-3 py-2 text-[13px] text-error">{t(blocker)}</p>}
      </div>
      <Footer>
        <Button variant="ghost" onClick={closeDialogs}>{t("Batal")}</Button>
        <Button variant="primary" disabled={!canMove} onClick={submit} icon={<LuFolderInput className="size-4" aria-hidden />}>
          {t("Pindahkan ke {d}:", { d: toDrive })}
        </Button>
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Paket siap pasang
// ---------------------------------------------------------------------------
function BundleBody({ bundle }: { bundle: Bundle }) {
  const drives = useStore((s) => s.drives);
  const installed = useStore((s) => s.installed);
  const defaultRoot = useStore((s) => s.settings.defaultRoot);
  const busyIds = useStore((s) => s.tasks.filter((x) => x.status === "queued" || x.status === "running").map((x) => x.appId).join("|"));
  const busy = new Set(busyIds.split("|"));
  const apps = bundle.apps.map((id) => getApp(id)).filter((a): a is App => !!a);
  const available = apps.filter((a) => !installed[a.id] && !busy.has(a.id));
  const [picked, setPicked] = useState<string[]>(() => available.map((a) => a.id));
  const [mode, setMode] = useState<"default" | "custom">("default");
  const [customRoot, setCustomRoot] = useState("D:\\Apps");

  const root = mode === "default" ? defaultRoot : customRoot.trim();
  const chosen = available.filter((a) => picked.includes(a.id));
  // Dua aplikasi bernama sama (mis. FilmCraft dari winget dan dari GitHub) tidak boleh berbagi folder.
  const folderCount = new Map<string, number>();
  for (const a of chosen) folderCount.set(folderName(a.name).toLowerCase(), (folderCount.get(folderName(a.name).toLowerCase()) ?? 0) + 1);
  const pathFor = (a: App) => {
    if (locationSupport(a.installer) === "no") return "";
    const base = folderName(a.name);
    const dup = (folderCount.get(base.toLowerCase()) ?? 0) > 1;
    return joinPath(root, dup ? folderName(`${base} (${a.publisher || a.source || a.id})`) : base);
  };
  const drive = drives.find((d) => d.id === driveOf(root || "C:"));
  const needMB = chosen.reduce((n, a) => n + (a.sizeMB > 0 ? a.sizeMB * 1.7 : 0), 0);
  const enough = !drive || drive.freeGB * 1024 > Math.max(needMB, 50);
  const admin = chosen.filter((a) => a.needsAdmin).length;
  const fixed = chosen.filter((a) => locationSupport(a.installer) === "no").length;
  const canInstall = chosen.length > 0 && enough && (mode === "default" || /^[A-Za-z]:\\./.test(expandPath(root)));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const submit = () => {
    if (!canInstall) return;
    for (const a of chosen) installApp(a.id, { version: "", path: pathFor(a), scope: "auto" });
    closeDialogs();
    setState({ queueOpen: true });
    toast({ tone: "info", title: t("{n} aplikasi masuk antrian", { n: chosen.length }), body: t("Dipasang satu per satu. Kamu bisa terus memakai Winsta.") });
  };

  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <DialogTitle className="font-display text-xl font-semibold text-ink">{bundle.custom ? bundle.name : t("Paket {name}", { name: t(bundle.name) })}</DialogTitle>
        <p className="text-[13px] text-mute">{t(bundle.description)} · {t("{n} aplikasi", { n: apps.length })}</p>
      </div>
      <div className="space-y-5 px-6 py-5">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <Label>{t("Aplikasi dalam paket")}</Label>
            {available.length > 1 && (
              <button
                type="button"
                onClick={() => setPicked(chosen.length === available.length ? [] : available.map((a) => a.id))}
                className="text-xs font-medium text-accent hover:underline"
              >
                {t(chosen.length === available.length ? "Kosongkan pilihan" : "Pilih semua")}
              </button>
            )}
          </div>
          <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line">
            {apps.map((a) => {
              const done = !!installed[a.id];
              const queued = busy.has(a.id);
              return (
                <li key={a.id}>
                  <label className={cx("flex items-center gap-3 px-3.5 py-2.5", done || queued ? "opacity-60" : "cursor-pointer hover:bg-surface-2")}>
                    <input
                      type="checkbox"
                      checked={!done && !queued && picked.includes(a.id)}
                      disabled={done || queued}
                      onChange={() => toggle(a.id)}
                      className="size-4 accent-[var(--w-accent)]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink">{a.name}</span>
                      <span className="block truncate text-xs text-mute">{t(a.tagline)}</span>
                    </span>
                    {done
                      ? <Badge tone="success">{t("Terpasang")}</Badge>
                      : queued
                        ? <Badge tone="accent">{t("Dalam antrian")}</Badge>
                        : <span className="shrink-0 text-xs text-mute">{[a.source === "github" ? "GitHub" : INSTALLER_LABEL[a.installer], a.sizeMB > 0 && formatSize(a.sizeMB)].filter(Boolean).join(" · ")}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        </div>

        {available.length > 0 && (
          <div>
            <Label>{t("Lokasi instalasi")}</Label>
            <div className="space-y-2" role="radiogroup" aria-label={t("Lokasi instalasi")}>
              <LocationCard checked={mode === "default"} onSelect={() => setMode("default")} title={t("Lokasi default Winsta")} desc={t("Tiap aplikasi di subfolder sendiri")}>
                <p className="mt-2 truncate font-mono text-xs text-ink-2">{joinPath(defaultRoot, "…")}</p>
              </LocationCard>
              <LocationCard checked={mode === "custom"} onSelect={() => setMode("custom")} title={t("Folder pilihan sendiri")} desc={t("Misalnya drive D: untuk menghemat SSD sistem")}>
                {mode === "custom" && (
                  <div className="mt-3 flex gap-2">
                    <input
                      value={customRoot}
                      onChange={(e) => setCustomRoot(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={t("Folder tujuan")}
                      spellCheck={false}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                    <Button
                      icon={<LuFolderOpen className="size-4" aria-hidden />}
                      onClick={async (e) => {
                        e.stopPropagation();
                        const p = await pickFolder(customRoot);
                        if (p) setCustomRoot(p);
                      }}
                    >
                      {t("Pilih…")}
                    </Button>
                  </div>
                )}
              </LocationCard>
            </div>
            <ul className="mt-2.5 space-y-1 text-xs">
              <li className={cx("flex items-center gap-1.5", !drive ? "text-mute" : enough ? "text-success" : "text-error")}>
                {enough ? <LuCircleCheck className="size-3.5" aria-hidden /> : <LuCircleAlert className="size-3.5" aria-hidden />}
                {drive
                  ? <>{t("{drive}: {gb} GB tersisa", { drive: t(drive.label).replace(/:\s*$/, ""), gb: drive.freeGB.toLocaleString(locale(), { maximumFractionDigits: 1 }) })}{needMB > 0 && t(", butuh ±{size}", { size: formatSize(needMB) })}{!enough && t(" · pilih drive lain")}</>
                  : t("Ruang disk akan diperiksa oleh installer.")}
              </li>
              {fixed > 0 && (
                <li className="flex items-center gap-1.5 text-mute">
                  <LuInfo className="size-3.5" aria-hidden /> {t("{n} aplikasi (MSIX) dipasang Windows di lokasinya sendiri.", { n: fixed })}
                </li>
              )}
              {admin > 0 && (
                <li className="flex items-center gap-1.5 text-mute">
                  <LuInfo className="size-3.5" aria-hidden /> {t("{n} aplikasi butuh izin admin; Windows akan menanyakannya (UAC).", { n: admin })}
                </li>
              )}
            </ul>
          </div>
        )}
        {available.length === 0 && (
          <p className="flex items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-[13px] text-ink">
            <LuCircleCheck className="size-4 text-success" aria-hidden /> {t("Semua aplikasi di paket ini sudah terpasang atau sedang dipasang.")}
          </p>
        )}
      </div>
      <Footer
        left={bundle.custom && (
          <Button variant="ghost" icon={<LuPencil className="size-4" aria-hidden />} onClick={() => openDialog({ bundleEdit: bundle.id })}>
            {t("Ubah paket")}
          </Button>
        )}
      >
        <Button variant="ghost" onClick={closeDialogs}>{t(available.length ? "Batal" : "Tutup")}</Button>
        {available.length > 0 && (
          <Button variant="primary" disabled={!canInstall} onClick={submit} icon={<LuDownload className="size-4" aria-hidden />}>
            {t("Pasang {n} aplikasi", { n: chosen.length })}
          </Button>
        )}
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Buat atau ubah paket sendiri
// ---------------------------------------------------------------------------
function BundleEditBody({ id }: { id: string }) {
  const existing = useStore((s) => s.customBundles.find((b) => b.id === id));
  const candidates = useStore(bundleCandidates);
  const installedIds = useStore((s) => Object.keys(s.installed).join("|"));
  const installed = new Set(installedIds.split("|"));
  const [name, setName] = useState(existing?.name ?? "");
  const [picked, setPicked] = useState<string[]>(() => existing?.apps.map((a) => a.id) ?? []);
  const [filter, setFilter] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remote, setRemote] = useState<{ query: string; winget: string[]; github: string[]; loading: boolean }>({ query: "", winget: [], github: [], loading: false });
  useStore((s) => s.apps);

  // Cari juga di winget dan GitHub (sama seperti kotak pencarian di Jelajahi), dengan jeda saat mengetik.
  useEffect(() => {
    const q = filter.trim();
    if (q.length < 2) {
      setRemote({ query: "", winget: [], github: [], loading: false });
      return;
    }
    setRemote((r) => ({ ...r, loading: true }));
    let alive = true;
    const id = window.setTimeout(async () => {
      const res = await searchForBundle(q);
      if (alive) setRemote({ query: q, ...res, loading: false });
    }, 500);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [filter]);

  // Aplikasi yang dipilih tapi tidak ada di daftar awal (dari pencarian, atau sudah di-uninstall) tetap ditampilkan.
  const local = new Set(candidates.map((c) => c.id));
  const extra = [...new Set([...(existing?.apps.map((a) => a.id) ?? []), ...picked])].filter((x) => !local.has(x)).map((x) => getApp(x)).filter((a): a is App => !!a);
  const all = [...candidates, ...extra];
  const f = compactName(filter.trim());
  const shown = all.filter((a) => !f || compactName(a.name).includes(f) || compactName(a.packageId).includes(f));
  const shownIds = new Set(shown.map((a) => a.id));
  const fromWinget = remote.winget.filter((x) => !shownIds.has(x)).map((x) => getApp(x)).filter((a): a is App => !!a);
  const fromGithub = remote.github.filter((x) => !shownIds.has(x)).map((x) => getApp(x)).filter((a): a is App => !!a);
  const installedPickable = all.filter((a) => installed.has(a.id));
  const toggle = (appId: string) => setPicked((p) => (p.includes(appId) ? p.filter((x) => x !== appId) : [...p, appId]));
  const canSave = name.trim().length > 0 && picked.length > 0;

  const save = () => {
    if (!canSave) return;
    const saved = saveCustomBundle({ id: existing?.id, name, apps: picked });
    toast({ tone: "success", title: t("Paket “{name}” disimpan", { name: name.trim() }), body: t("{n} aplikasi. Buka dari Jelajahi → Paket siap pasang.", { n: picked.length }) });
    openDialog({ bundle: saved });
  };

  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <DialogTitle className="font-display text-xl font-semibold text-ink">{t(existing ? "Ubah paket" : "Buat paket sendiri")}</DialogTitle>
        <p className="text-[13px] text-mute">{t("Pilih aplikasi yang biasa kamu pasang, lalu pasang semuanya sekaligus kapan saja.")}</p>
      </div>
      <div className="space-y-5 px-6 py-5">
        <div>
          <Label>{t("Nama paket")}</Label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 40))}
            placeholder={t("Misalnya: Laptop kantor")}
            aria-label={t("Nama paket")}
            className="h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
          />
        </div>
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <Label>{t("Aplikasi ({n} dipilih)", { n: picked.length })}</Label>
            <span className="flex gap-3 text-xs font-medium">
              {installedPickable.length > 0 && (
                <button type="button" className="text-accent hover:underline" onClick={() => setPicked((p) => [...new Set([...p, ...installedPickable.map((a) => a.id)])])}>
                  {t("Tambah semua yang terpasang ({n})", { n: installedPickable.length })}
                </button>
              )}
              {picked.length > 0 && (
                <button type="button" className="text-mute hover:text-ink" onClick={() => setPicked([])}>{t("Kosongkan pilihan")}</button>
              )}
            </span>
          </div>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("Cari aplikasi…")}
            aria-label={t("Cari aplikasi")}
            className="mb-2 h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
          />
          <div className="max-h-80 overflow-y-auto rounded-xl border border-line">
            <ul className="divide-y divide-line-soft">
              {shown.map((a) => <PickRow key={a.id} app={a} checked={picked.includes(a.id)} installed={installed.has(a.id)} onToggle={() => toggle(a.id)} />)}
            </ul>
            {[["winget", fromWinget, "Dari winget"], ["github", fromGithub, "Dari GitHub"]].map(([key, list, label]) => (list as App[]).length > 0 && (
              <div key={key as string}>
                <p className="border-y border-line-soft bg-surface-2/60 px-3.5 py-1.5 text-[11px] font-semibold tracking-wider text-mute uppercase">{t(label as string)}</p>
                <ul className="divide-y divide-line-soft">
                  {(list as App[]).map((a) => <PickRow key={a.id} app={a} checked={picked.includes(a.id)} installed={installed.has(a.id)} onToggle={() => toggle(a.id)} />)}
                </ul>
              </div>
            ))}
            {remote.loading && (
              <p className="flex items-center gap-2 border-t border-line-soft px-3.5 py-3 text-sm text-mute">
                <Spinner className="size-4" /> {t("Mencari di winget dan GitHub…")}
              </p>
            )}
            {!remote.loading && shown.length === 0 && fromWinget.length === 0 && fromGithub.length === 0 && (
              <p className="px-3.5 py-6 text-center text-sm text-mute">{t("Tidak ada aplikasi yang cocok.")}</p>
            )}
          </div>
          <p className="mt-2 text-xs text-mute">
            {t("Ketik nama aplikasi untuk mencarinya juga di winget dan GitHub.")}
          </p>
        </div>
      </div>
      <Footer
        left={existing && (
          <Button
            variant={confirmDelete ? "danger" : "ghost"}
            icon={<LuTrash2 className="size-4" aria-hidden />}
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              deleteCustomBundle(existing.id);
              closeDialogs();
              toast({ tone: "info", title: t("Paket “{name}” dihapus", { name: existing.name }) });
            }}
          >
            {t(confirmDelete ? "Klik lagi untuk menghapus" : "Hapus paket")}
          </Button>
        )}
      >
        <Button variant="ghost" onClick={closeDialogs}>{t("Batal")}</Button>
        <Button variant="primary" disabled={!canSave} onClick={save} icon={<LuCheck className="size-4" aria-hidden />}>
          {t("Simpan paket")}
        </Button>
      </Footer>
    </>
  );
}

function PickRow({ app, checked, installed, onToggle }: { app: App; checked: boolean; installed: boolean; onToggle: () => void }) {
  return (
    <li>
      <label className="flex cursor-pointer items-center gap-3 px-3.5 py-2 hover:bg-surface-2">
        <input type="checkbox" checked={checked} onChange={onToggle} className="size-4 accent-[var(--w-accent)]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{app.name}</span>
          <span className="block truncate font-mono text-[11px] text-mute">{app.packageId}</span>
        </span>
        {app.source === "github" && <Badge>GitHub</Badge>}
        {installed && <Badge tone="success">{t("Terpasang")}</Badge>}
      </label>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Versi baru Winsta, dengan catatan rilisnya
// ---------------------------------------------------------------------------
function SelfUpdateBody() {
  const u = useStore((s) => s.self);
  const installing = u.status === "installing";
  const date = u.publishedAt
    ? new Date(u.publishedAt).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" })
    : "";
  const update = () => {
    if (u.asset) void installSelfUpdate();
    else if (u.notesUrl) {
      openLink(u.notesUrl, (title, body) => toast({ tone: "error", title, body }));
      closeDialogs();
    }
  };
  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <p className="text-[11px] font-semibold tracking-wider text-accent uppercase">{t("Versi baru")}</p>
        <DialogTitle className="mt-1 font-display text-xl font-semibold text-ink">{t("Winsta {v} sudah tersedia", { v: u.latest ?? "" })}</DialogTitle>
        <p className="mt-1 text-[13px] text-mute">
          {[t("Kamu memakai versi {v}", { v: WINSTA_VERSION }), date && t("dirilis {date}", { date })].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="px-6 py-5">
        <p className="mb-2 text-sm font-medium text-ink">{t("Yang berubah")}</p>
        <div className="max-h-[42vh] overflow-y-auto rounded-xl border border-line bg-surface-2/40 px-4 py-3">
          {u.notes?.trim()
            ? <ReleaseNotes notes={u.notes} />
            : <p className="text-[13px] text-mute">{t("Catatan rilis untuk versi ini belum ditulis.")}</p>}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-mute">
          <span aria-live="polite">
            {installing
              ? tr(u.progress ?? "Menyiapkan unduhan")
              : u.error
                ? <span className="text-error">{tr(u.error)}</span>
                : u.asset
                  ? t("Installer diunduh dari GitHub dan hash-nya dicek, lalu Winsta tertutup sebentar dan terbuka lagi.")
                  : t("Rilis ini belum punya installer .msi, jadi halaman unduhannya dibuka di browser.")}
          </span>
          {u.notesUrl && <ExternalLink href={u.notesUrl} className="text-xs">{t("Lihat di GitHub")}</ExternalLink>}
        </div>
      </div>
      <Footer left={<Button variant="ghost" disabled={installing} onClick={skipSelfVersion}>{t("Lewati versi ini")}</Button>}>
        <Button variant="secondary" disabled={installing} onClick={remindSelfLater}>{t("Ingatkan nanti")}</Button>
        <Button variant="primary" loading={installing} disabled={installing} onClick={update}>{t("Update sekarang")}</Button>
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Ajakan dukungan (sekali, setelah 5 tugas berhasil)
// ---------------------------------------------------------------------------
function SupportBody() {
  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <span className="mb-4 grid size-11 place-items-center rounded-xl bg-orange-500/15 text-orange-500" aria-hidden>
          <LuHeart className="size-5 fill-current" />
        </span>
        <DialogTitle className="font-display text-xl font-semibold text-balance text-ink">
          {t("Winsta sudah menyelesaikan {n} tugas untukmu", { n: SUPPORT_AFTER })}
        </DialogTitle>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">
          {t("Terima kasih sudah memakai Winsta untuk install, update, rollback, uninstall, dan memindahkan aplikasi. Winsta gratis, open source, dan dikembangkan sendiri di waktu luang. Kalau Winsta menghemat waktumu, dukungan lewat Saweria atau Ko-fi membantu Winsta terus diperbarui.")}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">
          {t("Menemukan bug atau punya ide fitur? Masukanmu sama berharganya.")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 px-6 py-5">
        <DonateButton site="saweria" label={t("Dukung lewat Saweria")} onOpen={closeDialogs} />
        <DonateButton site="kofi" label={t("Dukung lewat Ko-fi")} onOpen={closeDialogs} />
        <FeedbackButton onOpen={closeDialogs} />
      </div>
      <Footer left={<p className="text-xs text-mute">{t("Pesan ini hanya muncul sekali. Tombol dukungan tetap ada di Pengaturan.")}</p>}>
        <Button variant="ghost" onClick={closeDialogs}>{t("Tutup")}</Button>
      </Footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Deep uninstall: sisa folder, data, shortcut, dan registry dalam bentuk pohon
// ---------------------------------------------------------------------------
const MB_BYTES = 1024 * 1024;

/** HKEY_CURRENT_USER → HKCU, HKEY_LOCAL_MACHINE → HKLM. */
function shortKey(k: string) {
  return k.replace(/^HKEY_CURRENT_USER/i, "HKCU").replace(/^HKEY_LOCAL_MACHINE/i, "HKLM");
}

function bytesText(b: number) {
  return b < MB_BYTES ? `${Math.max(1, Math.round(b / 1024))} KB` : formatSize(b / MB_BYTES);
}

type Group = { id: "install" | "data" | "shortcut" | "registry"; label: string; desc: string };
const GROUPS: Group[] = [
  { id: "install", label: "Folder inti", desc: "File program yang tertinggal di folder aplikasi" },
  { id: "data", label: "Data & cache", desc: "Pengaturan, cache, log, dan data aplikasi di AppData/ProgramData" },
  { id: "shortcut", label: "Shortcut", desc: "Start Menu dan desktop" },
  { id: "registry", label: "Registry", desc: "Pengaturan dan entri aplikasi di Registry Editor" },
];

function DeepCleanBody() {
  const c = useStore((s) => s.cleanup);
  const [off, setOff] = useState<string[]>([]);
  const [open, setOpen] = useState<string[]>([]);
  if (!c) return null;
  const busy = c.status === "deleting";
  const toggle = (id: string) => setOff((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const flip = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const files = (g: string) => c.items.filter((i) => i.kind === g);
  const idsOf = (g: Group["id"]) => (g === "registry" ? c.reg.map((r) => r.key) : files(g).map((i) => i.path));
  const sizeOf = (g: Group["id"]) => files(g).reduce((n, i) => n + (c.tree[i.path]?.bytes ?? 0), 0);
  const groups = GROUPS.filter((g) => idsOf(g.id).length > 0);
  const chosenFiles = c.items.filter((i) => !off.includes(i.path)).map((i) => i.path);
  const hasCore = c.items.some((i) => i.kind === "install");
  const failedKeys = c.failed.filter((f) => /^HKEY_/i.test(f.path)).length;
  const failedFiles = c.failed.length - failedKeys;
  const chosenCore = c.items.filter((i) => i.kind === "install" && !off.includes(i.path)).map((i) => i.path);
  const chosenKeys = c.reg.filter((r) => !off.includes(r.key)).map((r) => r.key);
  const totalChosen = chosenFiles.length + chosenKeys.length;
  const treeLoading = c.items.some((i) => i.kind !== "shortcut" && !c.tree[i.path]);
  const hasMachineKeys = chosenKeys.some((k) => /^HKEY_LOCAL_MACHINE/i.test(k));

  const groupToggle = (g: Group["id"]) => {
    const ids = idsOf(g);
    const allOn = ids.every((id) => !off.includes(id));
    setOff((o) => (allOn ? [...new Set([...o, ...ids])] : o.filter((x) => !ids.includes(x))));
  };

  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <DialogTitle className="font-display text-xl font-semibold text-ink">{t("Deep uninstall {name}", { name: c.name })}</DialogTitle>
        <p className="mt-1 text-[13px] text-mute">
          {t("Uninstaller sudah selesai. Winsta memindai folder dan registry, dan menemukan sisa berikut.")}
        </p>
      </div>
      <div className="space-y-3 px-6 py-5">
        <div className="flex flex-wrap gap-2 text-xs">
          {groups.map((g) => {
            const n = idsOf(g.id).length;
            const size = g.id === "registry" || g.id === "shortcut" ? 0 : sizeOf(g.id);
            return (
              <span key={g.id} className="rounded-full border border-line bg-surface-2/60 px-2.5 py-1 text-ink-2">
                <span className="font-medium text-ink">{t(g.label)}</span>
                {" · "}
                {g.id === "registry" ? t("{n} kunci", { n }) : size > 0 ? bytesText(size) : t("{n} item", { n })}
              </span>
            );
          })}
        </div>

        <div className="max-h-[46vh] overflow-y-auto rounded-xl border border-line" role="tree" aria-label={t("Sisa {name}", { name: c.name })}>
          {groups.map((g) => {
            const ids = idsOf(g.id);
            const on = ids.filter((id) => !off.includes(id)).length;
            return (
              <div key={g.id} role="group" className="border-b border-line-soft last:border-b-0">
                <label className="flex cursor-pointer items-center gap-3 bg-surface-2/60 px-3.5 py-2">
                  <input
                    type="checkbox"
                    checked={on === ids.length}
                    ref={(el) => { if (el) el.indeterminate = on > 0 && on < ids.length; }}
                    onChange={() => groupToggle(g.id)}
                    disabled={busy}
                    className="size-4 accent-[var(--w-accent)]"
                  />
                  {g.id === "registry" ? <LuDatabase className="size-4 text-mute" aria-hidden /> : g.id === "shortcut" ? <LuFile className="size-4 text-mute" aria-hidden /> : <LuFolder className="size-4 text-mute" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="text-sm font-semibold text-ink">{t(g.label)}</span>
                    <span className="block text-xs text-mute">{t(g.desc)}</span>
                  </span>
                  {g.id === "install" && <Badge tone="accent">{t("Dihapus di kedua pilihan")}</Badge>}
                </label>
                <ul>
                  {g.id === "registry"
                    ? c.reg.map((r) => (
                      <TreeItem
                        key={r.key}
                        id={r.key}
                        label={shortKey(r.key)}
                        meta={t("{v} nilai · {s} subkunci", { v: r.values, s: r.subkeys })}
                        icon={<LuDatabase className="size-3.5 text-mute" aria-hidden />}
                        checked={!off.includes(r.key)}
                        onCheck={() => toggle(r.key)}
                        expanded={open.includes(r.key)}
                        onExpand={r.subkeyNames.length ? () => flip(r.key) : undefined}
                        disabled={busy}
                        fail={c.failed.find((f) => f.path === r.key)?.reason}
                      >
                        {r.subkeyNames.map((n) => (
                          <li key={n} className="flex items-center gap-2 py-1 pr-3.5 pl-[76px] text-xs text-ink-2">
                            <LuDatabase className="size-3 text-mute" aria-hidden />
                            <span className="truncate font-mono">{n}</span>
                          </li>
                        ))}
                        {r.subkeys > r.subkeyNames.length && (
                          <li className="py-1 pr-3.5 pl-[76px] text-xs text-mute">{t("+{n} lainnya", { n: r.subkeys - r.subkeyNames.length })}</li>
                        )}
                      </TreeItem>
                    ))
                    : files(g.id).map((i) => {
                      const node = c.tree[i.path];
                      return (
                        <TreeItem
                          key={i.path}
                          id={i.path}
                          label={i.path}
                          meta={node ? `${bytesText(node.bytes)}${node.isDir ? ` · ${t("{n} file", { n: node.files })}` : ""}` : g.id === "shortcut" ? "" : treeLoading ? t("menghitung…") : ""}
                          icon={g.id === "shortcut" ? <LuFile className="size-3.5 text-mute" aria-hidden /> : <LuFolder className="size-3.5 text-mute" aria-hidden />}
                          checked={!off.includes(i.path)}
                          onCheck={() => toggle(i.path)}
                          expanded={open.includes(i.path)}
                          onExpand={node?.children.length ? () => flip(i.path) : undefined}
                          disabled={busy}
                          fail={c.failed.find((f) => f.path === i.path)?.reason}
                        >
                          {node?.children.map((ch) => (
                            <li key={ch.name} className="flex items-center gap-2 py-1 pr-3.5 pl-[76px] text-xs text-ink-2">
                              {ch.isDir ? <LuFolder className="size-3 text-mute" aria-hidden /> : <LuFile className="size-3 text-mute" aria-hidden />}
                              <span className="min-w-0 flex-1 truncate font-mono">{ch.name}</span>
                              <span className="shrink-0 tabular-nums text-mute">{bytesText(ch.bytes)}</span>
                            </li>
                          ))}
                          {node && node.more > 0 && <li className="py-1 pr-3.5 pl-[76px] text-xs text-mute">{t("+{n} lainnya", { n: node.more })}</li>}
                        </TreeItem>
                      );
                    })}
                </ul>
              </div>
            );
          })}
        </div>

        <div className="space-y-1.5 text-xs text-mute">
          {c.reg.length > 0 && (
            <p className="flex items-start gap-2">
              <LuInfo className="mt-px size-3.5 shrink-0" aria-hidden />
              {t("Setiap kunci registry dicadangkan ke file .reg sebelum dihapus.")}
              {hasMachineKeys && ` ${t("Kunci HKLM butuh izin admin, jadi Windows akan menanyakannya.")}`}
            </p>
          )}
          <p className="flex items-start gap-2">
            <LuTriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
            {hasCore
              ? t("File yang dihapus tidak masuk Recycle Bin. Pilih \"Hapus folder inti saja\" bila ingin menyimpan pengaturan dan data untuk dipasang lagi nanti.")
              : t("File yang dihapus tidak masuk Recycle Bin. Hilangkan centang pada yang ingin kamu simpan.")}
          </p>
        </div>
        {failedFiles > 0 && (
          <p className="rounded-lg bg-error-soft px-3 py-2 text-[13px] text-error">
            {t("{n} item tidak bisa dihapus. Tutup aplikasinya (cek juga ikon di system tray), lalu coba lagi.", { n: failedFiles })}
          </p>
        )}
        {failedKeys > 0 && (
          <p className="rounded-lg bg-error-soft px-3 py-2 text-[13px] text-error">
            {t("{n} kunci registry belum terhapus karena butuh izin admin. Klik Deep uninstall lagi lalu izinkan di jendela Windows.", { n: failedKeys })}
          </p>
        )}
      </div>
      <Footer>
        {hasCore ? (
          <Button
            variant="secondary"
            disabled={busy || !chosenCore.length}
            title={t("Hapus sisa di folder aplikasi. Data, cache, shortcut, dan registry tetap disimpan.")}
            onClick={() => void deleteLeftovers(chosenCore)}
          >
            {t("Hapus folder inti saja")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={busy}
            title={t("Uninstaller sudah menghapus folder intinya. Tutup untuk menyimpan data, cache, dan registry.")}
            onClick={closeDialogs}
          >
            {c.status === "done" ? t("Tutup") : t("Tutup, simpan semuanya")}
          </Button>
        )}
        <Button
          variant="danger"
          loading={busy}
          disabled={busy || !totalChosen}
          icon={<LuTrash2 className="size-4" aria-hidden />}
          onClick={() => void deleteLeftovers(chosenFiles, chosenKeys)}
        >
          {t("Deep uninstall ({n})", { n: totalChosen })}
        </Button>
      </Footer>
    </>
  );
}

function TreeItem({ id, label, meta, icon, checked, onCheck, expanded, onExpand, disabled, fail, children }: {
  id: string; label: string; meta: string; icon: React.ReactNode; checked: boolean; onCheck: () => void;
  expanded: boolean; onExpand?: () => void; disabled: boolean; fail?: string; children?: React.ReactNode;
}) {
  return (
    <li role="treeitem" aria-expanded={onExpand ? expanded : undefined} aria-selected={checked} className="border-t border-line-soft first:border-t-0">
      <div className="flex items-start gap-2 py-2 pr-3.5 pl-3.5 hover:bg-surface-2/50">
        <button
          type="button"
          onClick={onExpand}
          disabled={!onExpand}
          aria-label={expanded ? t("Tutup isi") : t("Lihat isi")}
          className={cx("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded text-mute", onExpand ? "hover:bg-surface-3 hover:text-ink" : "invisible")}
        >
          <LuChevronRight className={cx("size-3.5 transition-transform", expanded && "rotate-90")} aria-hidden />
        </button>
        <input
          type="checkbox"
          checked={checked}
          onChange={onCheck}
          disabled={disabled}
          aria-label={label}
          className="mt-1 size-4 shrink-0 accent-[var(--w-accent)]"
          id={`tree-${id}`}
        />
        <span className="mt-0.5 shrink-0">{icon}</span>
        <label htmlFor={`tree-${id}`} className="min-w-0 flex-1 cursor-pointer">
          <span className="block font-mono text-xs break-all text-ink">{label}</span>
          {fail && <span className="mt-0.5 block text-xs text-error">{tr(fail)}</span>}
        </label>
        {meta && <span className="mt-0.5 shrink-0 text-xs text-mute tabular-nums">{meta}</span>}
      </div>
      {expanded && <ul className="pb-1.5">{children}</ul>}
    </li>
  );
}

function LeftoversBody() {
  const c = useStore((s) => s.cleanup);
  const [off, setOff] = useState<string[]>([]);
  if (!c) return null;
  const chosen = c.items.filter((i) => !off.includes(i.path)).map((i) => i.path);
  const busy = c.status === "deleting";
  const toggle = (p: string) => setOff((o) => (o.includes(p) ? o.filter((x) => x !== p) : [...o, p]));

  return (
    <>
      <div className="px-6 pt-6 pr-12">
        <DialogTitle className="font-display text-xl font-semibold text-ink">
          {c.reason === "move" ? t("Hapus folder lama {name}?", { name: c.name }) : t("Bersihkan sisa {name}?", { name: c.name })}
        </DialogTitle>
        <p className="mt-1 text-[13px] text-mute">
          {c.reason === "move"
            ? t("{name} sudah dipasang di folder baru, tapi folder lamanya masih berisi file. Periksa dulu bila kamu pernah menyimpan file sendiri di sana.", { name: c.name })
            : t("Uninstaller sudah selesai, tapi meninggalkan {n} folder atau file berikut. Centang yang ingin dihapus permanen.", { n: c.items.length })}
        </p>
      </div>
      <div className="space-y-3 px-6 py-5">
        <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line">
          {c.items.map((i) => {
            const fail = c.failed.find((f) => f.path === i.path);
            return (
              <li key={i.path}>
                <label className="flex cursor-pointer items-start gap-3 px-3.5 py-2.5 hover:bg-surface-2">
                  <input
                    type="checkbox"
                    checked={!off.includes(i.path)}
                    onChange={() => toggle(i.path)}
                    disabled={busy}
                    className="mt-1 size-4 accent-[var(--w-accent)]"
                  />
                  {i.kind === "shortcut" ? <LuFile className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden /> : <LuFolder className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-mute">{t(KIND_TEXT[i.kind] ?? "Folder")}</span>
                    <span className="block font-mono text-xs break-all text-ink">{i.path}</span>
                    {fail && <span className="mt-0.5 block text-xs text-error">{tr(fail.reason)}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <p className="flex items-start gap-2 text-xs text-mute">
          <LuTriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
          {t("File yang dihapus tidak masuk Recycle Bin. Data dan pengaturan berisi profil, simpanan, atau konfigurasi aplikasi; biarkan bila ingin memasangnya lagi nanti.")}
        </p>
        {c.failed.length > 0 && (
          <p className="rounded-lg bg-error-soft px-3 py-2 text-[13px] text-error">
            {t("{n} item tidak bisa dihapus. Tutup aplikasinya (cek juga ikon di system tray), lalu coba lagi.", { n: c.failed.length })}
          </p>
        )}
      </div>
      <Footer>
        <Button variant="ghost" onClick={closeDialogs} disabled={busy}>{t("Biarkan")}</Button>
        <Button variant="danger" loading={busy} disabled={busy || !chosen.length} icon={<LuTrash2 className="size-4" aria-hidden />} onClick={() => void deleteLeftovers(chosen)}>
          {t("Hapus {n} item", { n: chosen.length })}
        </Button>
      </Footer>
    </>
  );
}
