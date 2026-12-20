mod rooms;

fn main() {
    println!("cargo:rerun-if-changed=rooms.rs");
    println!("cargo:rerun-if-changed=build.rs");
    for file in ["prefabs", "decor", "bay_fixture"] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(out.join("bay_fixture.rs"), rooms::prefabs::fixture()).unwrap();
    std::fs::write(out.join("rooms.rs"), rooms::compile(&rooms::level())).unwrap();
}
