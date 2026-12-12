//! Links the separately built libmypaint when `third_party/hcp-mypaint/build.sh` has run.
//! `cargo check` does not compile that C library.

use std::path::Path;

fn main() {
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../third_party/hcp-mypaint/out");
    println!("cargo:rerun-if-changed=../../third_party/hcp-mypaint/out/libhcp_mypaint.a");
    if out.join("libhcp_mypaint.a").is_file() {
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=hcp_mypaint");
        println!("cargo:rustc-link-lib=static=mypaint");
        println!("cargo:rustc-link-lib=static=json-c");
        println!("cargo:rustc-link-lib=m");
    }
}
