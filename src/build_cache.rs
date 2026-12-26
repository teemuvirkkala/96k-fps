//! Host-only successful map output cache. OUT_DIR survives Cargo build-script
//! reruns; all inputs are read again before a hit can be used.
use std::fs;
use std::path::{Path, PathBuf};

const SCHEMA: &str = "map-cache-v1";
const EXTENSIONS: [&str; 6] = ["graph", "objects", "decor", "txt", "parts", "records"];

#[derive(Clone, Copy)]
struct Digest(u128);

impl Digest {
    fn new() -> Self { Self(0x6c62272e07bb014262b821756295c58d) }
    fn add(&mut self, data: &[u8]) {
        for b in (data.len() as u64).to_le_bytes().into_iter().chain(data.iter().copied()) {
            self.0 = (self.0 ^ b as u128).wrapping_mul(0x1000000000000000000013b);
        }
    }
    fn file(&mut self, path: &Path) {
        self.add(path.to_string_lossy().as_bytes());
        self.add(&fs::read(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())));
    }
    fn hex(self) -> String { format!("{:032x}", self.0) }
}

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() { files(&path, out); }
        else { out.push(path); }
    }
}

pub struct MapCache {
    root: PathBuf,
    common: Digest,
    enabled: bool,
}

impl MapCache {
    /// `maps` is the folder of the maps. Enemies and meshes are beside it, if there are any.
    pub fn new(out: &Path, weapons: &[u8], maps: &Path) -> Self {
        println!("cargo:rerun-if-env-changed=MAP_CACHE");
        println!("cargo:rerun-if-env-changed=MAP_BENCH");
        println!("cargo:rerun-if-changed=src/build_cache.rs");
        println!("cargo:rerun-if-changed=src/modules/collision/limits.rs");
        let mut common = Digest::new();
        common.add(SCHEMA.as_bytes());
        common.add(weapons);
        // The build script and all host Rust it includes determine lowering,
        // movement and validation. Cargo also tracks these via build.rs.
        for name in ["build.rs", "rooms.rs"] {
            common.file(Path::new(name));
        }
        let mut source = Vec::new();
        files(Path::new("src"), &mut source);
        files(Path::new("recipes/src"), &mut source);
        source.sort();
        for path in source.into_iter().filter(|p| p.extension().is_some_and(|x| x == "rs")) {
            common.file(&path);
        }
        // Catalog loading checks every shared document before a cached map is
        // considered. Other top-level map JSON is deliberately excluded.
        let mut assets = Vec::new();
        files(maps, &mut assets);
        for dir in ["enemies", "meshes"].map(|kind| maps.with_file_name(kind)) {
            if dir.is_dir() { files(&dir, &mut assets); }
        }
        assets.sort();
        for path in assets {
            if path.parent() != Some(maps) || path.file_name().is_some_and(|x| x == "catalog.json") {
                common.file(&path);
            }
        }
        let rustc = std::env::var("RUSTC").unwrap_or_else(|_| "rustc".into());
        let version = std::process::Command::new(rustc).arg("-vV").output().expect("rustc version");
        common.add(&version.stdout);
        let mut env: Vec<_> = std::env::vars().filter(|(k, _)| {
            k.starts_with("CARGO_FEATURE_") || k.starts_with("CARGO_CFG_") || k.starts_with("CARGO_PROFILE_")
                || matches!(k.as_str(), "RUSTFLAGS" | "CARGO_ENCODED_RUSTFLAGS" | "TARGET" | "HOST")
        }).collect();
        env.sort();
        for (k, v) in env { common.add(k.as_bytes()); common.add(v.as_bytes()); }
        Self { root: out.join(SCHEMA), common, enabled: std::env::var("MAP_CACHE").as_deref() != Ok("0") }
    }

    /// The key of a map written in `source` and in the files it extends.
    pub fn key(&self, source: &str, bases: &[String]) -> String {
        let mut digest = self.common;
        for file in bases.iter().map(String::as_str).chain([source]) {
            digest.file(Path::new(file));
        }
        digest.hex()
    }

    fn entry(&self, id: &str, key: &str) -> PathBuf { self.root.join(format!("{id}-{key}")) }

    pub fn restore(&self, id: &str, key: &str, out: &Path) -> bool {
        if !self.enabled { return false; }
        let entry = self.entry(id, key);
        let Ok(manifest) = fs::read_to_string(entry.join("manifest")) else { return false };
        let expected: Vec<_> = manifest.lines().collect();
        if expected.len() != EXTENSIONS.len() + 1 || expected[0] != key { return false; }
        let mut contents = Vec::new();
        for (ext, &hash) in EXTENSIONS.iter().zip(&expected[1..]) {
            let Ok(bytes) = fs::read(entry.join(ext)) else { return false };
            let mut digest = Digest::new();
            digest.add(&bytes);
            if digest.hex() != hash { return false; }
            contents.push(bytes);
        }
        for (ext, bytes) in EXTENSIONS.iter().zip(contents) {
            fs::write(out.join(format!("{id}.{ext}")), bytes).unwrap();
        }
        true
    }

    pub fn save(&self, id: &str, key: &str, out: &Path) {
        if !self.enabled { return; }
        fs::create_dir_all(&self.root).unwrap();
        let entry = self.entry(id, key);
        let temp = self.root.join(format!(".{id}-{key}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp);
        fs::create_dir(&temp).unwrap();
        let mut manifest = format!("{key}\n");
        for ext in EXTENSIONS {
            let bytes = fs::read(out.join(format!("{id}.{ext}"))).unwrap();
            let mut digest = Digest::new();
            digest.add(&bytes);
            manifest.push_str(&format!("{}\n", digest.hex()));
            fs::write(temp.join(ext), bytes).unwrap();
        }
        fs::write(temp.join("manifest"), manifest).unwrap();
        // A corrupt old entry may be replaced after a miss. Rename happens
        // only after every output and the manifest have been written.
        let _ = fs::remove_dir_all(&entry);
        fs::rename(&temp, &entry).unwrap();
    }
}
