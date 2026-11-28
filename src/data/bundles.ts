// Paket siap pasang di halaman Jelajahi: beberapa aplikasi dari katalog, dipasang sekaligus.
import { SHORT_ID } from "./catalog";

export interface Bundle {
  id: string;
  name: string;
  description: string;
  /** Ikon dipilih di Discover.tsx berdasarkan id. */
  apps: string[];
  /** Paket buatan pengguna (bisa diubah dan dihapus). */
  custom?: boolean;
}

/** Paket buatan pengguna. Nama aplikasi ikut disimpan agar tetap terbaca setelah instal ulang Windows. */
export interface CustomBundle {
  id: string;
  name: string;
  apps: { id: string; name: string; source?: "winget" | "github" }[];
  createdAt: number;
}

const ids = (...short: string[]) => short.map((s) => {
  const id = SHORT_ID[s];
  if (!id) throw new Error(`Aplikasi "${s}" tidak ada di katalog`);
  return id;
});

export const BUNDLES: Bundle[] = [
  {
    id: "new-pc",
    name: "PC baru",
    description: "Aplikasi dasar setelah instal ulang Windows",
    apps: ids("chrome", "7zip", "vlc", "sumatra", "zoom", "telegram", "everything"),
  },
  {
    id: "student",
    name: "Pelajar & mahasiswa",
    description: "Tugas, referensi, catatan, dan kelas online",
    apps: ids("libreoffice", "zotero", "obsidian", "sumatra", "zoom", "firefox"),
  },
  {
    id: "gaming",
    name: "Gaming",
    description: "Launcher game, chat, rekam layar, dan suhu PC",
    apps: ids("steam", "epic", "discord", "obs", "hwmonitor", "playnite"),
  },
  {
    id: "developer",
    name: "Programmer",
    description: "Editor, Git, terminal, dan runtime populer",
    apps: ids("vscode", "git", "terminal", "pwsh", "nodejs", "python", "ghdesktop"),
  },
  {
    id: "creator",
    name: "Kreator konten",
    description: "Rekam, edit video dan audio, olah gambar",
    apps: ids("obs", "kdenlive", "audacity", "gimp", "handbrake", "sharex"),
  },
  {
    id: "privacy",
    name: "Privasi & keamanan",
    description: "Kata sandi, chat terenkripsi, dan enkripsi file",
    apps: ids("bitwarden", "librewolf", "signal", "veracrypt", "cryptomator"),
  },
];
