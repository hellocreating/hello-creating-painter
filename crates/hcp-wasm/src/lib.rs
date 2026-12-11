//! Web entry. On `wasm32` this forwards to the domain crates.
//! Host builds stay empty so `cargo test --workspace` does not need a browser.

#![cfg_attr(target_arch = "wasm32", allow(unused_imports))]

#[cfg(target_arch = "wasm32")]
mod bind {
    use wasm_bindgen::prelude::*;

    /// Applies one gallery command. `allow_cross` is the shell feature flag.
    #[wasm_bindgen]
    pub fn gallery_apply(index_json: &str, command_json: &str, allow_cross: bool) -> String {
        hcp_gallery::apply_json(index_json, command_json, allow_cross)
    }

    /// Runs one gallery query, including cover eligibility.
    #[wasm_bindgen]
    pub fn gallery_query(index_json: &str, query_json: &str, allow_cross: bool) -> String {
        hcp_gallery::query_json(index_json, query_json, allow_cross)
    }

    /// Parses `library.json` text into a canonical index, using the caller's clock.
    #[wasm_bindgen]
    pub fn gallery_load(raw: &str, now: &str) -> String {
        hcp_gallery::load_index_json(raw, now)
    }

    /// Encodes a v0 package envelope.
    #[wasm_bindgen]
    pub fn file_encode_v0(request_json: &str) -> String {
        hcp_file::encode_v0_json(request_json)
    }

    /// Decodes a v0 file table envelope.
    #[wasm_bindgen]
    pub fn file_decode_v0(request_json: &str) -> String {
        hcp_file::decode_v0_json(request_json)
    }

    /// Encodes a v1 package envelope. Document bytes stay opaque.
    #[wasm_bindgen]
    pub fn file_encode_v1(request_json: &str) -> String {
        hcp_file::encode_v1_json(request_json)
    }

    /// Decodes a v1 file table envelope.
    #[wasm_bindgen]
    pub fn file_decode_v1(request_json: &str) -> String {
        hcp_file::decode_v1_json(request_json)
    }

    /// Encodes an `.abcbru` package envelope.
    #[wasm_bindgen]
    pub fn file_encode_abcbru(request_json: &str) -> String {
        hcp_file::encode_abcbru_json(request_json)
    }

    /// Decodes `.abcbru` file text.
    #[wasm_bindgen]
    pub fn file_decode_abcbru(text: &str) -> String {
        hcp_file::decode_abcbru_json(text)
    }
}
