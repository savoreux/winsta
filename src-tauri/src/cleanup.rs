//! Sisa aplikasi setelah uninstall: folder install, data di AppData/ProgramData, dan shortcut.
//! Hanya std, sehingga bisa diuji di mana saja:
//! `rustc --edition 2021 --test src/cleanup.rs -o cleanup_test && ./cleanup_test`
//!
//! Prinsip keamanan:
//! - Nama dicocokkan secara utuh (setelah versi dan arsitektur dibuang), bukan sekadar "mengandung".
//! - Folder sistem dan folder induk (Program Files, AppData, profil pengguna, akar drive) tidak pernah dihapus.
//! - Penghapusan memeriksa ulang setiap path; daftar dari UI tidak dipercaya begitu saja.

use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default)]
pub struct Bases {
    pub app_data: Option<PathBuf>,
    pub local_app_data: Option<PathBuf>,
    pub program_data: Option<PathBuf>,
    pub program_files: Vec<PathBuf>,
    pub start_menus: Vec<PathBuf>,
    pub desktops: Vec<PathBuf>,
    /// Folder yang tidak boleh dihapus walau cocok (Windows, profil pengguna, dll.).
    pub protected: Vec<PathBuf>,
}

impl Bases {
    pub fn from_env() -> Self {
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
        let app_data = env("APPDATA");
        let local = env("LOCALAPPDATA");
        let program_data = env("PROGRAMDATA");
        let profile = env("USERPROFILE");
        let public = env("PUBLIC");
        let program_files: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"].iter().filter_map(|k| env(k)).collect();
        let start = |b: &Option<PathBuf>| b.as_ref().map(|p| p.join(r"Microsoft\Windows\Start Menu\Programs"));
        let start_menus: Vec<PathBuf> = [start(&app_data), start(&program_data)].into_iter().flatten().collect();
        let desktops: Vec<PathBuf> = [profile.as_ref().map(|p| p.join("Desktop")), public.as_ref().map(|p| p.join("Desktop"))].into_iter().flatten().collect();
        let mut protected: Vec<PathBuf> = [env("SystemRoot"), env("windir"), profile.clone(), public.clone(), local.as_ref().map(|l| l.join("Programs"))]
            .into_iter()
            .flatten()
            .collect();
        protected.extend(app_data.iter().cloned());
        protected.extend(local.iter().cloned());
        protected.extend(program_data.iter().cloned());
        protected.extend(program_files.iter().cloned());
        protected.extend(start_menus.iter().cloned());
        protected.extend(desktops.iter().cloned());
        Self { app_data, local_app_data: local, program_data, program_files, start_menus, desktops, protected }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Leftover {
    pub path: String,
    /// "install" (folder aplikasi), "data" (AppData/ProgramData), "shortcut".
    pub kind: &'static str,
}

/// Kunci pembanding nama: huruf kecil, tanpa tanda kurung, nomor versi, arsitektur, dan tanda baca.
/// "Audacity 3.7.5 (x64)" → "audacity", "Notepad++ (64-bit x64)" → "notepad++", "OBS-Studio" → "obsstudio".
pub fn name_key(s: &str) -> String {
    let mut t = String::new();
    let mut depth = 0;
    for c in s.chars() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1i32).max(0),
            _ if depth == 0 => t.push(c),
            _ => {}
        }
    }
    let t = t.to_lowercase().replace(".lnk", "");
    let words: Vec<String> = t
        .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
        .filter(|w| !w.is_empty())
        .filter(|w| {
            let v = w.trim_start_matches('v');
            let is_version = !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.') && v.chars().any(|c| c.is_ascii_digit()) && (v.contains('.') || w.starts_with('v') || v.len() >= 4);
            let is_arch = ["x64", "x86", "64-bit", "32-bit", "64bit", "32bit", "amd64", "arm64", "win64", "win32"].contains(&w.as_ref());
            !is_version && !is_arch
        })
        .map(|w| w.to_string())
        .collect();
    words.concat().chars().filter(|c| c.is_alphanumeric() || *c == '+').collect()
}

