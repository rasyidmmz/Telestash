fn main() {
    // `sqlite` (through `sqlite3-src`) and `libsql-ffi` (through
    // `grammers-session`) each vendor a SQLite copy, so a Linux test link sees
    // two sets of `sqlite3_*` definitions and the ELF linker aborts. The
    // Windows/MSVC toolchain ships one and resolves this on its own, so the
    // flag is limited to Linux builds of this crate's own targets.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-arg=-Wl,--allow-multiple-definition");
    }
    tauri_build::build()
}
