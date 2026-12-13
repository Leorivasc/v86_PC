# v86_PC

A PC emulator for the browser, for DOS games and programs on a 386 and later, for
example Windows 3.11. The core is [v86](https://github.com/copy/v86), compiled to
WebAssembly.

**Status:** a web page runs the PC: screen, keyboard, mouse, floppy, hard disk, CD-ROM
and a disk library in the browser. There is no sound yet. See
`implementation/NOTES.md`.

## Build

Tested on Linux Mint 22.3 with Rust 1.98, Clang 18, Java 21, make 4.3 and Node 18.

```bash
sudo apt install make clang default-jre-headless wget
rustup target add wasm32-unknown-unknown      # Rust from https://rustup.rs
scripts/build-core.sh                         # about 1 minute -> build/out/
```

The first build downloads Closure Compiler from Maven (v86's Makefile does it).
`NODE_DIR=/path/to/node/bin` chooses another Node.

## Run the page

```bash
node scripts/serve.js            # http://127.0.0.1:8080/
```

Choose a bootable floppy, hard disk or CD-ROM image and press the play button. The disks
that you choose are kept in the disk library of the browser (the panel at the left), and
what the PC writes on them is saved while it runs. Memory
and speed are in the second row of the toolbar (the arrow at the right). To install
MS-DOS, choose its first floppy and a new hard disk, and insert the next floppies with
"Floppy A" while the PC runs. Download the disks that you cannot lose: a browser can delete its data.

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
node tests/library/disk_library.test.js
for t in build build_dist keymap serve; do node tests/scripts/$t.test.js || break; done
node tests/core/machine.test.js               # --only=<part of a name> runs one test
node tests/browser/browser.test.js            # needs Chrome or Chromium
```

## Use the core from Node

`web/js/core/pc_machine.js` creates a PC and steps it. The clock of the machine follows
the instructions that it runs, so runs can repeat. See the comments in that file and
`tests/core/machine.test.js`.

## License

The project's code is under the GNU General Public License, version 2 (`COPYING`). See
`NOTICE.md` for the other works that it includes.