fn same_or_inside(p: &Path, base: &Path) -> bool {
    let lp = p.to_string_lossy().to_lowercase();
    let lb = base.to_string_lossy().to_lowercase();
    lp == lb || lp.starts_with(&format!("{}{}", lb.trim_end_matches(['\\', '/']), std::path::MAIN_SEPARATOR))
        || lp.starts_with(&format!("{}\\", lb.trim_end_matches(['\\', '/'])))
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().trim_end_matches(['\\', '/']).eq_ignore_ascii_case(b.to_string_lossy().trim_end_matches(['\\', '/']))
}

/// Path terlarang: akar drive, folder induk penting, atau sesuatu di atasnya.
pub fn is_protected(p: &Path, bases: &Bases) -> bool {
    if p.parent().is_none() || p.components().count() < 2 {
        return true;
    }
    let s = p.to_string_lossy();
    if s.len() <= 3 {
        return true; // "C:\"
    }
    bases.protected.iter().any(|b| same_path(p, b) || same_or_inside(b, p))
}

fn entries(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default()
}

fn key_of(p: &Path) -> String {
    name_key(&p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())
}

/// Cari sisa aplikasi. `install_path` = lokasi yang diketahui (boleh kosong).
pub fn find_leftovers(name: &str, publisher: &str, install_path: &str, bases: &Bases) -> Vec<Leftover> {
    let key = name_key(name);
    let pkey = name_key(publisher);
    let mut out: Vec<Leftover> = Vec::new();
    let push = |path: PathBuf, kind: &'static str, out: &mut Vec<Leftover>| {
        if path.exists() && !is_protected(&path, bases) && !out.iter().any(|l| same_path(Path::new(&l.path), &path)) {
            out.push(Leftover { path: path.to_string_lossy().to_string(), kind });
        }
    };
    if !install_path.trim().is_empty() {
        // Folder install hanya bila namanya cocok dengan aplikasi (mencegah folder bersama seperti "Common Files").
        let p = PathBuf::from(install_path.trim());
        let k = key_of(&p);
        if k.len() >= 3 && key.len() >= 3 && (k.contains(&key) || key.contains(&k)) {
            push(p, "install", &mut out);
        }
    }
    if key.len() < 3 {
        return out; // nama terlalu pendek untuk dicocokkan dengan aman
    }

    // Folder bernama aplikasi (atau Penerbit\Aplikasi) di lokasi data dan Program Files.
    let mut data_bases: Vec<(&PathBuf, &'static str)> = Vec::new();
    for b in [&bases.app_data, &bases.local_app_data, &bases.program_data].into_iter().flatten() {
        data_bases.push((b, "data"));
    }
    let local_programs = bases.local_app_data.as_ref().map(|l| l.join("Programs"));
    if let Some(lp) = &local_programs {
        data_bases.push((lp, "install"));
    }
    for b in &bases.program_files {
        data_bases.push((b, "install"));
    }
    for (base, kind) in data_bases {
        for e in entries(base) {
            if !e.is_dir() {
                continue;
            }
            let k = key_of(&e);
            if k == key {
                push(e.clone(), kind, &mut out);
            } else if !pkey.is_empty() && pkey.len() >= 3 && k == pkey {
                for sub in entries(&e) {
                    if sub.is_dir() && key_of(&sub) == key {
                        push(sub, kind, &mut out);
                    }
                }
            }
        }
    }

    // Shortcut (.lnk) dan folder Start Menu bernama aplikasi.
    for base in bases.start_menus.iter().chain(bases.desktops.iter()) {
        let mut stack = vec![(base.clone(), 0)];
        while let Some((dir, depth)) = stack.pop() {
            for e in entries(&dir) {
                let k = key_of(&e);
                if e.is_dir() {
                    if k == key {
                        push(e.clone(), "shortcut", &mut out);
                    } else if depth < 1 {
                        stack.push((e, depth + 1));
                    }
                } else if e.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")) && k == key {
                    push(e, "shortcut", &mut out);
                }
            }
        }
    }
    out
}

