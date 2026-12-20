# Rust Crates

This folder contains Rust crates. Entry point of the Rust logic is the `hub` library crate. These crates are integrated and compiled into the Flutter app via [flutter_rust_bridge](https://cjycode.com/flutter_rust_bridge/).

- Do NOT change the name of the `hub` crate. The build system expects the entry library crate at `native/hub`.
- You CAN name crates other than `hub` as you want.

## Langhuan features

`langhuan` has no default features. Metadata parsing and source downloads work
without a JavaScript engine. The app selects its features in [hub/Cargo.toml](hub/Cargo.toml).

| Feature | Enables |
| --- | --- |
| `quickjs` | Script engine, feed reducers and step tracing |
| `js-encoding` | `langhuan:encoding` |
| `js-html` | `langhuan:html` in the feed realm |
| `js-crypto` | `langhuan:crypto`, including compression |
| `js-protobuf` | `langhuan:protobuf` |
| `js-storage` | `langhuan:storage` in feeds loaded with `ScriptEngine::with_storage` |
| `opencc` | Simplified and traditional Chinese conversion |

Each `js-*` feature enables `quickjs` and registers only its own module.
An import of a disabled module fails when the source loads. Run
`cargo test -p langhuan --all-features` to include all book source fixtures.
