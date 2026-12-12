<p align="center">
  <img src="assets/logo.png" alt="Winsta logo" width="112" />
</p>

<h1 align="center">📦 Winsta — Install, Update & Roll Back Windows Apps</h1>

<p align="center">
  <b>A friendly app manager for Windows, built on winget and GitHub Releases.</b><br/>
  <i>Choose where every app is installed, update everything in one click, and go back up to 5 versions when an update breaks something.</i>
</p>

<p align="center">
  <a href="https://github.com/savoreux"><img src="https://img.shields.io/badge/Developer-Savoreux-4F46E5?style=flat-square&logo=github" alt="Developer: Savoreux"></a>
  <a href="https://saweria.co/davidhandy"><img src="https://img.shields.io/badge/♥_Support_on-Saweria-F59E0B?style=flat-square&logo=buymeacoffee&logoColor=white" alt="Support on Saweria"></a>
  <a href="https://ko-fi.com/savoreux"><img src="https://img.shields.io/badge/Support_on-Ko--fi-29ABE0?style=flat-square&logo=kofi&logoColor=white" alt="Support on Ko-fi"></a>
  <a href="https://github.com/savoreux/winsta/releases/latest"><img src="https://img.shields.io/github/v/release/savoreux/winsta?style=flat-square&label=Release" alt="Latest release"></a>
  <a href="https://github.com/savoreux/winsta/releases"><img src="https://img.shields.io/github/downloads/savoreux/winsta/total?style=flat-square&label=Downloads" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-green.svg?style=flat-square" alt="License: GPL-3.0"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011%20(64--bit)-0078D4.svg?style=flat-square&logo=windows" alt="Windows 10 and 11, 64-bit">
  <img src="https://img.shields.io/badge/Built%20with-Tauri%202%20%2B%20React-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Built with Tauri 2 and React">
</p>

<p align="center">
  <a href="https://github.com/savoreux/winsta/releases/latest"><b>⬇️ Download Winsta</b></a> ·
  <a href="https://savoreux.github.io/winsta/"><b>🌐 Website</b></a> ·
  <a href="#-quick-start">🚀 Quick start</a> ·
  <a href="#-features">✨ Features</a> ·
  <a href="#-see-it-in-action">🎬 Demo</a> ·
  <a href="#-privacy--clean-uninstall">🔒 Privacy</a>
</p>

<p align="center">
  <img src="assets/screenshot-discover.png" alt="Winsta Discover page: search winget and GitHub, update banner, popular apps" width="900" />
</p>

---

## ✨ Features

| | Feature | What it does |
| :---: | --- | --- |
| 📁 | **Choose install location** | Install apps to the default Winsta folder or any folder you pick, for example drive `D:` to save space on your system SSD. Winsta shows whether each installer type supports a custom location and checks free disk space first. |
| 🔄 | **Update on launch** | Winsta checks for updates when you open it. No background process, no system tray icon. New versions show up as a number on the Update menu. |
| ⏪ | **Roll back up to 5 versions** | Go back to an earlier version from the winget repository or GitHub releases, and pin it so Update all leaves it alone. |
| 💽 | **See what fills each drive** | The Disk space page lists every app by size, per drive. When drive `C:` runs low, Winsta shows which apps can be moved and how much space you'd free. |
| 🚚 | **Move apps to another drive** | Pick a drive and Winsta reinstalls the same version there, then offers to delete the old folder. Settings in AppData stay where they are. |
| 📦 | **Ready-made and custom bundles** | New PC, Students, Gaming, Developers, Content creators, Privacy, or make your own from any apps: untick what you don't need, pick a drive, and install the rest in one go. |
| 🐙 | **Install from GitHub** | Search GitHub or paste a repo address. Winsta picks the right Windows file (MSI, setup .exe, or portable .zip), checks its SHA-256 hash, and installs it. |
| 🧹 | **Deep uninstall** | After the uninstaller finishes, Winsta scans leftover folders and the registry and shows them as a tree. Delete everything (cache, data, registry keys) or only the core folder. Optional restore point first, `.reg` backups always. Works for apps installed outside Winsta too. |
| 🔍 | **One search box** | Searches winget and GitHub on Discover, and filters the list on Installed, Updates, and History. |
| 🛡️ | **Hash always checked** | winget verifies every installer against its manifest; GitHub downloads are checked against the hash GitHub records. |
| 🌗 | **Light, dark, or follow Windows** | The theme switches instantly when Windows does. |
| 🌐 | **Indonesian & English** | Pick the language in Settings → Appearance. |