/// Hapus path yang dipilih, dengan pemeriksaan ulang. Mengembalikan daftar yang gagal beserta alasannya.
pub fn delete_paths(paths: &[String], name: &str, publisher: &str, install_path: &str, bases: &Bases) -> Vec<(String, String)> {
    let allowed = find_leftovers(name, publisher, install_path, bases);
    let mut failed = Vec::new();
    for p in paths {
        let path = Path::new(p);
        if !allowed.iter().any(|l| same_path(Path::new(&l.path), path)) {
            failed.push((p.clone(), "bukan sisa aplikasi ini".to_string()));
            continue;
        }
        let r = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
        if let Err(e) = r {
            failed.push((p.clone(), e.to_string()));
        }
    }
    failed
}


// ---------------------------------------------------------------------------
// Sisa di registry
// ---------------------------------------------------------------------------
//
// Prinsip keamanan registry:
// - Hanya kunci aplikasi itu sendiri: `Software\<Aplikasi>` atau `Software\<Penerbit>\<Aplikasi>`,
//   entri uninstall yang tertinggal, dan App Paths yang menunjuk ke folder aplikasi.
// - Kunci penerbit, `Software`, dan kunci sistem (Microsoft, Classes, Policies, ...) tidak pernah dihapus.
// - Penghapusan memeriksa ulang daftar, mencadangkan setiap kunci ke file .reg, lalu baru menghapus.

pub const SOFTWARE_ROOTS: [&str; 3] = [
    r"HKEY_CURRENT_USER\Software",
    r"HKEY_LOCAL_MACHINE\SOFTWARE",
    r"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node",
];
pub const UNINSTALL_ROOTS: [&str; 3] = [
    r"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
    r"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
];
pub const APP_PATH_ROOTS: [&str; 2] = [
    r"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\App Paths",
    r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
];

/// Nama kunci di bawah `Software` yang tidak pernah dihapus, apa pun nama aplikasinya.
const PROTECTED_KEYS: [&str; 22] = [
    "microsoft", "windows", "classes", "policies", "clients", "registeredapplications", "wow6432node",
    "odbc", "wow64", "appdatalow", "khronos", "intel", "partner", "defaultuserenvironment", "javasoft",
    "mozillaplugins", "netscape", "openssh", "python", "setup", "system", "wbem",
];
/// Nama terlalu umum untuk dicocokkan dengan aman.
const GENERIC_KEYS: [&str; 19] = [
    "app", "apps", "update", "updater", "tools", "common", "shared", "settings", "software", "program",
    "bin", "files", "programfiles", "data", "local", "roaming", "temp", "cache", "launcher",
];

#[derive(Debug, Clone, PartialEq)]
pub struct RegEntry {
    pub parent: String,
    pub child: String,
    pub values: u32,
    pub subkeys: u32,
    pub default: String,
    pub display_name: String,
    pub install_location: String,
    pub subkey_names: Vec<String>,
}

impl RegEntry {
    pub fn path(&self) -> String {
        format!(r"{}\{}", self.parent, self.child)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RegLeftover {
    pub key: String,
    /// "app" (Software\...), "uninstall" (entri uninstall yang tertinggal), "apppath".
    pub kind: &'static str,
    pub values: u32,
    pub subkeys: u32,
    pub subkey_names: Vec<String>,
}

/// Baris dari skrip PowerShell: induk, anak, jumlah nilai, jumlah subkunci, nilai default,
/// DisplayName, InstallLocation, nama subkunci dipisah `|`.
pub fn parse_reg_listing(text: &str) -> Vec<RegEntry> {
    text.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.trim_end_matches('\r').split('\t').collect();
            if f.len() < 4 || f[1].is_empty() {
                return None;
            }
            let get = |i: usize| f.get(i).map(|s| s.trim().to_string()).unwrap_or_default();
            Some(RegEntry {
                parent: get(0),
                child: get(1),
                values: get(2).parse().unwrap_or(0),
                subkeys: get(3).parse().unwrap_or(0),
                default: get(4).trim_matches('"').to_string(),
                display_name: get(5),
                install_location: get(6).trim_matches('"').to_string(),
                subkey_names: get(7).split('|').filter(|s| !s.is_empty()).map(String::from).collect(),
            })
        })
        .collect()
}

