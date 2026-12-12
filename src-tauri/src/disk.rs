//! Ukuran folder aplikasi untuk halaman Ruang disk.
//! Hanya std, sehingga bisa diuji di mana saja:
//! `rustc --edition 2021 --test src/disk.rs -o disk_test && ./disk_test`
//!
//! Prinsip:
//! - Hanya membaca (metadata), tidak pernah mengubah apa pun.
//! - Symlink dan junction tidak diikuti, jadi satu folder tidak terhitung dua kali dan tidak
//!   ada perulangan tanpa akhir.
//! - Folder induk (akar drive, Program Files, AppData, profil pengguna) tidak dihitung: itu
//!   berarti lokasi aplikasi tercatat salah, dan hasilnya akan menyesatkan.

use std::fs;
use std::path::{Path, PathBuf};

/// Batas jumlah file dan folder yang dibaca per aplikasi, agar folder raksasa tidak membuat
/// Winsta menunggu terlalu lama. Hasilnya ditandai `complete = false` bila tercapai.
pub const MAX_ENTRIES: usize = 400_000;

#[derive(Debug, Clone, PartialEq)]
pub struct FolderSize {
    pub path: String,
    /// `None` bila folder tidak ada atau tidak boleh dihitung.
    pub bytes: Option<u64>,
    pub files: u64,
    /// `false` bila sebagian isi tidak terbaca (akses ditolak) atau batas tercapai.
    pub complete: bool,
}

fn is_link(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    false
}

/// Jumlahkan ukuran semua file di bawah `root` tanpa mengikuti link.
pub fn folder_size(root: &Path, max_entries: usize) -> (u64, u64, bool) {
    let mut bytes = 0u64;
    let mut files = 0u64;
    let mut complete = true;
    let mut seen = 0usize;
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let rd = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(_) => {
                complete = false;
                continue;
            }
        };
        for entry in rd {
            let Ok(entry) = entry else {
                complete = false;
                continue;
            };
            seen += 1;
            if seen > max_entries {
                return (bytes, files, false);
            }
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                complete = false;
                continue;
            };
            if is_link(&meta) {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                bytes += meta.len();
                files += 1;
            }
        }
    }
    (bytes, files, complete)
}

/// Ukur satu lokasi aplikasi. `protected` menentukan folder yang terlalu umum untuk dihitung.
pub fn measure(path: &str, protected: &dyn Fn(&Path) -> bool, max_entries: usize) -> FolderSize {
    let clean = path.trim().trim_matches('"').trim_end_matches(['\\', '/']).to_string();
    let none = |p: String| FolderSize { path: p, bytes: None, files: 0, complete: false };
    if clean.is_empty() {
        return none(path.to_string());
    }
    let p = Path::new(&clean);
    if protected(p) {
        return none(path.to_string());
    }
    match fs::symlink_metadata(p) {
        Ok(m) if m.is_dir() && !is_link(&m) => {
            let (bytes, files, complete) = folder_size(p, max_entries);
            FolderSize { path: path.to_string(), bytes: Some(bytes), files, complete }
        }
        _ => none(path.to_string()),
    }
}

/// Ukur beberapa lokasi sekaligus, paralel (maks. 4 thread: disk HDD tidak suka lebih).
pub fn measure_all(paths: &[String], protected: &(dyn Fn(&Path) -> bool + Sync), max_entries: usize) -> Vec<FolderSize> {
    let mut out: Vec<Option<FolderSize>> = vec![None; paths.len()];
    let threads = paths.len().clamp(1, 4);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let results = std::sync::Mutex::new(&mut out);
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if i >= paths.len() {
                    break;
                }
                let r = measure(&paths[i], protected, max_entries);
                if let Ok(mut v) = results.lock() {
                    v[i] = Some(r);
                }
            });
        }
    });
    out.into_iter()
        .zip(paths)
        .map(|(r, p)| r.unwrap_or(FolderSize { path: p.clone(), bytes: None, files: 0, complete: false }))
        .collect()
}

