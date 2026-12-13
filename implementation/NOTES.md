# v86_PC: implementation notes

Read this file before planning. Update it after every improvement.

**Project language: English.** Documentation, UI text, messages, code comments, test
names and commit messages are in English. Conversations may be in any language (the user
writes in Spanish).

## Status (2026-12-12)

- **Phase 0 (feasibility): done.** v86 builds, boots FreeDOS in Node and in Chrome, and
  can run repeatably (finding 1).
- **Phase 1 (the core as a library): done.** `scripts/build-core.sh`,
  `web/js/core/pc_machine.js`, 20 machine tests and 2 script tests.
- **Phase 2 (the web shell): step 1 done.** A page runs the PC: screen, keyboard, mouse,
  floppy, hard disk, CD-ROM, speed and memory (finding 4). No sound, nothing stored.

## Goal (from the user)

A PC emulator in the browser that runs **DOS games and programs on a 386**, for example
**Windows 3.11**.

The first request (same day) was "an IBM PC emulator". The user then asked about the
i386, and then gave the goal above. The goal above is the current one.

## Decisions

### Made by the user

| Decision | Detail |
|---|---|
| Start a PC emulator in `v86_PC` | Read the documents of the sibling projects first. |
| Target | DOS games and programs on a 386; Windows 3.11 is the example. |
| Build tools | The user installed Clang and Java and added the Rust WASM target. |
| Document before phase 0 | Write down all of the discussion, with the decisions, in this file. |
| Name | **`v86_PC`**, for the project, its folder and its repository. Prefix: `V86_PC` / `v86_pc_`. The first name of the folder came from PCE, which this project does not use. |
| Emulation core | **v86** (follows from the name), not PCE. See "Core choice". |

### Recommended by Claude, not yet confirmed by the user

| Topic | Recommendation |
|---|---|
| Shell | Take the web shell of `pce_MAC` (the newest). Take the FAT12/FAT16 code of `pce_ST`. |
| Way of work | The same as the sibling projects (see "Plan"). |

### Open questions

1. Approve phase 0, with the downloads (v86 source and a FreeDOS image).
2. Shared web shell: the `pce_MAC` notes say that a common shell library can be extracted
   "if a third machine comes". This is that machine. Proposal: copy and adapt as before,
   extract later. A bug in the shell then has to be fixed in four projects. No answer yet.

## Core choice

### PCE (used by `pce_ST` and `pce_MAC`): cannot do a 386

Checked in `pce_MAC/third_party/pce/` (PCE `20250420-cc0c583c`, PCE.js fork):

- The x86 core (`src/cpu/e8086/`) goes up to the 80286, and only in real mode
  (`e80286r.c`). No protected mode, no 32-bit registers, no paging.
- `src/arch/ibmpc/` emulates the IBM 5150, 5160 (XT), Olivetti M24 and Atari PC. It has
  no AT hardware.
- Video: MDA, Hercules, CGA, EGA, VGA, Plantronics, Olivetti, Wyse 700. Sound: PC
  speaker and Covox; no AdLib or Sound Blaster was found. Disks: floppy, XT hard disk,
  EMS, XMS.
- PCE.js already booted an IBM PC in a browser.

Adding a 386 to PCE means a new 32-bit CPU core and the AT chipset. **Not recommended.**

The earlier plan for PCE (XT with V30, 640 KB, CGA first and VGA later; a free XT BIOS
such as GLaBIOS; FreeDOS) is **replaced** by the 386 goal. It is kept here only as
history.

### Other cores (from memory, not verified)

| Core | License | Good | Bad |
|---|---|---|---|
| v86 | BSD 2-clause | Made for the browser, x86-to-WASM JIT, VGA, IDE, Sound Blaster | Rust build; repeatable tests are in doubt |
| DOSBox | GPL v2 | Very good for DOS games | Not a full PC; large C++ code tied to SDL |
| 86Box / PCem | GPL v2 | Accurate period hardware | Heavy, needs original BIOS files, probably slow in a browser |

## v86: what its README says

Source: the README at <https://github.com/copy/v86>, read on 2026-12-12. What was measured is in "Findings".

- **License:** BSD 2-clause. `src/floppy.js/` has parts from QEMU under MIT. Also
  `lib/softfloat` and `lib/zstd` with their own licenses. BSD-2 is compatible with GPL v2.