/// Kunci nama yang dianggap aplikasi ini: nama aplikasi, nama folder install, dan nama tanpa awalan penerbit.
pub fn app_keys(name: &str, publisher: &str, install_path: &str) -> Vec<String> {
    let pkey = name_key(publisher);
    let mut keys = vec![name_key(name)];
    let folder = Path::new(install_path.trim()).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    keys.push(name_key(&folder));
    let base = keys[0].clone();
    if pkey.len() >= 3 && base.starts_with(&pkey) && base.len() >= pkey.len() + 3 {
        keys.push(base[pkey.len()..].to_string());
    }
    keys.retain(|k| k.len() >= 3 && !GENERIC_KEYS.contains(&k.as_str()) && !PROTECTED_KEYS.contains(&k.as_str()));
    keys.sort();
    keys.dedup();
    keys
}

fn protected_key(child: &str) -> bool {
    PROTECTED_KEYS.contains(&name_key(child).as_str()) || PROTECTED_KEYS.contains(&child.to_lowercase().as_str())
}

/// Kunci penerbit yang perlu dibuka di langkah kedua (`Software\<Penerbit>`).
pub fn publisher_keys(listing: &[RegEntry], publisher: &str) -> Vec<String> {
    let pkey = name_key(publisher);
    if pkey.len() < 3 {
        return vec![];
    }
    listing
        .iter()
        .filter(|e| SOFTWARE_ROOTS.contains(&e.parent.as_str()) && name_key(&e.child) == pkey && !protected_key(&e.child))
        .map(|e| e.path())
        .collect()
}

/// Pilih sisa registry dari daftar langkah pertama (akar) dan kedua (isi kunci penerbit).
pub fn match_registry(name: &str, publisher: &str, install_path: &str, roots: &[RegEntry], under_publisher: &[RegEntry]) -> Vec<RegLeftover> {
    let keys = app_keys(name, publisher, install_path);
    let mut out: Vec<RegLeftover> = Vec::new();
    if keys.is_empty() {
        return out;
    }
    let mut push = |e: &RegEntry, kind: &'static str| {
        let key = e.path();
        if !out.iter().any(|o| o.key.eq_ignore_ascii_case(&key)) {
            out.push(RegLeftover { key, kind, values: e.values, subkeys: e.subkeys, subkey_names: e.subkey_names.clone() });
        }
    };
    let install = install_path.trim().trim_end_matches(['\\', '/']).to_lowercase();
    for e in roots {
        let parent = e.parent.as_str();
        if SOFTWARE_ROOTS.contains(&parent) {
            if !protected_key(&e.child) && keys.contains(&name_key(&e.child)) {
                push(e, "app");
            }
        } else if UNINSTALL_ROOTS.contains(&parent) {
            let by_name = !e.display_name.is_empty() && keys.contains(&name_key(&e.display_name));
            let loc = e.install_location.trim_end_matches(['\\', '/']).to_lowercase();
            let by_path = install.len() > 3 && !loc.is_empty() && loc == install;
            if by_name || by_path {
                push(e, "uninstall");
            }
        } else if APP_PATH_ROOTS.contains(&parent) {
            let target = e.default.to_lowercase();
            if install.len() > 3 && target.starts_with(&format!("{install}\\")) {
                push(e, "apppath");
            }
        }
    }
    for e in under_publisher {
        if !protected_key(&e.child) && keys.contains(&name_key(&e.child)) {
            push(e, "app");
        }
    }
    out
}

/// Skrip PowerShell yang mendaftar isi beberapa kunci registry (hanya membaca).
pub fn reg_listing_script(parents: &[String]) -> String {
    let list = parents.iter().map(|p| format!("'{}'", p.replace('\'', "''"))).collect::<Vec<_>>().join(",");
    format!(
        r#"$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
function C($v) {{ if ($null -eq $v) {{ '' }} else {{ ([string]$v) -replace "[`t`r`n]", ' ' }} }}
foreach ($root in @({list})) {{
  $k = Get-Item -LiteralPath ("Registry::" + $root)
  if (-not $k) {{ continue }}
  foreach ($name in $k.GetSubKeyNames()) {{
    $c = $k.OpenSubKey($name)
    if (-not $c) {{ continue }}
    $subs = ($c.GetSubKeyNames() | Select-Object -First 12) -join '|'
    "$root`t$name`t$($c.ValueCount)`t$($c.SubKeyCount)`t$(C $c.GetValue(''))`t$(C $c.GetValue('DisplayName'))`t$(C $c.GetValue('InstallLocation'))`t$(C $subs)"
    $c.Close()
  }}
}}"#
    )
}

