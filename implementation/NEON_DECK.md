# The Neon Deck page (`web/index.html`)

The main view of the emulator (since 2026-12-30): the server's `/` and the published site
open it. It draws the shell on a p5.js canvas with the Neon Deck framework (movable
panels, themes, popups, a data feed). The former page is the classic view,
`web/classic.html`: the CLASSIC button of the MACHINE panel opens it (after a
confirmation, with the same URL options), and its deck button, next to the layout
buttons, comes back. Both pages use the same worker, libraries and browser storage.

Origin: the deck page of pce_ST (`web/index.html`, `web/js/deck/`), itself from pce_MAC and
A8E (`jsA8E/index.html`, its guide `implementation/neon_deck.md`). Ported here on
2026-12-18 and changed for the PC. Attribution of p5.js and Neon Deck: `NOTICE.md`.

Open it at `http://127.0.0.1:8080/` (the server sends `/` to `web/index.html`; use
`web/index.html?crt=0` for options: `?crt=0` turns the CRT filter off for
the session; `?library=<name>` gives the page its own libraries, as on `classic.html`).

## Files

| File | What it does |
|---|---|
| `web/index.html` | The page: styles of the screen host, the script order. |
| `web/vendor/p5/p5.js` | p5.js v1.4.1 (the same file as pce_ST's, from `neon-deck-starter/vendor/`, commit `5360274`). |
| `web/vendor/neon-deck/neon-deck.js` | The Neon Deck bundle (`neon-deck-starter/dist/`, commit `fb83a44`: the commit above plus the panel header style of 2026-12-19 and the popup that stays in view of 2026-12-20, see `NOTES.md`). Since 2026-12-30 it is built from commit `4795963` and has the layout that follows the window (`fitPanels`, `fitLayout()`). Do not edit: it is generated there. |
| `web/js/deck/deck_conf.js` | `DeckAppConfig`: the page key `v86_pc_deck` (Neon Deck keeps the layout in `localStorage.neonDeckState` under it) and `panelHeaderStyle: "tab"` (panel headers are tabs, not full-width strips). |
| `web/js/deck/deck_logic.js` | Pure logic (Node and page): clip path, screen fit (4:3), presets, panel under a point, panel order, the PC keyboard layout, key rectangles, modifiers, the BIOS data area, video mode names, rates. |
| `web/js/deck/deck_machine.js` | `V86_PCDeckMachine`: the worker (`emulator_worker.js`), the screen (2D canvas and CRT canvas), keyboard, mouse, power, pause, restart, memory and speed, floppies, the CD, the floppy library, the snapshot, drops. |
| `web/js/deck/deck_harddisks.js` | `V86_PCDeckHardDisks`: C: and D:, create, add, mount (with the restart), download, delete. |
| `web/js/deck/deck_remote.js` | `V86_PCDeckRemote`: remote sync (WebDAV) settings and actions. |
| `web/js/deck/deck_telemetry.js` | `V86_PCDeckTelemetry`: speed, MIPS, pictures, the timer, from `inspect` and the BIOS data area. |
| `web/js/deck/deck_widgets.js` | `V86_PCDeckWidgets`: buttons, lists, the password field, the PC keyboard. |
| `web/js/deck/deck_panels.js` | The panels and `DeckAppMainLoop.configure`. Exposes `V86_PCDeckPanels` for the tests. |

## How it works

- **The rules of `classic.html` are copied, not shared.** `web/js/app/ui.js` builds its
  DOM, so the deck repeats its logic in `deck_machine.js`; `ui.js` and the `*_ui.js`
  panels are not changed. The PC does not start by itself: START turns it on with the
  disks in the drives. POWER OFF saves the floppies into the library and takes the CD
  out (a CD is used once, as on `classic.html`).
- **Screen.** A frame (`#deckScreenFrame`) over the p5 canvas in the SCREEN panel holds
  the picture of the worker (`canvas#screen`, 2D, the size of the video mode) and the
  CRT filter over it (`canvas#crt`, WebGL2, the pixels of the display). The frame is 4:3
  in every mode. Panels drawn above the screen are cut out of it with an even-odd
  `clip-path`. The screen is hidden while a Neon Deck popup is open. The footer has the
  LEDs of A:, B:, C:, D:, the CD and the mouse, the status line and, at the bottom right,
  the function keys F1-F12 (a key is held while the mouse button is down, and the screen
  keeps the keyboard focus). The SCREEN panel is at least 520 px wide.
- **Keyboard.** Key events on the focused screen go to the PC as PS/2 scan codes
  (`V86_PCKeymap.scancodes`), only while the PC runs. A held key repeats, as on a PC
  keyboard. F11 and the other keys of the browser go to the PC; FULLSCREEN is in the
  MACHINE panel. A focused deck text field does not get the keys. Leaving the window lets
  go of the physical keys only, not of keys held on the deck keyboard.
- **The deck keyboard** is new code: a 101-key PC layout (`deck_logic.pcKeyboardLayout`)
  without Print Screen and Pause (the keymap does not send them): 99 keys in 46 half-key
  columns and 6 rows (main block, cursor block, numeric keypad). Shift, Ctrl and Alt on
  both sides are one-shot modifiers (two quick taps lock them); Caps Lock, Num Lock and
  Scroll Lock are ordinary keys (the PC keeps their state). `classic.html` has no screen
  keyboard.
- **Mouse.** A click on the running screen captures the pointer (Pointer Lock). Left 1,
  right 2, middle 4, as in `ui.js`. A button let go outside the screen is seen by a
  capture-phase listener of the window: the screen stops its mouse events, so that p5
  does not take them as clicks on the deck. No touch trackpad (`classic.html` has none).
- **Memory and speed** (MACHINE panel) are for the next start, with the same choices as
  `classic.html` (4/16/32/64 MB; 4/10/25/50/150 MIPS). Neither page keeps them.
- **Floppies** go through the library: a new entry, or a new revision of the entry with
  the same name in the top folder. The PC's writes become a revision 1 s after the last
  write (`floppyChanged`). `.ima`, `.flp` and `.vfd` become `.img`.
- **Hard disks.** The worker reads and writes them in the hard-disk library. A mount or an
  unmount on a running PC waits for the next start; the deck offers to restart now (the
  CD stays in). D: needs C:. A new disk is empty (64, 256, 512 or 1024 MB): `fdisk` and
  `format` in the PC.
- **Snapshot.** The one slot of `classic.html`, in the hard-disk library (SAVE and LOAD; no
  export). LOAD needs the CD of the snapshot in the drive, asks before it puts the hard
  disks back, and sets the memory and the speed of the snapshot.
- **Shared settings.** `v86_pc_crt_enabled`, `v86_pc_audio_enabled`, the floppy and
  hard-disk libraries, the snapshot slot and the remote settings are the same as on
  `classic.html`. The deck's own key: `v86_pc_deck_layout_preset`.
- **Presets.** EMULATION (screen, machine, media, telemetry), WORK (adds the floppy
  library, the data feed and the snapshot), STORAGE (floppy library, hard disks, remote
  sync). The PANELS panel switches them and opens single panels (also KEYBOARD).
- **The preset follows the window.** The configuration gives Neon Deck `fitPanels(view)`:
  `deck_logic.defaultPanels` of the preset in use for `view.width` x `view.height`.
  Neon Deck calls it at start and on each new window size (fullscreen on and off, a
  maximized or resized window), so the panels fill the window. A refit changes only the
  rectangles: a panel opened or closed from PANELS stays so. `applyLayoutPreset(name)`
  calls Neon Deck's `fitLayout()`. When the user drags or resizes a panel, the layout
  stops following the window (`NeonDeck.isLayoutFitted()` is false) until a preset is
  chosen again. A layout saved before 2026-12-30 (no `layoutFitted`) is kept as it is.
- **Layout.** Three columns. The left one: the Neon Deck tools, PANELS, SNAPSHOTS. The
  middle one: the screen and the low row under it. The side one: MACHINE, MEDIA and one
  panel under them (data feed, telemetry, remote sync). The panels of a column do not
  overlap and stay inside the canvas, also the panels that a preset hides (PANELS opens
  them in their preset rectangles). MEDIA gets shorter, to its minimum, to give TELEMETRY
  its 340 px. The canvas is never smaller than `deck_logic.MIN_CANVAS` (1140 x 850), the size
  that holds every panel of every preset at its minimum size. In a smaller window the
  page scrolls: `index.html` has no `overflow: hidden`, and the canvas margins are 44 px
  (as in the layout), so a vertical scroll bar does not cause a horizontal one. The
  screen follows the window height, so it stays in view; in EMULATION the low-row panels
  open over the bottom of the screen.
- **Drops.** On the screen: an `.iso` file goes into the CD drive; another file goes into
  the first empty floppy drive, else A:. On the floppy library: added to the open folder
  (only files of a floppy size). On the hard disks: added as a hard-disk image. Other
  panels ignore drops.
- **Telemetry.** Every 250 ms at most while the PC runs: `inspect` (the PC's time, the
  instructions, the pictures, the timer interrupts) and `readMemory(0x400, 0x100)`, the
  BIOS data area: equipment `0x410`, conventional memory `0x413`, keyboard flags `0x417`,
  video mode `0x449`, columns `0x44A`, timer ticks `0x46C`, hard disks `0x475`, rows
  `0x484`. SPEED % is the PC's time against the real time; MIPS is the instructions a
  second (a PC that waits in `HLT` runs few).

## Tests

- `tests/library/deck_logic.test.js` (36 tests): the pure logic in Node.
- `tests/browser/deck.test.js` (30 tests): the page in headless Chrome, with the boot
  sectors of `tests/core/boot_sectors.js`. One test (the CRT filter) runs in a second
  Chrome with WebGL2 in software.

## Not ported, on purpose

- The hard-disk server copies (the main page's "server" actions for hard disks).
- Building a floppy from loose files or a folder.
- The joystick panel and the ROM choice of the sibling projects (the PC has no gameport
  here and the BIOS is built in).

## Open items and not verified

- **Legal review:** p5.js v1.4.1 is LGPL-2.1 (its bundle also has MIT parts);
  `neon-deck-starter` has no license file. Decide before a release. `scripts/build-dist.sh`
  copies `web/`, so the deck and both vendored files go to the published site.
- **Dependencies:** the project has no external dependencies; p5.js and Neon Deck are
  vendored files (no `npm install`), as Font Awesome is.
- Not verified: Firefox and Safari, a HiDPI screen, a real WebDAV server from the deck,
  the CRT filter on a real GPU, sound on the deck (no test plays it), real DOS and Windows
  programs on the deck.
