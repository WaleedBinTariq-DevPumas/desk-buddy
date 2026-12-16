fn main() {
    // ONNX Runtime's prebuilt macOS library calls `__isPlatformVersionAtLeast`
    // (from `@available` checks), which lives in clang's runtime. Release
    // builds don't link it on their own, so link it explicitly.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let out = std::process::Command::new("xcrun")
            .args(["clang", "--print-runtime-dir"])
            .output()
            .expect("xcrun clang (Xcode command line tools) is required");
        let dir = String::from_utf8_lossy(&out.stdout).trim().to_string();
        println!("cargo:rustc-link-search=native={dir}");
        println!("cargo:rustc-link-lib=static=clang_rt.osx");
    }
    tauri_build::build()
}
