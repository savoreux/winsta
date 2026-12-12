import { LuHeart, LuMessageSquare } from "react-icons/lu";
import { SiKofi } from "react-icons/si";
import { cx } from "../lib/format";
import { t } from "../lib/i18n";
import { FEEDBACK_URL, KOFI_URL, SAWERIA_URL, openLink } from "../lib/support";
import { toast } from "../state/store";

const onError = (title: string, body: string) => toast({ tone: "error", title, body });

type Size = "sm" | "md";

const SIZE: Record<Size, string> = {
  sm: "h-7 gap-1.5 rounded-md px-2.5 text-xs",
  md: "h-9 gap-2 rounded-lg px-3.5 text-sm",
};

const SITES = {
  saweria: {
    url: SAWERIA_URL,
    label: "Saweria",
    Icon: LuHeart,
    className: "bg-orange-500 text-orange-950 hover:bg-orange-400 focus-visible:outline-orange-500",
    iconClass: "fill-white/90",
  },
  kofi: {
    url: KOFI_URL,
    label: "Ko-fi",
    Icon: SiKofi,
    className: "bg-sky-400 text-sky-950 hover:bg-sky-300 focus-visible:outline-sky-400",
    iconClass: "",
  },
} as const;

/** Tombol dukungan ke Saweria atau Ko-fi. Terbuka di browser, bukan di dalam Winsta. */
export function DonateButton({ site, size = "md", label, onOpen }: {
  site: keyof typeof SITES;
  size?: Size;
  /** Teks tombol; bawaan nama situsnya. */
  label?: string;
  onOpen?: () => void;
}) {
  const s = SITES[site];
  return (
    <a
      href={s.url}
      target="_blank"
      rel="noopener noreferrer"
      title={t("Buka {site} di browser", { site: s.label })}
      onClick={(e) => {
        e.preventDefault();
        openLink(s.url, onError);
        onOpen?.();
      }}
      className={cx("inline-flex shrink-0 items-center font-semibold shadow-card transition-colors", SIZE[size], s.className)}
    >
      <s.Icon className={cx(size === "sm" ? "size-3.5" : "size-4", s.iconClass)} aria-hidden />
      {label ?? s.label}
    </a>
  );
}

/** Link ke formulir masukan (bug atau ide) di GitHub. */
export function FeedbackButton({ onOpen, className }: { onOpen?: () => void; className?: string }) {
  return (
    <a
      href={FEEDBACK_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.preventDefault();
        openLink(FEEDBACK_URL, onError);
        onOpen?.();
      }}
      className={cx(
        "inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:bg-surface-2",
        className,
      )}
    >
      <LuMessageSquare className="size-4 text-mute" aria-hidden />
      {t("Kirim masukan")}
    </a>
  );
}

/** Dua tombol dukungan di title bar. */
export function TitleBarSupport() {
  return (
    <span className="flex items-center gap-1.5">
      <span className="hidden text-xs text-mute lg:inline">{t("Dukung Winsta:")}</span>
      <DonateButton site="saweria" size="sm" />
      <DonateButton site="kofi" size="sm" />
    </span>
  );
}
