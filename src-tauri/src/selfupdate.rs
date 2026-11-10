//! Update Winsta sendiri: unduh MSI rilis terbaru dari GitHub, cocokkan SHA-256, lalu pasang
//! setelah Winsta ditutup (installer tidak bisa menimpa file yang sedang dipakai).

use crate::github;
use std::path::Path;
use std::process::{Command, Stdio};

/// Hanya file MSI dari rilis resmi Winsta yang boleh dipasang lewat jalur ini.
pub const RELEASE_PREFIX: &str = "https://github.com/savoreux/winsta/releases/download/";

pub fn url_ok(url: &str) -> bool {
    url.starts_with(RELEASE_PREFIX)
        && url.to_ascii_lowercase().ends_with(".msi")
        && !url[RELEASE_PREFIX.len()..].contains("..")
}

/// Unduh dan periksa installer. Mengembalikan path file MSI yang sudah lolos pemeriksaan hash.
pub fn download(url: &str, size: u64, digest: &str, work: &Path, on_line: &mut dyn FnMut(&str)) -> Result<String, String> {
    if !url_ok(url) {
        return Err("Alamat update tidak dikenal. Unduh Winsta dari github.com/savoreux/winsta.".into());
    }
    let want = github::expected_sha(digest)
        .ok_or("Rilis ini tidak mencatat hash SHA-256, jadi tidak dipasang otomatis. Unduh dari halaman rilis.")?;
    let name = github::safe_file_name(url.rsplit('/').next().unwrap_or("Winsta.msi"));
    let dest = work.join(&name);
    github::download(url, &dest, size, on_line)?;
    on_line("Memeriksa hash SHA-256");
    let got = github::sha256_file(&dest).map_err(|e| e.to_string())?;
    if got != want {
        let _ = std::fs::remove_file(&dest);
        return Err("Hash file tidak cocok dengan yang dicatat GitHub. Update dibatalkan.".into());
    }
    Ok(dest.to_string_lossy().into_owned())
}

/// Tunggu Winsta tertutup, pasang MSI (UAC muncul bila perlu), lalu buka Winsta lagi.
const SCRIPT: &str = r#"
Wait-Process -Id ([int]$env:WINSTA_PID) -Timeout 30 -ErrorAction SilentlyContinue
$p = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"' + $env:WINSTA_MSI + '"'), '/passive', '/norestart') -Wait -PassThru
if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) { Start-Process -FilePath $env:WINSTA_EXE }
"#;

pub fn launch_installer(msi: &str) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", SCRIPT])
        .env("WINSTA_PID", std::process::id().to_string())
        .env("WINSTA_MSI", msi)
        .env("WINSTA_EXE", exe)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000 | 0x0000_0200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    }
    cmd.spawn().map(|_| ()).map_err(|e| format!("Installer tidak bisa dijalankan: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_official_msi() {
        assert!(url_ok("https://github.com/savoreux/winsta/releases/download/v0.1.2/Winsta_0.1.2_x64_en-US.msi"));
        assert!(!url_ok("https://github.com/savoreux/winsta/releases/download/v0.1.2/Winsta.exe"));
        assert!(!url_ok("https://github.com/other/winsta/releases/download/v0.1.2/Winsta.msi"));
        assert!(!url_ok("https://github.com/savoreux/winsta/releases/download/../../x/y.msi"));
        assert!(!url_ok("http://github.com/savoreux/winsta/releases/download/v1/Winsta.msi"));
    }
}
