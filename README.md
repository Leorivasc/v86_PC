# v86_PC

A PC emulator for the browser, for DOS games and programs on a 386 and later, for
example Windows 3.11. The core is [v86](https://github.com/copy/v86), compiled to
WebAssembly.

**Status:** a web page runs the PC: screen, keyboard, mouse, floppy, hard disk, CD-ROM,
disk libraries in the browser, sound (with FM music) and a CRT filter. A snapshot keeps
the PC and its hard disks. A program can control the page (MCP). Windows 3.1 and Windows for Workgroups 3.11 work. DOS games such as DOOM and Blood run. See `implementation/NOTES.md`.

## Build

Tested on Linux Mint 22.3 with Rust 1.98, Clang 18, Java 21, make 4.3 and Node 18.

```bash
sudo apt install make clang default-jre-headless wget
rustup target add wasm32-unknown-unknown      # Rust from https://rustup.rs
scripts/build-core.sh                         # about 1 minute -> build/out/
```

The first build downloads Closure Compiler from Maven (v86's Makefile does it).
`NODE_DIR=/path/to/node/bin` chooses another Node.

**On Windows**, use WSL (tested with Ubuntu 26.04, Rust 1.100, Node 22): do the same
steps inside Ubuntu and work on the repository through `/mnt/c/...`. Git Bash is not
enough (no `make`, `clang` or Rust for Linux). Install Rust with rustup inside WSL, not
on Windows: `build-core.sh` looks for `cargo` and `rustc` on WSL's `PATH`. `.gitattributes`
keeps the shell scripts with LF endings when Git converts the checkout to CRLF.

```bash
sudo apt install make clang default-jre-headless wget
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source ~/.cargo/env
rustup target add wasm32-unknown-unknown
cd /mnt/c/Users/<you>/GIT/v86_PC
scripts/build-core.sh                         # about 1 minute on a Windows drive
```

## Run the page

```bash
node scripts/serve.js            # http://127.0.0.1:8080/
```

Choose a bootable floppy or CD-ROM image and press the play button.

- **Floppies:** the floppy library (left column) keeps them in the browser, with folders,
  revisions, a trash, export and import, and remote sync (WebDAV). Drives A: and B:.
- **Hard disks:** their own panel (server button). Create an empty disk of up to 1 GB or
  upload one, and mount it in C: or D: before you start the PC. To install a system, use
  `fdisk` and `format` in the PC. What the PC writes is saved while it runs.
- **CD-ROM:** the toolbar button. The CD is not kept: it stays until you turn the PC off.
  Memory and speed are in the second row of the toolbar (the arrow at the right).

- **Screen:** the toolbar has the CRT filter (on at the start; it needs WebGL2), the two
  fullscreen buttons and the mouse button. Click the screen to capture the mouse; `Esc`
  releases it.
- **Function keys:** move the pointer to the top of the screen (or touch it) for F1 to F12.
- **Sound:** PC speaker, and Sound Blaster 16 digital sound and FM (AdLib) music. The
  button with the loudspeaker mutes it.
- **Speed:** the chosen speed is the most that the CPU runs. If your computer cannot do
  it, the PC runs fewer instructions, and its clock and timers stay with real time.

Download what you cannot lose: a browser can delete its data.

**Two views.** `http://127.0.0.1:8080/` opens the main view, the Neon Deck page
(`web/index.html`). The classic view is `web/classic.html`: the CLASSIC button of the deck's
MACHINE panel opens it, and its deck button (next to the layout buttons) comes back. The
MCP server on the page needs the classic view (`automation/page.js` looks for a tab titled
`v86_PC`). The deck shows the same PC
with movable panels on a canvas: the screen with F1 to F12, a PC keyboard on the screen,
the floppy library, hard disks, the snapshot, remote sync, a data feed and telemetry. It
uses the same libraries and settings as the classic view. See `implementation/NEON_DECK.md`.

## Set up the software in the PC

- **Sound Blaster:** port 220, IRQ 5, DMA 1 and 5. For DOS programs that read the
  variable: `SET BLASTER=A220 I5 D1 H5 T6`. Windows 3.x needs its Sound Blaster 16 driver.
- **CD-ROM in DOS:** load `MSCDEX.EXE` from your DOS folder (for example `C:\DOS`). A copy
  of another DOS version says "Incorrect DOS version"; a Windows setup can change the path
  in `AUTOEXEC.BAT` to its own copy.
- **Network card in Windows for Workgroups:** it uses interrupt 10. If `win` stops at the
  logo, set `INTERRUPT=10` in `PROTOCOL.INI`, or start with `win /n`.
- **A slow game:** choose a lower resolution in the game (320x200) or a smaller view.
  Games that change their own code while they run (for example Blood) are the slowest.
- **A floppy image that is not accepted** must have the exact size of a floppy. Some
  programs add text at the end; keep only the disk:
  `head -c 1474560 bad.img > good.img`.

## Snapshots

The camera button of the toolbar opens the snapshot panel. **Save** keeps the PC as it is and
**Load** brings it back, also after the page was closed, so Windows does not have to start
again. There is one snapshot: a new one replaces it.

- The snapshot keeps a copy of the hard disks. **A load puts the disks back to that moment:**
  files written after the snapshot are lost. The page asks first.
- The copy takes space in the browser, as much as the used part of the disk.
- A snapshot with a CD asks for the same CD file before it loads.
- A snapshot is only in this browser: there is no file to download yet. A newer version of
  the core may not read it.

## Control from a program (MCP)

`automation/mcp_server.js` controls the PC in the page that is open in Chrome: screen,
keyboard, mouse, disks, power, speed and memory. With `--headless` it runs a PC in Node,
with no browser, and the same calls give the same result. See `AUTOMATION.md`.

## Make a distribution

```bash
scripts/build-core.sh                          # first, and after a change of the core
scripts/build-dist.sh                          # -> dist/ (about 3 MB)
python3 -m http.server 8081 -d dist            # to try it: http://127.0.0.1:8081/
```

Copy the contents of `dist/` to a web server (any folder of the site). It has the page,
the core, SeaBIOS, VGABIOS and the licenses, and no disk images. `V86_PC_DIST_DIR`
chooses another output folder.

## Test

```bash
for t in tests/library/*.test.js; do node $t || break; done
for t in build build_dist keymap serve; do node tests/scripts/$t.test.js || break; done
node tests/core/machine.test.js               # --only=<part of a name> runs one test
node tests/core/run_loop.test.js
node tests/core/audio.test.js
scripts/build-opl.sh                          # only the FM synthesizer (build-core.sh runs it)
node tests/browser/browser.test.js            # needs Chrome or Chromium
node tests/browser/deck.test.js               # the Neon Deck page; needs Chrome or Chromium
node tests/automation/mcp.test.js             # needs Chrome or Chromium
node tests/automation/headless.test.js
```

## Use the core from Node

`web/js/core/pc_machine.js` creates a PC and steps it. The clock of the machine follows
the instructions that it runs, so runs can repeat. See the comments in that file and
`tests/core/machine.test.js`.

## License

The project's code is under the GNU General Public License, version 2 (`COPYING`). See
`NOTICE.md` for the other works that it includes.