- **CPU:** about Pentium 4 level. Some protected-mode features are missing (task gates,
  far calls in protected mode, some 16-bit protected mode features, debug registers, some
  exceptions).
- **Hardware:** VGA/SVGA with Bochs VBE, Sound Blaster 16, IDE disk and CD-ROM, floppy
  controller, PS/2 keyboard and mouse, PIT, PIC, CMOS RTC, PCI, NE2000 network, modem.
- It can generate ISO 9660 CD images.
- **Compatibility (README words):** MS-DOS, FreeDOS and Windows 1.01 "run very well";
  Windows 1, 3.x, 95, 98, ME, NT, 2000 "work reasonably well". There is a setup guide,
  `docs/windows-31x.md` (not read yet).
- **State:** the browser API has `save_state()` and `restore_state()`.
- **Node:** the README does not say that the emulator runs under Node.
- **Build:** make, Rust with `wasm32-unknown-unknown`, a clang that matches Rust, Java
  (Closure Compiler, only for the optimized build), a recent Node (24.16 is named).
  `make` builds the debug version, `make all` the optimized one. The v86 tests also need
  nasm, gdb, QEMU and others; they are not needed to build.
- **Prebuilt:** `libv86.js` is on the GitHub releases page, and there is an npm package
  `v86`. The release assets were not checked.
- **BIOS:** the example uses `bios/seabios.bin` and `bios/vgabios.bin` (probably SeaBIOS
  and VGABIOS). **Check the licenses** in v86's `bios/` folder.
- v86 does not accept pull requests or issues written with AI tools, except case by case.
  Our fixes would stay in our copy.

## Ideas for the design (proposals)

- v86 copied into this repository, built from source, so that we can fix it.
- The page starts by itself with FreeDOS (free). The user adds their own MS-DOS and
  Windows 3.11.
- A hard disk to install Windows, and the floppy library.
- Drag files or a ZIP to the page, and the page makes a CD image with them: an easy way
  to install games.
- Later the same shell features as the siblings: disk library with revisions, snapshots,
  WebDAV sync, headless automation API with an MCP server.

## Risks

| Risk | State after phase 0 |
|---|---|
| Speed of old games | v86 runs much faster than a 386. `V86_PCMachine` has a `mips` option that sets the speed (default 50). Not tried with a game. |
| FM (AdLib) music | **Confirmed: v86 makes no FM sound** (finding 2). |
| Node and repeatable runs | **Solved** (finding 3). |
| Build tools | **Solved:** Clang 18 and Rust 1.98 build v86. |
| Proprietary software | MS-DOS and Windows 3.11 are Microsoft's. Never commit them, never put them in test fixtures, never download them. The user supplies them in `roms/user/`. |

## Plan

The same way as `pce_ST` and `pce_MAC`:

0. **Feasibility test**, outside this repository (in a temporary folder).
1. The core as a library, with tests in Node.
2. The web shell, piece by piece: page; library and snapshots; automation and MCP; then
   sync, hard disks, on-screen keyboard and deployment.

## Findings

### 1. Feasibility (2026-12-12; done outside the repository)

- v86 `3d290f2` builds with Clang 18, Rust 1.98 and Java 21 in about 45 s.
- FreeDOS 1.4 (official floppy edition, SHA-256
  `45b1fa7c52dd996c3bfa5e352ffcd410781b952a6ad629f15a4c9ec4bbaefc5a`, not in the
  repository) boots to its installer in Node and in headless Chrome (about 13 s).
- Chrome: about 260 million instructions per second in a compute loop. A 386DX-33 does
  about 10 million.
- BIOS: SeaBIOS and VGABIOS, LGPL v3.

### 2. No FM sound

`src/sb16.js` stores the OPL (AdLib) registers, and nothing plays them.
`src/browser/speaker.js` has two sources only: the PC speaker and the digital (DAC)
output. Many DOS games use FM for music. It needs an OPL3 synthesizer. Candidates, from
memory, licenses not checked: Nuked OPL3 (C, LGPL 2.1), DBOPL from DOSBox (GPL v2),
ymfm (C++, BSD). Not started.

### 3. How runs repeat (`web/js/core/pc_machine.js`)

- `scripts/wrap-core.js` puts v86's library in a factory. The factory gives it local
  `performance`, `Date`, `setTimeout`, `crypto`, `ImageData` and `WebAssembly`. No
  global object changes and v86's source stays as it is.
