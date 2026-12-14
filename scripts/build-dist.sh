#!/bin/bash
# Assembles the static files that the page needs into dist/, ready for a web server.
#
# Usage:  scripts/build-dist.sh        (run scripts/build-core.sh first)
# Optional variable:
#   V86_PC_DIST_DIR   another output folder
#
# Result, with the same relative layout that the page expects:
#   web/         the page
#   build/out/   the core, SeaBIOS and VGABIOS
#   licenses/    the licenses of v86 and SeaBIOS
#   index.html   redirect to web/index.html
#   .htaccess    Apache settings
#   COPYING, NOTICE.md
#
# No disk images: they are the user's own software. The script fails if the site holds
# a file that looks like a disk image or a ROM.

set -euo pipefail
PROJECT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$PROJECT_DIR"
DIST=${V86_PC_DIST_DIR:-$PROJECT_DIR/dist}
CORE="v86_pc_core.js v86_pc_core.wasm seabios.bin vgabios.bin opl3.wasm"

for f in $CORE; do
  [[ -f build/out/$f ]] || { echo "ERROR: build/out/$f is missing: run scripts/build-core.sh first" >&2; exit 1; }
done

# The script replaces only an empty folder or an old site.
if [[ -e $DIST && -n $(ls -A "$DIST") && ! -f $DIST/build/out/v86_pc_core.wasm ]]; then
  echo "ERROR: $DIST is not empty and is not a v86_PC site: not deleted" >&2
  exit 1
fi

rm -rf "$DIST"
mkdir -p "$DIST/build/out" "$DIST/licenses"
cp -r web "$DIST/web"
for f in $CORE; do cp "build/out/$f" "$DIST/build/out/"; done
cp COPYING NOTICE.md "$DIST/"
cp third_party/v86/LICENSE "$DIST/licenses/v86.txt"
cp third_party/nuked-opl3/LICENSE "$DIST/licenses/nuked-opl3-LGPL-2.1.txt"
cp third_party/v86/LICENSE.MIT "$DIST/licenses/v86-MIT.txt"
cp third_party/v86/bios/COPYING.LESSER "$DIST/licenses/seabios-LGPL-3.txt"
cat > "$DIST/index.html" <<'HTML'
<!doctype html>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=web/index.html">
<title>v86_PC</title>
<a href="web/index.html">v86_PC</a>
HTML
cp scripts/dist.htaccess "$DIST/.htaccess"

found=$(find "$DIST" -type f \( -iname '*.img' -o -iname '*.ima' -o -iname '*.flp' -o -iname '*.vfd' \
  -o -iname '*.hdd' -o -iname '*.raw' -o -iname '*.iso' -o -iname '*.rom' -o -iname '*.bin' \) \
  ! -path "$DIST/build/out/seabios.bin" ! -path "$DIST/build/out/vgabios.bin" | sed "s|^$DIST/||")
if [[ -n $found ]]; then
  echo "ERROR: the site must not hold disk images or ROMs:" >&2
  echo "$found" >&2
  rm -rf "$DIST"
  exit 1
fi

echo "dist/ ready in $DIST ($(du -sh "$DIST" | cut -f1)). Copy its contents to the web server's folder."
