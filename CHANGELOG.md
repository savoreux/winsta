# Changelog

## 0.3.0

### Added
- **Deep uninstall.** After an app's uninstaller finishes, Winsta scans the leftover folders and the registry and
  shows them as a tree: the core folder, data & cache (AppData, ProgramData), shortcuts, and registry keys, each with
  its size or number of values and subkeys. Expand a folder or key to see what's inside, untick anything you want
  to keep, then choose:
  - **Deep uninstall** deletes everything ticked, including cache, data, and registry keys.
  - **Remove core folder only** deletes what's left in the app folder and keeps data, cache, shortcuts, and the
    registry, so settings come back if you reinstall.
  Registry keys are matched by the app's exact name, publisher, or install folder; system keys (Microsoft, Windows,
  Classes, Policies and others) and generic names are never touched. Every key is exported to a `.reg` file in
  `%LOCALAPPDATA%\Winsta\backup` before it is deleted, and `HKLM` keys are deleted only after you allow the
  Windows admin prompt.
- **Create a restore point before uninstalling.** A checkbox in the Uninstall dialog. If Windows can't make one
  (System Protection is off, one was already made in the last 24 hours, or the admin prompt is declined), nothing
  is removed and you can retry without a restore point.
- **Uninstall apps installed outside Winsta.** Apps in "Other apps on this PC" now have an Uninstall button that runs
  their own uninstaller and then offers the same deep uninstall.
- **"New version" window.** When a newer Winsta is out, Winsta shows what changed in it when you open the app, with
  **Update now**, **Remind me later** (asks again after 24 hours), and **Skip this version** (no more prompts for
  that version; it's still in Settings → About).
- **Ko-fi.** Support Winsta on Saweria or Ko-fi, from the title bar and from a new "Support Winsta" section in
  Settings, which also has a Send feedback button.
- After five finished tasks (any mix of installs, updates, rollbacks, uninstalls, and moves), a one-time message asks
  if you'd like to support the project or send feedback. It only appears when the queue is idle, and never again after you close it.

### Changed
- winget and GitHub results now share install status. If PhotoCraft is installed from winget, the matching GitHub
  repository (taken from the winget manifest's links, so forks with the same name aren't affected) shows
  "Installed via winget" instead of "Install", and the other way round.
- The Update button on the Updates page no longer repeats the version number; the new version is shown under the
  app name.

## 0.2.0

### Added
- **Disk space page.** See how big every app is and which drive it's on, largest first, with a card per drive.
  Sizes are counted from each app's folder (read only; links and junctions aren't followed). When drive `C:` runs
  low, Winsta shows how many apps can be moved and how much space that frees. Click a drive in the sidebar to
  jump straight to its apps.
- **Move an app to another drive.** From the Disk space page or the ⋯ menu on Installed. Winsta first checks that
  the same version can still be downloaded, removes the app with its own uninstaller, installs the same version in
  the new folder, and then offers to delete the old folder if anything is left. If the version is no longer
  available, you can move and update in one step. Winsta, winget, system runtimes, and MSIX packages are never moved.
- **Ready-made bundles on Discover:** New PC, Students, Gaming, Developers, Content creators, and Privacy & security.
  Untick what you don't need, pick the default folder or any drive, and the apps are queued one by one.
- **Your own bundles.** Make a bundle from catalog apps, apps installed on your PC ("Add everything installed" picks
  them all at once), or any app you search for in winget or on GitHub, name it, and install it again later in one go.
  Searching ignores spaces, so "film craft" finds FilmCraft. GitHub apps get their latest release with a Windows file.
  Bundles can be edited or deleted.
- Disk space can be sorted by size, by what can be moved, or by name (A–Z). The choice is remembered.

### Fixed
- **GitHub apps uninstalled outside Winsta stayed in the list.** When Winsta scans, it now checks that each GitHub
  app is still registered in Windows (MSI, Inno Setup, NSIS) or that its folder still exists (portable apps), and
  removes the ones that are gone.
- Apps whose version Windows reports as "Unknown" no longer show "vUnknown".
- Several apps recorded in the same folder (for example Adobe apps in one folder) are marked "Shared folder", and the
  folder is counted once in the drive total.
- Visual Studio can't be moved from Winsta; it has to be moved with the Visual Studio Installer.