- **Virtual clock:** time = instructions / (`mips` x 1000) ms, plus the time that a
  halted CPU waits. The host does not use v86's own run loop; it calls `cpu.main_loop()`.
- **JIT:** the factory's `WebAssembly.instantiate` compiles at once. With the normal
  (background) compile, the time when a module was ready could change a run. In a
  browser, synchronous compile of a large module needs a worker.
- **Read the instruction counter through a plain `Uint32Array`.** v86's own view is a
  proxy; reading through it made a program that polls `rdtsc` run about 10 times slower.
- **Two equal starts with equal input give equal state**, also with the JIT.
- **After `loadState` with the JIT**, the run can differ a little from the original run:
  v86 keeps counters of hot code that a snapshot does not have. Two loads into new
  machines give the same run. With `jit: false` a loaded state repeats the original run
  exactly; that mode runs about 68 million instructions per second (JIT: about 300).
- When restoring, set the clock **before** `restore_state`: v86 reads it while it
  restores.
- Disk buffers: v86 writes into the `ArrayBuffer` that it gets. The machine copies every
  image on the way in and on the way out.

### 4. The first page (2026-12-12)

- `web/emulator_worker.js` runs `V86_PCMachine` and sends pictures; `web/js/app/ui.js`
  has the controls. The machine runs the frames that real time asks for; a slow host
  drops time.
- v86 gives text cells and a font, not pixels: `web/js/core/text_screen.js` draws the
  text modes, so Node and the page see the same picture. It does not blink.
- The keyboard goes as PS/2 set 1 scan codes (`web/js/core/keymap.js`). The layout is
  the guest's: the page sends key positions.
- FreeDOS 1.4's boot floppy reaches its installer in about 14 s at 60 pictures per
  second.
- **No sound, and a risk with it:** v86 plays Sound Blaster data when the speaker side
  asks for it (`dac-request-data`). With no speaker, a program that waits for the end of
  a sound may wait for ever. Not tried.

## Patches to v86

A patch is a generic fix, goes in its own commit, comes with a test and is listed here.

| Date | Files | What and why | Test |
|---|---|---|---|
| 2026-12-12 | `src/rust/cpu/cpu.rs` | `TSC_ENABLE_IMPRECISE_BROWSER_WORKAROUND = false`. The workaround for coarse browser clocks keeps the last `rdtsc` value in variables that a snapshot does not save, so a loaded state read other values. The virtual clock does not need it. | `machine.test.js`, "without the JIT a loaded state repeats the original run exactly" |

## Next step

1. **Sound** (PC speaker and Sound Blaster digital), then FM (finding 2). The user's
   choice of priority.
2. The disk library with revisions, snapshots in the page, automation and MCP, sync, as
   in `pce_MAC` (see `PORTING.md` there).

Open: which system the page starts with (FreeDOS in the site means to publish its
license and sources); hard disks larger than memory allows (a snapshot and each read
copy the whole disk).

## Disk library (2026-12-12)

The user asked for it first, to have a test bench.

- `web/js/core/disk_library.js`: floppies, hard disks and CDs in IndexedDB, in chunks of
  256 KB; a chunk that is not stored is zeros. The page and the worker both use it.
  It is new code, not the library of `pce_MAC`: that one holds whole images in memory and
  keeps revisions, which does not work for CDs and large disks.
- The machine reports the parts that the guest wrote (`takeChanges`). The worker saves them
  every 2 s, on eject and on turn off. A tab that closes loses at most the last seconds.
- A disk that runs is locked for other tabs (`navigator.locks`); a CD is not (only read).
- A CD can be changed while the PC runs; a hard disk cannot.
- **Limit: 1 GB for a new hard disk.** Measured in Chrome: a 2 GB image cannot be read back
  into one buffer. Real sizes tried: a 600 MB CD from a file (import 26 s) with a 1 GB
  disk starts in 3 s.
- One copy per disk: "Make a copy" keeps a state that you want to go back to. No revisions,
  no folders, no export of the whole library yet.
- The browser tests open each page with `?library=<name>`, so each has its own library.

## The look of the page (2026-12-12)

The user asked for the layout and style of the sibling projects. Done, from `pce_MAC`:
top bar with help, icon buttons, file buttons, a second toolbar row, the screen fitted to
the window (4:3), the status line, the two fullscreen buttons and the mouse button. Only
the style rules that this page uses were copied. Not ported, because the functions do not
exist yet: library, snapshots, sync, layout schemes, audio, CRT filter, screen keyboard.