/// Satu isi folder untuk pohon file di dialog deep uninstall.
#[derive(Debug, Clone, PartialEq)]
pub struct TreeChild {
    pub name: String,
    pub is_dir: bool,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TreeNode {
    pub path: String,
    pub is_dir: bool,
    pub bytes: u64,
    pub files: u64,
    /// Isi langsung folder (terbesar dulu), paling banyak `max_children`.
    pub children: Vec<TreeChild>,
    /// Jumlah isi yang tidak ditampilkan.
    pub more: usize,
}

/// Ringkas isi beberapa path: ukuran total dan isi langsungnya. Tidak mengikuti link.
pub fn tree(paths: &[String], max_children: usize) -> Vec<TreeNode> {
    paths
        .iter()
        .map(|p| {
            let path = Path::new(p);
            let meta = fs::symlink_metadata(path);
            match meta {
                Ok(m) if m.is_dir() && !is_link(&m) => {
                    let mut children: Vec<TreeChild> = fs::read_dir(path)
                        .map(|rd| {
                            rd.flatten()
                                .filter_map(|e| {
                                    let m = fs::symlink_metadata(e.path()).ok()?;
                                    if is_link(&m) {
                                        return None;
                                    }
                                    let bytes = if m.is_dir() { folder_size(&e.path(), MAX_ENTRIES / 8).0 } else { m.len() };
                                    Some(TreeChild { name: e.file_name().to_string_lossy().to_string(), is_dir: m.is_dir(), bytes })
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    children.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.name.cmp(&b.name)));
                    let (bytes, files, _) = folder_size(path, MAX_ENTRIES);
                    let more = children.len().saturating_sub(max_children);
                    children.truncate(max_children);
                    TreeNode { path: p.clone(), is_dir: true, bytes, files, children, more }
                }
                Ok(m) => TreeNode { path: p.clone(), is_dir: false, bytes: m.len(), files: 1, children: vec![], more: 0 },
                Err(_) => TreeNode { path: p.clone(), is_dir: false, bytes: 0, files: 0, children: vec![], more: 0 },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("winsta_disk_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn tree_lists_largest_children_first() {
        let d = tmp("tree");
        fs::write(d.join("small.txt"), vec![0u8; 10]).unwrap();
        fs::create_dir_all(d.join("big")).unwrap();
        fs::write(d.join("big/x.bin"), vec![0u8; 900]).unwrap();
        fs::write(d.join("mid.bin"), vec![0u8; 100]).unwrap();
        let t = tree(&[d.to_string_lossy().to_string()], 2);
        assert_eq!(t[0].bytes, 1010);
        assert_eq!(t[0].children.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["big", "mid.bin"]);
        assert!(t[0].children[0].is_dir);
        assert_eq!(t[0].more, 1);
        let f = tree(&[d.join("small.txt").to_string_lossy().to_string()], 5);
        assert!(!f[0].is_dir && f[0].bytes == 10);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sums_nested_files() {
        let d = tmp("sum");
        fs::write(d.join("a.bin"), vec![0u8; 1000]).unwrap();
        fs::create_dir_all(d.join("sub/deeper")).unwrap();
        fs::write(d.join("sub/b.bin"), vec![0u8; 500]).unwrap();
        fs::write(d.join("sub/deeper/c.bin"), vec![0u8; 24]).unwrap();
        let r = measure(d.to_str().unwrap(), &|_| false, MAX_ENTRIES);
        assert_eq!(r.bytes, Some(1524));
        assert_eq!(r.files, 3);
        assert!(r.complete);
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_links() {
        let d = tmp("link");
        let other = tmp("link_target");
        fs::write(other.join("big.bin"), vec![0u8; 5000]).unwrap();
        fs::write(d.join("own.bin"), vec![0u8; 10]).unwrap();
        std::os::unix::fs::symlink(&other, d.join("linked")).unwrap();
        std::os::unix::fs::symlink(&d, d.join("loop")).unwrap();
        let r = measure(d.to_str().unwrap(), &|_| false, MAX_ENTRIES);
        assert_eq!(r.bytes, Some(10), "folder lewat link tidak ikut dihitung");
        let _ = fs::remove_dir_all(&d);
        let _ = fs::remove_dir_all(&other);
    }

    #[test]
    fn skips_missing_protected_and_empty_paths() {
        let d = tmp("prot");
        assert_eq!(measure("", &|_| false, MAX_ENTRIES).bytes, None);
        assert_eq!(measure(d.join("nope").to_str().unwrap(), &|_| false, MAX_ENTRIES).bytes, None);
        assert_eq!(measure(d.to_str().unwrap(), &|_| true, MAX_ENTRIES).bytes, None, "folder induk tidak dihitung");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn stops_at_entry_limit() {
        let d = tmp("limit");
        for i in 0..20 {
            fs::write(d.join(format!("{i}.txt")), b"x").unwrap();
        }
        let r = measure(d.to_str().unwrap(), &|_| false, 5);
        assert!(!r.complete);
        assert!(r.files <= 5);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn measures_many_in_order() {
        let a = tmp("many_a");
        let b = tmp("many_b");
        fs::write(a.join("x"), vec![0u8; 7]).unwrap();
        fs::write(b.join("y"), vec![0u8; 9]).unwrap();
        let paths = vec![a.to_string_lossy().to_string(), String::new(), b.to_string_lossy().to_string()];
        let r = measure_all(&paths, &|_| false, MAX_ENTRIES);
        assert_eq!(r.iter().map(|x| x.bytes).collect::<Vec<_>>(), vec![Some(7), None, Some(9)]);
        assert_eq!(r[2].path, paths[2]);
        let _ = fs::remove_dir_all(&a);
        let _ = fs::remove_dir_all(&b);
    }
}
