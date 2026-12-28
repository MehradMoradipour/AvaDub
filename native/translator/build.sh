#!/bin/sh
# Rebuilds public/wasm/translator.wasm. Needed only after a change in this folder.
# Requires Rust and: rustup target add wasm32-unknown-unknown
set -eu
cd "$(dirname "$0")"
# simd128 makes it about five times faster. Every browser that runs AvaDub supports it.
RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$PWD=/translator" \
  cargo build --release --locked --target wasm32-unknown-unknown
mkdir -p ../../public/wasm
cp target/wasm32-unknown-unknown/release/avadub_translator.wasm ../../public/wasm/translator.wasm
