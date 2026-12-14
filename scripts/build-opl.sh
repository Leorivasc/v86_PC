#!/bin/bash
# Builds the FM synthesizer (Nuked OPL3, third_party/nuked-opl3) to build/out/opl3.wasm.
# build-core.sh runs it. Needs clang and Rust (for its linker, rust-lld).
set -euo pipefail
PROJECT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$PROJECT_DIR"
OBJ=build/opl
command -v clang >/dev/null 2>&1 || { echo "ERROR: clang is not installed (see README.md)" >&2; exit 1; }
RUSTC=$(command -v rustc || echo "$HOME/.cargo/bin/rustc")
LLD=$(find "$("$RUSTC" --print sysroot)/lib/rustlib" -name rust-lld -type f | head -1)
[[ -n $LLD ]] || { echo "ERROR: rust-lld not found in the Rust toolchain" >&2; exit 1; }

mkdir -p "$OBJ" build/out
FLAGS="--target=wasm32-unknown-unknown -O3 -ffreestanding -nostdlibinc -Icore/shim -Ithird_party/nuked-opl3"
clang $FLAGS -c third_party/nuked-opl3/opl3.c -o "$OBJ/opl3.o"
clang $FLAGS -c core/opl_glue.c -o "$OBJ/glue.o"
"$LLD" -flavor wasm --no-entry --export=opl_reset --export=opl_write --export=opl_generate \
  -o build/out/opl3.wasm "$OBJ/opl3.o" "$OBJ/glue.o"
