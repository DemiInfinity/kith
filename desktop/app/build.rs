// Compiles the Slint UI (ui/app.slint and everything it imports) into Rust at build time.
fn main() {
    let config = slint_build::CompilerConfiguration::new().with_style("fluent-dark".into());
    slint_build::compile_with_config("ui/app.slint", config).expect("the Slint UI should compile");
    // Baked into the build (docs/desktop.md › Build): the update key, and a server to lock to.
    println!("cargo:rerun-if-env-changed=KITH_UPDATE_PUBLIC_KEY");
    println!("cargo:rerun-if-env-changed=KITH_SERVER");
    link_compiler_rt();
}

/// ONNX Runtime's prebuilt library (Pip's Mac voice) calls `__isPlatformVersionAtLeast`, which
/// lives in clang's own runtime. rustc links with `-nodefaultlibs`, so an optimised build can't
/// find it; link clang's macOS runtime explicitly.
fn link_compiler_rt() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let Ok(out) = std::process::Command::new("xcrun").args(["clang", "--print-resource-dir"]).output() else { return };
    let dir = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let lib = std::path::Path::new(&dir).join("lib/darwin/libclang_rt.osx.a");
    if lib.exists() {
        println!("cargo:rustc-link-arg={}", lib.display());
    }
}
