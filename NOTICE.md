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

## Nuked OPL3

The FM synthesizer of the sound card, `third_party/nuked-opl3/`: Nuked OPL3 1.8 by Nuke.YKT,
<https://github.com/nukeykt/Nuked-OPL3>, commit `267ec68`, unchanged. License: GNU LGPL
version 2.1 or later (`third_party/nuked-opl3/LICENSE`). `scripts/build-opl.sh` builds it to
`build/out/opl3.wasm`.

## SeaBIOS and VGABIOS

`build/out/seabios.bin` and `vgabios.bin` are copies of the files in
`third_party/v86/bios/`, built from SeaBIOS (<https://www.seabios.org>, release
`rel-1.16.2`, see `fetch-and-build-seabios.sh` and `seabios.config` there). License: GNU
LGPL version 3 (`third_party/v86/bios/COPYING.LESSER`). They are separate programs that
run inside the emulated PC.

## pce_MAC

`scripts/serve.js`, `scripts/dist.htaccess` and `tests/browser/cdp.js` come from pce_MAC (GPL v2, by Leo Rivas),
changed here. The WebSocket client is in `automation/websocket.js`, and the MCP part of
`automation/mcp_server.js` follows pce_MAC's. The look of the page also comes from pce_MAC: `web/style.css`, the layout of
`web/classic.html`, `web/vendor/` and `web/assets/`.

## pce_ST

The floppy library, the hard-disk panel, the remote sync and the FAT12 floppy code, with
their tests, come from pce_ST (GPL v2, by Leo Rivas), renamed and adapted. Its library
comes from jsA8E, by the same author.

## Font Awesome Free

Icons of the page, `web/vendor/fontawesome/` (version 6.5.1,
<https://fontawesome.com>). Icons: CC BY 4.0; fonts: SIL OFL 1.1; code: MIT. See
`web/vendor/fontawesome/LICENSE.txt`.

## Fonts

Exo 2 and Roboto Condensed, `web/vendor/fonts/` (Latin subsets, from Google Fonts).
License: SIL Open Font License 1.1.

## Proprietary software

MS-DOS, Windows and other proprietary software are **not** included. Users supply their
own (`roms/user/`, ignored by git).

## p5.js

`web/vendor/p5/p5.js`, used by the Neon Deck page (`web/index.html`, the main view):
p5.js v1.4.1, <https://p5js.org>, by the Processing Foundation and contributors.
License: GNU LGPL v2.1 (some included parts are under the MIT license; see the notices
in the file).

## Neon Deck

`web/vendor/neon-deck/neon-deck.js`, the panel framework of `web/index.html`: the Neon
Deck bundle of `neon-deck-starter` (commit `5360274`), by Leo Rivas. The deck page itself
(`web/index.html`, `web/js/deck/`) is based on the Neon Deck page of pce_ST (GPL v2, by Leo
Rivas), which comes from jsA8E and pce_MAC by the same author.

## Project code

`web/`, `automation/`, `scripts/` and `tests/` are this project's code, under GPL v2. Project
supervision: Leonel Rivas. Programming: Claude (Anthropic), through Claude Code.

## CRT shader

`web/js/render/shaders/` holds the CRT shader by Timothy Lottes (public domain), as it was
adapted in jsA8E and used in pce_ST. `web/js/render/crt.js` is based on the renderer of pce_ST
(GPL v2).
