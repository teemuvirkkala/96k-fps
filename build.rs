mod rooms;

fn main() {
    println!("cargo:rerun-if-changed=rooms.rs");
    println!("cargo:rerun-if-changed=build.rs");
    for file in [
        "details",
        "detail_fixture",
        "prefabs",
        "decor",
        "bay_fixture",
        "parameters",
        "pipe_fixture",
    ] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let details = rooms::prefabs::detail_calls().join(", ");
    std::fs::write(
        out.join("detail_fixture.rs"),
        format!("place!(s, {details})"),
    )
    .unwrap();
    let pipes = rooms::prefabs::pipe_calls().join(", ");
    std::fs::write(out.join("pipe_fixture.rs"), format!("place!(s, {pipes})")).unwrap();
    std::fs::write(out.join("bay_fixture.rs"), rooms::prefabs::fixture()).unwrap();
    std::fs::write(out.join("rooms.rs"), rooms::compile(&rooms::level())).unwrap();
}