New with it:
- **Restart** (`machine.reset()`): a power cycle that keeps the disks. v86 sets its
  instruction counter to zero and reads the time while it restarts, so the virtual clock
  stands still during the restart. Without that, the clock jumped 85 s and the PC stopped.
- **Turn off**: the page keeps drive A and the hard disk, with their changes, for the next
  start. A new choice of file or new disk replaces them.

Order that the user asked for: the look, then tests of the emulator by the user, then the
disk library.

## Distribution (2026-12-12)

`scripts/build-dist.sh` makes `dist/`: the same design as `make-dist.sh` of pce_MAC. It
does not build the core. It also copies the licenses of v86 and SeaBIOS, and it does not
delete a folder that is not empty and not an old site. Checked: a real `dist/`, served by
`python3 -m http.server` from a subfolder, boots a test floppy in Chrome.

Before the site is public: SeaBIOS is LGPL v3 and the project is GPL v2, so the site
must say where the source code is.

## Tests by the user

- 2026-12-12: a Windows 98 boot floppy in drive A and a DOOM ISO in the CD-ROM drive:
  DOOM runs. No sound (there is none yet). No automatic test of this, because the
  software is the user's.

## Not verified

- The disk library in Firefox and Safari; what a browser does when its storage is full.
- The question of the browser before a running tab closes.
- The mouse button of the page (headless Chrome gives no Pointer Lock test here).
- `dist/` on a real Apache server (`.htaccess`).

- Windows 3.11 (needs the user's disks). Installing MS-DOS or FreeDOS on the hard disk.
- DOS games other than DOOM. How fast and smooth DOOM is was not reported.
- Sound of any kind.
- The mouse in the page (Pointer Lock); the machine's mouse is tested in Node.
- Second floppy drive, a snapshot with a large hard disk.
- CD-ROM: the user booted a Windows 98 CD to DOS in the page (2026-12-12). There is
  no automatic test of it, and no Windows 98 installation yet.
- Firefox and Safari.

## Build tools (checked 2026-12-12, Linux Mint 22.3)

| Tool | Version | Note |
|---|---|---|
| Clang | 18.1.3 | `sudo apt install clang` |
| Java | OpenJDK 21 | `sudo apt install default-jre-headless` |
| Rust | 1.98.1, with `wasm32-unknown-unknown` | `rustup target add wasm32-unknown-unknown` |
| Node (from emsdk) | 24.19.0 | `export PATH="$HOME/emsdk/node/24.19.0_64bit/bin:$PATH"` |
| Node (system) | 18.19.1 | Used by the sibling projects. |
| make | 4.3 | |

## Rules taken from the sibling projects

The rules are in `CLAUDE.md` (written 2026-12-12 at the user's request, from the
`CLAUDE.md` files of the siblings, with the same criteria). Two things differ: the
third-party core is vendored, and a shell bug is checked in four projects. The `CLAUDE.md`
files of `pce_ST`, `pce_MAC` and `A8E` still name three projects; change them when this
project has a shell (ask the user first).

## Sibling projects (paths from this folder's parent)

| Folder | What it is | Read for this project |
|---|---|---|
| `pce_MAC` | Macintosh Plus emulator, PCE core. Newest shell. No free ROM, so the page asks the user for files. | `CLAUDE.md`, `implementation/NOTES.md`, `PORTING.md` (how to port the shell), `CORE_API.md`, `WEB.md`, `LIBRARY.md`, `REQUIREMENTS.md`, `REMOTE_LIBRARY_SAFETY.md` |
| `pce_ST` | Atari ST emulator, PCE core. FAT12/FAT16 builders, hard disks, joystick, gamepad. | `CLAUDE.md`, `README.md`, `implementation/NOTES.md`, `WEB.md`, `LIBRARY.md` |
| `A8E` | Atari 800 XL emulator (`jsA8E/`), the origin of the shell. | `CLAUDE.md`, `jsA8E/README.md` |

On 2026-12-12 Claude read the `pce_MAC` notes, requirements, porting plan and core API,
and the `CLAUDE.md` files of the three projects. Of `pce_ST` also the start of its README
and the headings of its notes. Of `A8E` also part of its README.
