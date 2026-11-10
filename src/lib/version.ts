// Versi Winsta, diambil dari src-tauri/tauri.conf.json saat build (lihat vite.config.ts dan
// scripts/build-standalone.mjs), jadi cukup ubah satu tempat saat merilis.
declare const __WINSTA_VERSION__: string;

export const WINSTA_VERSION: string = typeof __WINSTA_VERSION__ === "string" ? __WINSTA_VERSION__ : "0.0.0";

/** Repositori rilis resmi; dipakai untuk memeriksa versi baru Winsta. */
export const WINSTA_REPO = { owner: "savoreux", repo: "winsta" } as const;
