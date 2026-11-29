// Compiles the Slint UI (ui/app.slint and everything it imports) into Rust at build time.
fn main() {
    let config = slint_build::CompilerConfiguration::new().with_style("fluent-dark".into());
    slint_build::compile_with_config("ui/app.slint", config).expect("the Slint UI should compile");
    // Baked into the build (docs/desktop.md › Build): the update key, and a server to lock to.
    println!("cargo:rerun-if-env-changed=KITH_UPDATE_PUBLIC_KEY");
    println!("cargo:rerun-if-env-changed=KITH_SERVER");
}