### Changed
- Keyboard shortcuts: <kbd>Ctrl</kbd>+<kbd>4</kbd> now opens Disk space; History and Settings moved to
  <kbd>Ctrl</kbd>+<kbd>5</kbd> and <kbd>Ctrl</kbd>+<kbd>6</kbd>.

## 0.1.2

### Added
- **81 apps on Discover, up from 26.** Every category now has 7 to 15 apps, including Chrome, Steam, Discord,
  Spotify, Bitwarden, Docker Desktop, Obsidian, and WinRAR. Each package ID was checked against the winget repository.

### Changed
- **Mica effect removed.** The see-through window it needed made dragging Winsta laggy, especially on lower-end
  PCs. The title bar and sidebar now use a solid colour that follows the light or dark theme.
- **New fonts: Inter and DM Mono.** Inter is used for all text and DM Mono for versions, IDs, and hashes. Both are
  built into Winsta, so they look the same on every PC and Winsta no longer contacts Google Fonts. The website
  uses the same fonts, served from the site itself.
- README screenshots updated to the current look.

## 0.1.1

### Fixed
- **Rollback left the newer version installed.** Some apps (for example Audacity 3 and 4) use different
  installers, so installing the older version put it next to the newer one instead of replacing it, and Winsta
  kept treating the app as up to date. Rollback now removes the installed version first, then installs the
  version you picked in the same folder, so only one version remains and the update shows up again. If the
  install fails after the removal, **Try installing again** installs the chosen version without removing anything.
- **Uninstall failed when several versions were installed side by side.** winget refuses a plain uninstall
  in that case; Winsta now removes all versions, and the Installed list shows a "2 versions installed" badge.
- **An older version installed again was treated as the latest.** Installing an older version from the
  Install dialog no longer pins it silently, so its update shows on the Update page. Uninstall also
  removes the winget pin left by an earlier rollback, and pinned apps now show "new version available · pinned".
- **"Custom" location label on apps you never moved.** A rollback or pin copied the location Windows reported
  (for example `C:\Program Files\7-Zip`) into Winsta's records, so it was labelled as a folder you chose.
  "Custom" now only appears for folders picked in the Install dialog.
- **Clearer uninstall errors.** winget's code 0x8A150030 ("uninstall command failed") now explains what to do.
  If a rollback stops because the uninstaller failed, the current version is untouched and you can choose
  **Install over the current version** instead.
- **macOS builds offered as Windows files.** A file like `Openscreen-Mac-x64-2.2.2.zip` showed up as a
  Windows portable .zip; files marked "mac" are now skipped.
- **Every release of some GitHub apps showed the same version.** Tags such as `KytyPS5-2026-11-07-589bd14`
  were read as version "5" (from the app's name). The repo name is now ignored, and date-based tags become
  `2026.11.07.1432` (release date and time), so each release is listed separately and in order.
- **"C:: 231.9 GB free"** for drives without a name now reads "C: 231.9 GB free".
- **GitHub apps listed twice** when winget also recognised them (for example Openscreen). Winsta now matches
  them by name, ignoring version and capitalisation, or by install folder, and shows them once.
- **Apps briefly showed "Latest version" while updates were being checked**, for example right after a
  rollback. The last known results stay on screen during a re-check, and unknown apps show "Checking…".
- Installing an older version from GitHub no longer pins it, the same as winget installs.
- English mode showed three Indonesian lines in Settings.
- "1 apps", "1 repositories" and other singular/plural mistakes in English.
- **Queue output** showed Indonesian lines (for example "Mengunduh … dari GitHub") in English mode.
- **GitHub search** now finds repositories whose name starts with your search: "kyty" also finds KytyPS5.
  Results are ranked by how well the name matches, then by stars, so popular projects are no longer pushed
  out by many unstarred copies with the exact same name.

### Added
- **Winsta checks for its own updates.** When a new release is on GitHub you get a notification, a dot on
  Settings, and an **Update** button that downloads the installer, checks its SHA-256 and installs it.
  Works from 0.1.1 onwards.

- **Restart notice.** When an installer or uninstaller needs Windows to restart to finish, Winsta shows a
  notification and a banner listing the apps waiting for the restart.

### Improved
- Higher-contrast Support button, calmer Discover header, sentence-case badges, progress bars that read
  out their task to screen readers, and a "reduce motion" mode that shows elapsed seconds instead of a
  frozen spinner.
