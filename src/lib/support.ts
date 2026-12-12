import { t } from "./i18n";
import { isNative } from "./native";
import { system } from "./winget";

export const SAWERIA_URL = "https://saweria.co/davidhandy";
export const KOFI_URL = "https://ko-fi.com/savoreux";
/** Formulir laporan bug dan ide fitur di GitHub. */
export const FEEDBACK_URL = "https://github.com/savoreux/winsta/issues/new/choose";

/**
 * Buka link di browser bawaan Windows (di aplikasi) atau tab baru (mode demo).
 * `onError` dipanggil dengan pesan siap tampil bila browser tidak bisa dibuka.
 */
export function openLink(url: string, onError?: (title: string, body: string) => void) {
  if (isNative()) {
    system.openUrl(url).catch(() => onError?.(t("Browser tidak bisa dibuka"), url));
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