fn run_powershell(script: &str) -> Result<String, String> {
    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| format!("PowerShell tidak bisa dijalankan: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Cari sisa registry aplikasi (hanya membaca, tanpa izin admin).
pub fn find_registry_leftovers(name: &str, publisher: &str, install_path: &str) -> Result<Vec<RegLeftover>, String> {
    let mut parents: Vec<String> = SOFTWARE_ROOTS.iter().map(|s| s.to_string()).collect();
    parents.extend(UNINSTALL_ROOTS.iter().map(|s| s.to_string()));
    parents.extend(APP_PATH_ROOTS.iter().map(|s| s.to_string()));
    let roots = parse_reg_listing(&run_powershell(&reg_listing_script(&parents))?);
    let pubs = publisher_keys(&roots, publisher);
    let under = if pubs.is_empty() { vec![] } else { parse_reg_listing(&run_powershell(&reg_listing_script(&pubs))?) };
    Ok(match_registry(name, publisher, install_path, &roots, &under))
}

fn reg_exe(args: &[&str]) -> bool {
    let mut cmd = std::process::Command::new("reg");
    cmd.args(args).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

/// Nama file yang aman dari nama aplikasi.
pub fn safe_file_name(s: &str) -> String {
    let t: String = s.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let t = t.trim_matches('-').to_string();
    if t.is_empty() { "app".into() } else { t.chars().take(40).collect() }
}

/// Hapus kunci registry yang dipilih. Setiap kunci diperiksa ulang, dicadangkan ke file .reg di
/// `backup_dir`, lalu dihapus. Kunci HKLM dihapus lewat satu jendela izin admin (UAC).
/// Mengembalikan (gagal beserta alasannya, folder cadangan).
pub fn delete_registry(keys: &[String], name: &str, publisher: &str, install_path: &str, backup_dir: &Path) -> Result<(Vec<(String, String)>, String), String> {
    let allowed = find_registry_leftovers(name, publisher, install_path)?;
    let mut failed: Vec<(String, String)> = Vec::new();
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let dir = backup_dir.join(format!("{}-{}", safe_file_name(name), stamp));
    fs::create_dir_all(&dir).map_err(|e| format!("Folder cadangan tidak bisa dibuat: {e}"))?;
    let mut machine: Vec<String> = Vec::new();
    for (i, key) in keys.iter().enumerate() {
        if !allowed.iter().any(|a| a.key.eq_ignore_ascii_case(key)) {
            failed.push((key.clone(), "bukan sisa aplikasi ini".into()));
            continue;
        }
        let file = dir.join(format!("{:02}.reg", i + 1));
        if !reg_exe(&["export", key, &file.to_string_lossy(), "/y"]) {
            failed.push((key.clone(), "tidak bisa dicadangkan, jadi tidak dihapus".into()));
            continue;
        }
        if key.to_uppercase().starts_with("HKEY_LOCAL_MACHINE") {
            machine.push(key.clone());
        } else if !reg_exe(&["delete", key, "/f"]) {
            failed.push((key.clone(), "gagal dihapus".into()));
        }
    }
    if !machine.is_empty() {
        let lines: Vec<String> = machine.iter().map(|k| format!("reg delete \"{}\" /f", k.replace('"', ""))).collect();
        let script = dir.join("hapus-hklm.cmd");
        fs::write(&script, format!("@echo off\r\n{}\r\n", lines.join("\r\n"))).map_err(|e| e.to_string())?;
        let ps = format!(
            "try {{ Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','\"{}\"' -Verb RunAs -WindowStyle Hidden -Wait }} catch {{ exit 1 }}",
            script.to_string_lossy().replace('\'', "''")
        );
        let _ = run_powershell(&ps);
        for k in &machine {
            if reg_exe(&["query", k]) {
                failed.push((k.clone(), "butuh izin admin (ditolak atau gagal)".into()));
            }
        }
    }
    Ok((failed, dir.to_string_lossy().to_string()))
}

/// Hasil membuat restore point.
pub fn restore_point_script(description: &str, result_file: &Path) -> String {
    format!(
        r#"$ErrorActionPreference = 'Stop'
$r = @{{ status = 'error'; message = '' }}
try {{
  $before = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
  Checkpoint-Computer -Description '{desc}' -RestorePointType 'APPLICATION_UNINSTALL' -WarningVariable w -WarningAction SilentlyContinue
  $after = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
  if ($after -gt $before) {{ $r.status = 'created' }}
  elseif ($w) {{ $r.status = 'limited'; $r.message = ($w | Out-String).Trim() }}
  else {{ $r.status = 'created' }}
}} catch {{
  $m = $_.Exception.Message
  if ($m -match 'disabled|dinonaktifkan|0x80042306|service cannot be started') {{ $r.status = 'disabled' }}
  $r.message = $m
}}
$r | ConvertTo-Json -Compress | Set-Content -LiteralPath '{file}' -Encoding UTF8"#,
        desc = description.replace('\'', "''").chars().take(60).collect::<String>(),
        file = result_file.to_string_lossy().replace('\'', "''"),
    )
}

/// Buat restore point Windows (butuh izin admin; Windows menampilkan UAC).
/// Hasil: "created", "limited" (sudah ada yang dibuat dalam 24 jam terakhir), "disabled"
/// (perlindungan sistem mati), "canceled" (izin admin ditolak), atau "error: <pesan>".
pub fn create_restore_point(description: &str) -> Result<String, String> {
    let work = std::env::temp_dir().join("Winsta");
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let script_file = work.join("restore-point.ps1");
    let result_file = work.join("restore-point.json");
    let _ = fs::remove_file(&result_file);
    // BOM UTF-8 agar PowerShell 5 membaca deskripsi non-ASCII dengan benar.
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(restore_point_script(description, &result_file).as_bytes());
    fs::write(&script_file, bytes).map_err(|e| e.to_string())?;
    let launcher = format!(
        "try {{ $p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"{}\"' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit 0 }} catch {{ Write-Output 'CANCELED' }}",
        script_file.to_string_lossy().replace('\'', "''")
    );
    let out = run_powershell(&launcher)?;
    if out.contains("CANCELED") {
        return Ok("canceled".into());
    }
    let text = fs::read_to_string(&result_file).unwrap_or_default();
    let text = text.trim_start_matches('\u{feff}');
    let status = text.split("\"status\":\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("");
    let message = text.split("\"message\":\"").nth(1).and_then(|r| r.split("\"}").next()).unwrap_or("").replace("\\r\\n", " ");
    Ok(match status {
        "created" | "limited" | "disabled" => status.to_string(),
        _ if text.is_empty() => "canceled".to_string(),
        _ => format!("error: {message}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(parent: &str, child: &str) -> RegEntry {
        RegEntry { parent: parent.into(), child: child.into(), values: 2, subkeys: 1, default: String::new(), display_name: String::new(), install_location: String::new(), subkey_names: vec!["Settings".into()] }
    }

    #[test]
    fn registry_matches_only_app_keys() {
        let hkcu = SOFTWARE_ROOTS[0];
        let hklm = SOFTWARE_ROOTS[1];
        let un = UNINSTALL_ROOTS[1];
        let ap = APP_PATH_ROOTS[1];
        let mut orphan = entry(un, "{GUID-1}");
        orphan.display_name = "Audacity 3.7.5".into();
        let mut other = entry(un, "{GUID-2}");
        other.display_name = "Audacity Nightly".into();
        let mut by_loc = entry(un, "Something");
        by_loc.install_location = r"D:\Apps\Audacity\".into();
        let mut app_path = entry(ap, "audacity.exe");
        app_path.default = r"D:\Apps\Audacity\audacity.exe".into();
        let mut foreign_path = entry(ap, "notepad.exe");
        foreign_path.default = r"C:\Windows\notepad.exe".into();
        let roots = vec![
            entry(hkcu, "Audacity"),
            entry(hkcu, "Audacity Nightly"),
            entry(hkcu, "Microsoft"),
            entry(hklm, "Muse Group"),
            entry(hklm, "Classes"),
            orphan, other, by_loc, app_path, foreign_path,
        ];
        assert_eq!(publisher_keys(&roots, "Muse Group"), vec![format!(r"{hklm}\Muse Group")]);
        let under = vec![entry(&format!(r"{hklm}\Muse Group"), "Audacity"), entry(&format!(r"{hklm}\Muse Group"), "MuseScore")];
        let found = match_registry("Audacity", "Muse Group", r"D:\Apps\Audacity", &roots, &under);
        let keys: Vec<String> = found.iter().map(|f| f.key.clone()).collect();
        assert!(keys.contains(&format!(r"{hkcu}\Audacity")), "{keys:?}");
        assert!(keys.contains(&format!(r"{un}\{{GUID-1}}")));
        assert!(keys.contains(&format!(r"{un}\Something")), "entri uninstall dengan InstallLocation sama");
        assert!(keys.contains(&format!(r"{ap}\audacity.exe")));
        assert!(keys.contains(&format!(r"{hklm}\Muse Group\Audacity")));
        assert!(!keys.iter().any(|k| k.contains("Nightly") || k.contains("MuseScore") || k.ends_with("Microsoft") || k.ends_with("Classes") || k.ends_with("notepad.exe") || k.ends_with(r"\Muse Group")), "{keys:?}");
        assert_eq!(found.iter().find(|f| f.kind == "apppath").map(|f| f.values), Some(2));
    }

    #[test]
    fn registry_refuses_generic_or_system_names() {
        let hkcu = SOFTWARE_ROOTS[0];
        let roots = vec![entry(hkcu, "Microsoft"), entry(hkcu, "Classes"), entry(hkcu, "App"), entry(hkcu, "Updater")];
        assert!(match_registry("Microsoft", "Microsoft", "", &roots, &[]).is_empty());
        assert!(match_registry("App", "", "", &roots, &[]).is_empty());
        assert!(match_registry("Updater", "", "", &roots, &[]).is_empty());
        assert!(app_keys("CPUID CPU-Z", "CPUID", r"C:\Program Files\CPUID\CPU-Z").contains(&"cpuz".to_string()));
    }

    #[test]
    fn parses_powershell_listing() {
        let t = "HKEY_CURRENT_USER\\Software\tAudacity\t3\t2\t\t\t\tPrefs|Recent\r\nbad line\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\tobs64.exe\t2\t0\t\"D:\\Apps\\OBS\\bin\\obs64.exe\"\t\t\t\n";
        let e = parse_reg_listing(t);
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].subkey_names, vec!["Prefs", "Recent"]);
        assert_eq!(e[0].values, 3);
        assert_eq!(e[1].default, r"D:\Apps\OBS\bin\obs64.exe");
        assert_eq!(safe_file_name("Notepad++ 8.6 (x64)"), "Notepad---8-6--x64");
        assert!(reg_listing_script(&["HKEY_CURRENT_USER\\Software\\O'Brien".into()]).contains("'HKEY_CURRENT_USER\\Software\\O''Brien'"));
    }

    #[test]
    fn name_keys_ignore_versions_and_arch() {
        assert_eq!(name_key("Audacity 3.7.5 (x64)"), "audacity");
        assert_eq!(name_key("Audacity"), "audacity");
        assert_eq!(name_key("Notepad++ (64-bit x64)"), "notepad++");
        assert_eq!(name_key("OBS-Studio"), name_key("OBS Studio"));
        assert_eq!(name_key("7-Zip 24.09 (x64)"), "7zip");
        assert_eq!(name_key("iPhone Link v1.2.0.lnk"), "iphonelink");
        assert_ne!(name_key("Audacity"), name_key("Audacity Nightly"));
        assert_eq!(name_key("Cinema 4D 2025"), "cinema4d", "tahun 4 digit dianggap versi");
    }

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("winsta-clean-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn finds_only_matching_leftovers_and_deletes_safely() {
        let root = tmp();
        let mk = |p: &str| {
            let p = root.join(p);
            fs::create_dir_all(&p).unwrap();
            p
        };
        let roaming = mk("Users/a/AppData/Roaming");
        let local = mk("Users/a/AppData/Local");
        let pdata = mk("ProgramData");
        let pf = mk("Program Files");
        let start = mk("Users/a/AppData/Roaming/Microsoft/Windows/Start Menu/Programs");
        let desktop = mk("Users/a/Desktop");
        let install = mk("Apps/Audacity");
        fs::write(install.join("Audacity.exe"), b"x").unwrap();
        mk("Users/a/AppData/Roaming/audacity");
        mk("Users/a/AppData/Local/Audacity Nightly"); // aplikasi lain: jangan disentuh
        mk("Users/a/AppData/Local/Programs/Audacity");
        mk("ProgramData/Muse Group/Audacity");
        mk("ProgramData/Muse Group/MuseScore");
        mk("Program Files/Audacity 3.7");
        fs::write(start.join("Audacity.lnk"), b"").unwrap();
        fs::write(start.join("Audacity Nightly.lnk"), b"").unwrap();
        mk("Users/a/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Audacity");
        fs::write(desktop.join("Audacity 3.7.5.lnk"), b"").unwrap();

        let bases = Bases {
            app_data: Some(roaming.clone()),
            local_app_data: Some(local.clone()),
            program_data: Some(pdata.clone()),
            program_files: vec![pf.clone()],
            start_menus: vec![start.clone()],
            desktops: vec![desktop.clone()],
            protected: vec![roaming.clone(), local.clone(), pdata.clone(), pf.clone(), start.clone(), desktop.clone(), root.join("Users/a"), local.join("Programs")],
        };
        let found = find_leftovers("Audacity", "Muse Group", &install.to_string_lossy(), &bases);
        let names: Vec<String> = found.iter().map(|l| l.path.replace(&root.to_string_lossy().to_string(), "")).collect();
        assert!(names.iter().any(|n| n.ends_with("Apps/Audacity")), "folder install: {names:?}");
        assert!(names.iter().any(|n| n.ends_with("Roaming/audacity")));
        assert!(names.iter().any(|n| n.ends_with("Local/Programs/Audacity")));
        assert!(names.iter().any(|n| n.ends_with("Muse Group/Audacity")));
        assert!(names.iter().any(|n| n.ends_with("Program Files/Audacity 3.7")));
        assert!(names.iter().any(|n| n.ends_with("Programs/Audacity.lnk")));
        assert!(names.iter().any(|n| n.ends_with("Desktop/Audacity 3.7.5.lnk")));
        assert!(!names.iter().any(|n| n.contains("Nightly") || n.contains("MuseScore")), "aplikasi lain tidak ikut: {names:?}");
        assert!(!names.iter().any(|n| n.ends_with("ProgramData/Muse Group")), "folder penerbit tidak dihapus");

        // Folder induk dan path asing ditolak walau dikirim.
        let mut req: Vec<String> = found.iter().map(|l| l.path.clone()).collect();
        req.push(roaming.to_string_lossy().to_string());
        req.push(root.join("Users/a/AppData/Local/Audacity Nightly").to_string_lossy().to_string());
        let failed = delete_paths(&req, "Audacity", "Muse Group", &install.to_string_lossy(), &bases);
        assert_eq!(failed.len(), 2, "{failed:?}");
        assert!(!install.exists() && !start.join("Audacity.lnk").exists() && !desktop.join("Audacity 3.7.5.lnk").exists());
        assert!(roaming.exists() && local.join("Audacity Nightly").exists() && start.join("Audacity Nightly.lnk").exists());
        assert!(pdata.join("Muse Group/MuseScore").exists());

        // Folder install yang namanya tidak cocok (folder bersama) tidak ditawarkan.
        let shared = root.join("Program Files/Common Files/Vendor");
        fs::create_dir_all(&shared).unwrap();
        assert!(find_leftovers("CPUID CPU-Z 2.15", "CPUID", &shared.to_string_lossy(), &bases).iter().all(|l| l.kind != "install"));
        let cpuz = root.join("Program Files/CPUID/CPU-Z");
        fs::create_dir_all(&cpuz).unwrap();
        assert!(find_leftovers("CPUID CPU-Z 2.15", "CPUID", &cpuz.to_string_lossy(), &bases).iter().any(|l| l.kind == "install"));

        // Akar drive dan folder terlindung.
        assert!(is_protected(Path::new("C:\\"), &bases) || is_protected(Path::new("/"), &bases));
        assert!(is_protected(&roaming, &bases));
        assert!(is_protected(&root.join("Users"), &bases), "folder di atas folder terlindung");
        let _ = fs::remove_dir_all(&root);
    }
}
