# 21nand system Rust Compiler (`minc` v4)

Zero-dependency, memory-safe Rust rewrite of the `minc` v4 C-subset-to-EVM compiler.

- `crates/minc-core`: `#![no_std]` + `#![forbid(unsafe_code)]` compiler core (lexer, recursive-descent parser with depth guard, v4 stack-locals codegen with automatic memory fallback, peephole optimizer, EVM bytecode emitter).
- `crates/minc-cli`: `#![forbid(unsafe_code)]` native CLI (`minc prog.c [out.hex]`) with built-in SHA-256.
- `crates/minc-wasm`: `wasm32-unknown-unknown` `cdylib` with `#![deny(unsafe_code)]` (0 `unsafe` blocks or raw pointers in function bodies; only 5 `#[no_mangle]` scalar export attributes).

## Build

```sh
cargo build --release --package minc-cli
cargo build --release --package minc-wasm --target wasm32-unknown-unknown
```

Zero third-party crates (`Cargo.lock` contains only `minc-core`, `minc-cli`, and `minc-wasm`).
