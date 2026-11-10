import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// Satu sumber nomor versi: src-tauri/tauri.conf.json.
const version = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")).version;

// Konfigurasi standar Vite untuk Tauri 2.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __WINSTA_VERSION__: JSON.stringify(version) },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "chrome110", // WebView2 di Windows 10/11
    outDir: "dist",
  },
});
