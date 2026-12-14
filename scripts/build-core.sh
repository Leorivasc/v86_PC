#!/bin/bash
# Builds the v86 core as a library.
#
# Usage:  scripts/build-core.sh
# Needs:  make, Rust with the wasm32-unknown-unknown target, clang, Java, Node, wget.
#         The first build downloads Closure Compiler (v86's Makefile does it).
# Optional variables:
#   V86_SRC   v86 source tree   (default third_party/v86, the vendored copy)
#   NODE_DIR  folder with node  (default: the node on the PATH)
#
# Output in build/out/: v86_pc_core.js (factory V86_PCCoreFactory), v86_pc_core.wasm,
# seabios.bin, vgabios.bin and opl3.wasm (scripts/build-opl.sh).
# It does not modify V86_SRC: it builds a copy of it in build/v86-src/.

set -euo pipefail

PROJECT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
V86_SRC=${V86_SRC:-$PROJECT_DIR/third_party/v86}
BUILD_DIR=$PROJECT_DIR/build
SRC_DIR=$BUILD_DIR/v86-src
STAGE_DIR=$BUILD_DIR/stage
OUT_DIR=$BUILD_DIR/out
[[ -n ${NODE_DIR:-} ]] && export PATH=$NODE_DIR:$PATH

for tool in make cargo clang java node wget; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is not installed (see README.md)" >&2; exit 1; }
done
[[ -f $V86_SRC/Makefile && -d $V86_SRC/src/rust ]] \
  || { echo "ERROR: $V86_SRC is not a v86 source tree" >&2; exit 1; }

# Fresh copy of the source. Closure Compiler and Cargo's cache are kept between builds.
mkdir -p "$SRC_DIR" "$STAGE_DIR"
find "$SRC_DIR" -mindepth 1 -maxdepth 1 ! -name build ! -name closure-compiler -exec rm -rf {} +
tar -C "$V86_SRC" -cf - . | tar -x -C "$SRC_DIR"

cd "$SRC_DIR"
make build/v86.wasm build/libv86.js > "$BUILD_DIR/make.log" 2>&1 \
  || { tail -30 "$BUILD_DIR/make.log"; echo "ERROR: make failed (see $BUILD_DIR/make.log)" >&2; exit 1; }

node "$PROJECT_DIR/scripts/wrap-core.js" build/libv86.js "$STAGE_DIR/v86_pc_core.js"
cp build/v86.wasm "$STAGE_DIR/v86_pc_core.wasm"
cp bios/seabios.bin bios/vgabios.bin "$STAGE_DIR/"

# Only now replace the previous core.
mkdir -p "$OUT_DIR"
cp "$STAGE_DIR"/{v86_pc_core.js,v86_pc_core.wasm,seabios.bin,vgabios.bin} "$OUT_DIR/"
"$PROJECT_DIR/scripts/build-opl.sh"
echo "OK -> $OUT_DIR"
ls -l "$OUT_DIR"
