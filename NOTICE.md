# Copyright notices and licenses

v86_PC is distributed under the **GNU General Public License, version 2** (`COPYING`).
It includes these works.

## v86

<https://github.com/copy/v86>, copyright (c) 2012, the v86 contributors. License: BSD
2-clause (`third_party/v86/LICENSE`; parts in `LICENSE.MIT`). Commit `3d290f2`, copied
into `third_party/v86/`. Changes made by this project are listed in
`implementation/NOTES.md` ("Patches to v86").

It contains Berkeley SoftFloat (`third_party/v86/lib/softfloat`) and the Zstandard
decoder (`third_party/v86/lib/zstd`), with their notices in the files.

## SeaBIOS and VGABIOS

`build/out/seabios.bin` and `vgabios.bin` are copies of the files in
`third_party/v86/bios/`, built from SeaBIOS (<https://www.seabios.org>, release
`rel-1.16.2`, see `fetch-and-build-seabios.sh` and `seabios.config` there). License: GNU
LGPL version 3 (`third_party/v86/bios/COPYING.LESSER`). They are separate programs that
run inside the emulated PC.

## pce_MAC

`scripts/serve.js` and `tests/browser/cdp.js` come from pce_MAC (GPL v2, by Leo Rivas),
changed here.

## Proprietary software

MS-DOS, Windows and other proprietary software are **not** included. Users supply their
own (`roms/user/`, ignored by git).

## Project code

`web/`, `scripts/` and `tests/` are this project's code, under GPL v2. Project
supervision: Leonel Rivas. Programming: Claude (Anthropic), through Claude Code.