<table>
  <tr>
    <td><img src="assets/screenshot-installed-dark.png" alt="Installed apps in dark mode" /></td>
    <td><img src="assets/screenshot-rollback-dark.png" alt="Rollback dialog with five earlier versions" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Installed apps, with location and status</sub></td>
    <td align="center"><sub>Roll back to any of the last 5 versions</sub></td>
  </tr>
  <tr>
    <td><img src="assets/screenshot-storage-dark.png" alt="Disk space page: apps sorted by size on each drive, with a warning that drive C: is low" /></td>
    <td><img src="assets/screenshot-move-dark.png" alt="Moving PowerToys to drive D: from the Move dialog" /></td>
  </tr>
  <tr>
    <td align="center"><sub>See which apps take the most space</sub></td>
    <td align="center"><sub>Move an app to another drive</sub></td>
  </tr>
</table>

## 🎬 See It in Action

Short clips recorded on a real PC. Sharper versions play on the [website](https://savoreux.github.io/winsta/#demo).

<table>
  <tr>
    <td><img src="assets/clips/search.gif" alt="Typing kytyps5 into the search box and browsing results from winget and GitHub" /></td>
    <td><img src="assets/clips/install-folder.gif" alt="Installing Audacity 3.7.9 into a folder on drive D:, chosen in the install dialog" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Search winget and GitHub at once</sub></td>
    <td align="center"><sub>Pick the version and the folder</sub></td>
  </tr>
  <tr>
    <td><img src="assets/clips/rollback.gif" alt="Rolling CPUID HWMonitor back from 1.68 to 1.65; the update to 1.68 shows again" /></td>
    <td><img src="assets/clips/deep-uninstall.gif" alt="Uninstalling balenaEtcher, then deleting the folders it left behind" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Roll back, and still see the newer version</sub></td>
    <td align="center"><sub>Clean uninstall, leftovers included</sub></td>
  </tr>
  <tr>
    <td><img src="assets/clips/default-folder.gif" alt="Changing the default install folder in Settings with the folder picker" /></td>
    <td></td>
  </tr>
  <tr>
    <td align="center"><sub>Set a default install folder on any drive</sub></td>
    <td></td>
  </tr>
</table>

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :---: | --- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Focus the search box |
| <kbd>Ctrl</kbd> + <kbd>1</kbd> … <kbd>6</kbd> | Discover · Installed · Update · Disk space · History · Settings |
| <kbd>Ctrl</kbd> + <kbd>Enter</kbd> | Install from the install dialog |
| <kbd>Esc</kbd> | Clear the search or close a dialog |

## 🚀 Quick Start

### Requirements / Kebutuhan
- **Windows 10 (1809+) or Windows 11**, 64-bit.
- **winget (App Installer)** — sudah bawaan Windows 11 dan Windows 10 terbaru. Cek dengan membuka PowerShell lalu ketik `winget --version`. Kalau belum ada, pasang **App Installer** dari Microsoft Store.

### Option 1 — Installer `.msi` (recommended)
1. Download **`Winsta_x.y.z_x64_en-US.msi`** from the [latest release](https://github.com/savoreux/winsta/releases/latest).
2. Jalankan file-nya. Di halaman **Destination Folder**, klik **Change…** bila ingin memasang Winsta di drive lain.
3. Bila muncul **"Windows protected your PC"**, klik **More info → Run anyway**. Installer belum ditandatangani (code signing), jadi Windows belum mengenalinya.
4. Buka **Winsta** dari Start Menu. Saat pertama dibuka, Winsta memindai aplikasi yang sudah terpasang.

> 💡 **Tip:** Some installed apps not showing? Click **Install module** on the Installed page. It adds Microsoft's official **Microsoft.WinGet.Client** module (once, for your account only, no admin needed) so names and IDs are read in full.
>
> Ada aplikasi yang tidak muncul? Klik **Pasang modul** di halaman Terpasang.

### Option 2 — winget *(coming soon)*
```powershell
winget install Savoreux.Winsta
```
Available once the package is accepted into [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs).

### Option 3 — Run from source
Butuh Rust dan Visual Studio Build Tools; Node.js tidak wajib.
```powershell
git clone https://github.com/savoreux/winsta.git
cd winsta
.\jalankan.bat          # open Winsta
.\buat-installer.bat    # build the .msi
```
Details: [DEVELOPMENT.md](DEVELOPMENT.md).

## 🔒 Privacy & Clean Uninstall

**Privacy policy.** This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it. Winsta only connects to the network when you use it:
- **winget** (Microsoft) runs to search, install, update, and uninstall apps.
- **api.github.com** is called when you search or install from GitHub. An optional GitHub token, if you add one in
  Settings, is stored only on your PC.
- **github.com** release files are downloaded when you install or update a GitHub app.

Winsta has **no analytics, no telemetry, no account**, and does not collect personal data.

**Uninstall Winsta.** Open **Windows Settings → Apps → Installed apps → Winsta → Uninstall**. Apps you installed
with Winsta stay installed.

**When Winsta uninstalls an app**, it:
1. creates a Windows restore point first, if you tick the box (nothing is removed if Windows can't make one);
2. runs the app's own uninstaller through winget (or deletes the folder, for portable GitHub apps);
3. rescans Windows — if the app is still there, offers to run the uninstaller with its own window;
4. shows leftover folders, AppData/ProgramData data, shortcuts, and registry keys as a tree. **Deep uninstall**
   deletes everything you leave ticked; **Remove core folder only** keeps data, cache, and the registry.
   System folders, shared folders, and system registry keys (Microsoft, Windows, Classes, Policies…) are never
   touched. Registry keys are exported to `.reg` files in `%LOCALAPPDATA%\Winsta\backup` before they're deleted,
   so you can restore one by double-clicking it.

## 🏗️ Under the Hood

```
┌──────────────── Winsta (Tauri 2 window) ────────────────┐
│  React 19 + TypeScript + Tailwind CSS 4  (dist/)        │
│        │ invoke()                    ▲ progress events  │
│        ▼                             │                  │
│  Rust backend (src-tauri/src)                           │
│   ├─ winget.rs   → winget CLI / Microsoft.WinGet.Client │
│   ├─ github.rs   → download, SHA-256, MSI/Inno/NSIS     │
│   ├─ system.rs   → drives, install folders (registry)   │
│   └─ cleanup.rs  → leftover folders & shortcuts         │
└─────────────────────────────────────────────────────────┘
          │                                   │
     winget sources                 api.github.com / releases
```

1. On launch, Winsta reads installed apps (`winget list`), matches each with its folder in the Windows Uninstall
   registry, then checks for updates (`winget upgrade`).
2. Installs, updates, rollbacks, and uninstalls run one at a time in the **Queue**, with live progress from winget.
3. GitHub apps are tracked by Winsta itself, so they get updates and rollbacks too.

## 🔏 Code Signing

Winsta releases are **not code-signed yet**, so Windows SmartScreen may show "Windows protected your PC" the
first time. Click **More info → Run anyway**. Signing is planned once the project is more widely used.

You can still check that your download is genuine:

- **Built in public:** every release is built from this repository by
  [`.github/workflows/release.yml`](.github/workflows/release.yml) on GitHub Actions, never on a personal machine.
- **Checksums:** each release ships `SHA256SUMS.txt`. In PowerShell, run
  `Get-FileHash .\Winsta_<version>_x64_en-US.msi` and compare the result with the file.
- **winget:** installing with winget checks the installer's SHA-256 automatically.

## 💖 Support This Project

Winsta is free and always will be. If it saves you time, you can support development on Saweria (Indonesia) or
Ko-fi (international):

<a href="https://saweria.co/davidhandy"><img src="https://img.shields.io/badge/♥_Support_on-Saweria-F59E0B?style=for-the-badge&logo=buymeacoffee&logoColor=white" alt="Support on Saweria"></a>
<a href="https://ko-fi.com/savoreux"><img src="https://img.shields.io/badge/Support_on-Ko--fi-29ABE0?style=for-the-badge&logo=kofi&logoColor=white" alt="Support on Ko-fi"></a>

Found a bug or have an idea? [Open an issue](https://github.com/savoreux/winsta/issues). Please follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## 📜 License & Credits

© 2026 Savoreux

Winsta is open-source software licensed under the **[GNU General Public License v3.0](LICENSE)**. You are free to use,
study, change, and share it. If you share a modified version, it must also be GPL-3.0, include its source code, and keep
the Savoreux copyright notice.

- Built on Microsoft's [winget](https://github.com/microsoft/winget-cli), [Tauri](https://tauri.app),
  [React](https://react.dev), and [Tailwind CSS](https://tailwindcss.com) — full list in
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- Built with the help of [Claude](https://claude.ai) by Anthropic.
- Official downloads are only available from this repository's [Releases](https://github.com/savoreux/winsta/releases) page.
