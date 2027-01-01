# v86_PC: implementation notes

Read this file before planning. Update it after every improvement.

**Project language: English.** Documentation, UI text, messages, code comments, test
names and commit messages are in English. Conversations may be in any language (the user
writes in Spanish).

## Status (2026-12-14)

- **Phase 0 (feasibility): done.** v86 builds, boots FreeDOS in Node and in Chrome, and
  can run repeatably (finding 1).
- **Phase 1 (the core as a library): done.** `scripts/build-core.sh`,
  `web/js/core/pc_machine.js`, tests in Node.
- **Phase 2 (the web shell): in progress.** Done: the page, floppy and hard-disk libraries
  with remote sync, `dist/`, CRT filter, function keys, sound (with FM music). Not done:
  a screen keyboard on `index.html` (the Neon Deck page has one, "Neon Deck page").
  Snapshots: done ("Snapshots").
  MCP on the open page and on a PC without a browser: done ("MCP on the page", "MCP without
  a browser").
- **Used by the user:** DOS 6.22, a CD-ROM driver, Windows 3.1, DOOM and Blood work, with
  Sound Blaster and FM sound. The keyboard and the mouse
  work in Windows for Workgroups 3.11 ("Windows for Workgroups on 2026-12-14"). Blood is playable at 320x200 after "Slow motion in games".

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
| Speed of old games | v86 runs much faster than a 386. `V86_PCMachine` has a `mips` option, the most that the CPU runs (default 50). Games that write into their own code (Build engine) are slow: "Speed: DOS game Blood". |
| FM (AdLib) music | v86 makes no FM sound (finding 2). **Solved** (2026-12-14): "Sound, step 2". |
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
| 2026-12-14 | `src/rust/cpu/cpu.rs` | `LOOP_COUNTER` 100003 -> 10007. The CPU looks at the timers after this many instructions. On a slow host that was several ms, and a game with a fast timer lost interrupts. | `machine.test.js`, "on a slow host the timer of the PC still gives its interrupts" |

## Next step

The user chooses the priority. Candidates:

1. The CD-ROM and snapshots in the automation.
2. Snapshot files (export and import).
3. Speed: about 30 MIPS on the user's computer. The known limits are in v86: code that
   is written while it runs, and the planar VGA writes in JavaScript.

`COMPATIBILITY.md` (2026-12-17) lists what v86 changes for DOS, Windows 3.x, 9x and NT
(memory, `cpuid_level`, ACPI, workarounds in the core, drivers in the guest) and more
candidates (machine profiles, memory, VGA memory, absolute mouse).

Open: which system the page starts with (FreeDOS in the site means to publish its
license and sources); hard disks larger than memory allows (each read copies the whole
disk).

## Snapshots (2026-12-14)

The toolbar has the order of the sibling projects: run, restart, turn off and sound; then the
disks; then the view buttons and the panels (snapshots, floppy library, hard disks). Save and
Load are in the snapshot panel.

One slot in the browser. The user chose that a snapshot keeps the hard disks too: a PC that
is loaded over a changed disk would damage it.

- `saveState({ disks: false })` leaves the hard disks and the CD out of v86's state (v86
  would copy the whole disk into it). The floppies are in the state. The sound that v86 does
  not know (speaker, Sound Blaster, FM registers) goes beside it; without it a game can wait
  for ever for the card. Notes that were on start again.
- `hd_library.js` keeps the record and a copy of each disk, made chunk by chunk in one
  transaction, so the disk is never whole in memory. The copy is not in the list of disks.
- A load restores the disks while the tab holds their locks, then makes a new machine with
  the RAM and speed of the snapshot and loads the state.
- Fixed on the way: after `loadState`, `readHardDisk` gave the disk from before the load,
  floppies that the state brought were not watched for writes, and the sound of the speaker
  was lost.

The user tried the snapshot on 2026-12-14 and it works. The user also says that the CRT
filter works.

Not verified: the time and the space that the copy of a large disk takes, a full browser
storage, Firefox, Safari. If the core cannot read a snapshot (a newer core), the disks are
already restored when the load fails.

Open: on the evening of 2026-12-14 the two CRT tests of the page stopped answering in the
headless Chrome of this computer (Chrome 159), also with the commit before the snapshots
(3c25b5b). Earlier that day the 34 tests passed. The cause is not known. The other 33 tests
pass.

## Libraries as in the sibling projects (2026-12-12)

The user asked for the same function and look as `pce_ST` and `pce_MAC`, hard disks in
their own panel, and no CDs in a library. This replaces the first disk library of the day.

| Part | Files | From |
|---|---|---|
| Floppy library (folders, revisions, trash, packages, contents, add files) | `disk_library.js`, `disk_library_ui.js`, `library_package.js`, `library_archive.js` | `pce_ST`, renamed |
| Floppy images (FAT12) | `floppy_image.js` | `pce_ST` `st_image.js`; 1.44 MB with a PC boot sector |
| Remote sync (WebDAV) | `remote_workspace.js`, `remote_library.js`, `remote_sync_ui.js`, `hd_remote.js` | `pce_ST`, renamed |
| Hard-disk panel | `harddisk_ui.js` | `pce_ST`; the parts that talk to the machine are new |
| Hard-disk store | `hd_library.js` | new: chunks of 256 KB, only changed chunks are saved, up to 1 GB |
| Page layout and style | `index.html`, `style.css` | `pce_MAC` |

- Package files end in `.v86pc`; floppy types are one: `.img` (`.ima`, `.flp`, `.vfd` are
  renamed). Program files (`.prg`) and Pasti images of the ST are removed.
- IndexedDB: `v86_pc_floppy_library` and `v86_pc_hd_library`. The first library of the
  day (`v86_pc_disk_library`) is not read any more; its disks must be added again.
- The CD is a choice of the session: turning the PC off takes it out. A restart for new
  hard disks keeps it.
- D: needs a disk in C: (v86 attaches no second disk alone).
- A running hard disk is locked for other tabs.
- Not ported: snapshots, screen keyboard, sync tests against a real WebDAV server.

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

**Publishing to GitHub Pages (2026-12-15).** Same strategy as pce_MAC and pce_ST: the
workflow `.github/workflows/publish-web.yml` runs on a push to `web_publish` (or by hand),
builds the core, runs the Node suites, runs `build-dist.sh` and deploys `dist/`. `DEPLOY.md`
has the steps and the one-time Pages settings. Differences from the siblings: the build
needs Rust, clang, Java, make and wget (no emsdk); the cache holds Closure Compiler and
Cargo's packages; the library suites run as a glob (`tests/library/*.test.js`) so a new file
is never forgotten. The browser and page-MCP suites need Chrome and run only locally.
`tests/scripts/publish_workflow.test.js` checks the workflow's triggers, order and files.
**Verified (2026-12-15):** the first run built and tested everything; the deploy failed only
because `web_publish` was not allowed in the `github-pages` environment (a repository
setting, `DEPLOY.md`); after the setting, a rerun of the deploy job published the site at
`https://leorivasc.github.io/v86_PC/`. The core and `opl3.wasm` are served as
`application/wasm` and `roms/user/` answers 404. The user checked in the page that the PC
boots from the MS-DOS 6.22 disk 1 and from a Windows 98 boot floppy (the user's own images).
The published `.wasm` is not byte for byte the local one: the toolchain versions are not
pinned (GitHub: Rust stable, its Clang and Java, Node 22; local: Rust 1.98, Clang 18, Java 21,
Node 18).
**Not verified:** Firefox and Safari on the site; remote sync from `github.io` (needs CORS
on the WebDAV server).

Before the site is public: SeaBIOS is LGPL v3 and the project is GPL v2, so the site
must say where the source code is.

## Shell scripts with CRLF in a Windows checkout (2026-12-16)

The user ran `scripts/build-core.sh` from WSL on the Windows checkout: "/bin/bash^M: bad
interpreter". Git for Windows has `core.autocrlf=true`, so the checkout wrote the `.sh` files
with CRLF (the repository has LF). `.gitattributes` now has `*.sh text eol=lf`, as `pce_ST`
and `pce_MAC` have. Test: `tests/scripts/build.test.js`, "the shell scripts of the checkout
have LF line ends" (it failed before the change). An old checkout gets LF only when Git
writes the files again (delete them, then `git checkout -- scripts/`).

Found at the same time, not changed: `tests/scripts/build_dist.test.js` fails on Windows
(also before this change). It compares paths with `\` against paths with `/`. On Linux it
passes.

## Tests by the user

- 2026-12-12: a Windows 98 boot floppy in drive A and a DOOM ISO in the CD-ROM drive:
  DOOM runs. No sound (there was none then). No automatic test of this, because the
  software is the user's.

## Not verified

- The libraries in Firefox and Safari; what a browser does when its storage is full.
- Remote sync against a real WebDAV server (only with the mock of the tests).
- D: in a real DOS or Windows; the panel's upload to and from the server.
- The question of the browser before a running tab closes.
- The mouse button of the page (headless Chrome gives no Pointer Lock test here).
- `dist/` on a real Apache server (`.htaccess`).

- DOS games other than DOOM and Blood. How fast and smooth DOOM is was not reported.
- The smooth clock with Windows, and on a computer that is fast enough for `mips`.
- Sound Blaster with real programs (the user says that sound works); the CRT filter on a
  real GPU.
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

### Windows with WSL (checked 2026-12-16, Ubuntu 26.04)

The second development machine runs Windows; the builds run in WSL on the checkout in
`/mnt/c/...`. On the first build, `build-core.sh` stopped at "cargo is not installed":
Rust, Clang and Java were missing in WSL. After the install (README, "On Windows") the
core built in about 50 s, and the library, scripts, machine, run loop and sound suites
passed in WSL. The browser and MCP suites were not run there.

| Tool | Version |
|---|---|
| Clang | 21.1.8 |
| Java | OpenJDK 25.0.5.1 |
| Rust | 1.100.1 (rustup, in `~/.cargo`), with `wasm32-unknown-unknown` |
| Node | 22.22.1 |
| make | 4.4.1 |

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

## Floppy images with a note at the end (2026-12-12)

The user's `cd-driver-1.25.img` did not mount: it has 1.44 MB plus 1024 bytes of text
(`[FileVersion 002] [Description ...]`) that an imaging program added.

**Decision of the user:** repair the disk file, do not add an exception to the program.
The page accepts only exact floppy sizes. To repair such a file, keep only the size of
the disk: `head -c 1474560 bad.img > good.img`.

## Windows 3.11 for Workgroups stops at its logo (2026-12-13, user's install)

DOS 6.22 and Windows for Workgroups 3.11 install. `win` stops at the logo; `win /n` (no
network) starts. Cause: setup wrote `INTERRUPT=3` for the NE2000 card in
`C:\WINDOWS\PROTOCOL.INI`, but the emulated card (PCI, port 0x300) uses interrupt 10.
With `INTERRUPT=10` in a copy of the disk, Windows starts to the network login box.
This is a setting in the guest: no change to the program. The card has no connection to
any network.

## Mouse floppy and input inside Windows 3.11 (2026-12-13)

- `mouse_6.20.img` is a 720 KB disk in a 1.44 MB file. v86 takes the geometry from the
  file size, so DOS reads the wrong sectors (general failure, then `install` hangs).
  Repaired copy: the first 737280 bytes. With it the installer starts.
- **Open:** in a copy of the user's disk, `win /n` starts, but keyboard and mouse do
  nothing inside Windows. At startup Windows masks IRQ 1 (PIC mask 0x45), writes the
  keyboard command `F3`, and the `FA` answer stays in the controller (status 0x11). It is
  never read, so later keys and all mouse packets wait behind it.
  Not the cause: the moment when `Enter` is released, the JIT, the network card interrupt.
  Not yet checked: whether the user's keyboard works in Windows; upstream v86 reports.

Later on 2026-12-13, tests by the user:

- The same disk in the official v86 demo (copy.sh) also has no keyboard and mouse inside
  Windows, so our wrapper is not the cause of this hang. The demo felt faster and our
  page has input lag when typing: the virtual clock and the run loop are not measured.
- **Windows 3.1 works; Windows for Workgroups 3.11 does not.**

## Speed: the time of the PC on a slow host (2026-12-13)

Measured in the user's Chrome with Windows on the screen at "Pentium" (150 MIPS): the host
ran 35 MIPS. The clock counts instructions, so the time of the PC ran at 23 % of real
time: 14 pictures per second and slow input. Now the page gives `hostNow` to the machine:
a frame gets 12 ms of host time, then the clock moves to the end of the frame. A slow
host runs fewer instructions and keeps the time; runs without `hostNow` (tests) stay
repeatable. Tests in `tests/core/machine.test.js`. The clock is v86's wrapper of this
project only, so the sibling projects are not affected.
Not measured: the input lag after the change, and why the host reaches only 35 MIPS in
Windows (the profile shows the interpreter and the compiler's tables).

Measured after the change (2026-12-13), Windows graphical 640x480 in the user's Chrome:
the time of the PC 99 % of real time (before: 23 %), 60 pictures per second (before: 14),
29 MIPS. The selected speed was 50 MIPS (worked out from the clock, not read), not 150 as
before, so the two runs differ in that setting too. Not verified: input lag.

## Status line and function keys (2026-12-13)

- The status line is in the lower right corner of the screen: on the left it covered the
  DOS prompt.
- F1 to F12 are on a bar over the top of the screen (`web/js/app/function_keys_ui.js`). It
  shows while the pointer is over that band, or 3 seconds after a touch. The keys go the
  same way as the keys of the real keyboard, so Alt and Ctrl held on the keyboard work
  with them.
- With the mouse not captured, a click in the top 56 pixels of the screen area gives the
  keyboard to the screen but does not capture the mouse.
- Not verified: touch devices, Firefox, Safari.

## CRT filter (2026-12-14)

- A button next to the fullscreen buttons. On by default; kept in `v86_pc_crt_enabled`.
- `#crt` is a WebGL2 canvas over `#screen` (`web/js/render/crt.js`). `#screen` stays the 2D
  canvas with the clean picture, the keyboard and the mouse; it is transparent under the CRT.
- The shader is unchanged from the sibling projects, so it also has their composite color
  bleed. The scanlines show only when the picture is large enough (fullscreen).
- Without WebGL2 the button is off and the picture is clean.
- Not verified: a real GPU, Firefox, Safari, the cost in speed with Windows.
- The picture has a black border (3 % on each side): without it the tube corners cut the
  first character, where the DOS prompt is.
- The test Chrome has no WebGL2. The two CRT tests run in a second one that draws in
  software (`glTest`); it is too slow for the whole suite.

## CD-ROM driver in DOS (2026-12-14, user's install)

`MSCDEX.EXE` said "Incorrect DOS version": `AUTOEXEC.BAT` loaded the copy in
`C:\WINDOWS` (1992) and not the one of DOS 6.22 in `C:\DOS`. A setting in the guest; the
user changed the line. No change to the program.

## Sound, step 1 (2026-12-14)

- `web/js/core/audio_mix.js` makes 48000 Hz stereo from the timer's channel 2 (square
  wave) and from the Sound Blaster's digital data, in the time of the PC. The machine asks
  the card for data itself (`feedAudio`), so a program that waits for the end of a sound
  does not wait for ever. The worker sends the samples; `web/js/app/sound.js` plays them.
- Not done: the card's mixer volumes; sound made by toggling
  bit 1 of port 61h while the gate is off (v86 does not report it).
- Tried by the user (2026-12-14): the sound works. Which programs, and if Sound Blaster
  or only the speaker, was not reported.
- Not verified: Firefox, Safari.

## Sound, step 2: FM music (2026-12-14)

The user approved the download of Nuked OPL3 (chosen over an own synthesizer for its
accuracy). The code was read before it was added: it only computes.

- `scripts/build-opl.sh` builds it with clang and Rust's linker (`rust-lld`): no new tool.
  `core/opl_glue.c` has the three calls; `core/shim/` stands in for the C library headers.
- `web/js/core/adlib.js` is the card: the registers, the two timers that games use to find
  it, and the chip. `V86_PCMachine` puts it on ports 388h-38Bh, 220h-223h and 228h-229h,
  over v86's handlers (no change to v86). A read of the status takes 1 us of the PC's time.
- After one second of silence the chip rests, so a PC without music costs nothing.
- The user tried it in their browser (2026-12-14): the Sound Blaster and the FM music work.
- Not verified: the cost in speed on the user's computer.

## Speed: DOS game Blood (2026-12-14)

Measured in the user's Chrome, Blood at 640x480, menu over the 3D view: 27-33 MIPS, 21
pictures per second, the time of the PC 99 % of real time.

Main cause, part of v86: the game engine writes into its own code. v86 then drops the
compiled code of that 4 KB page, and runs it in the interpreter (about 50 % of the time of
the worker; compiled code about 2 %). A test loop in Node on the same computer: 337 MIPS
when the code does not change, 70 MIPS when its page is written, the same as without the
JIT. Not changed.

Part of this project, changed:

- A frame gets 14 ms of host time (before: 12).
- The run loop is in `web/js/core/run_loop.js`. A slow host runs two frames for each
  picture and draws only the second one. Before, it ran about three and drew all of them.
- The loop yields with a message: `setTimeout(fn, 0)` waits 4 ms or more in a browser.

Measured after the change in the user's Chrome, Blood at 320x200 (not the same mode as
before): 60 pictures per second, 36 MIPS, the CPU gets 87 % of the worker (before: 75 %),
idle 1 % (before: 11 %). In this mode about 17 % of the time goes to v86's planar VGA
writes, in JavaScript.

## Slow motion in games (2026-12-14)

After the change above, Blood still moved in slow motion. It asked its timer for 961
interrupts a second and got 307, although the time of the PC was 100 % of real time. The
game moves its world with that timer. Two causes, both fixed:

- A slow host made the clock jump to the end of each frame, and v86 gives one interrupt
  for all the periods of a jump. Now the rate of the clock follows what the host can do
  (`followHost` in `pc_machine.js`), so the time moves smoothly. `mips` is the ceiling.
- v86 looks at the timers every 100003 instructions, several ms on a slow host. Patched
  to 10007 ("Patches to v86"). The speed of the CPU is the same (test loop in Node).

Test: a program counts the interrupts of a 1000 Hz timer on a host of 20 MIPS (before:
181 a second).

Measured in the user's Chrome, in the game at 320x200: 916-939 of 961 interrupts a second
(95-98 %; before: 32 %), 27-32 MIPS, 60 pictures per second sent to the page. The user
says that the game is much better.

## MCP on the page (2026-12-14)

The user wants an AI tool to control the emulator, first the one in their open tab, later
also a headless one. See `AUTOMATION.md`.

- The server talks to Chrome's debugging port and calls `V86_PCPage.control` (`ui.js`),
  which does the same actions as the toolbar and the panels, in the same queue.
- `V86_PCMachine` has `inspect()`, `registers()` and `readMemory()`.
- Power off, restart and reset need `confirm: true`.
- In the user's Chrome (2026-12-14): state, disk lists, screenshot, power on, screen text,
  typing, measure and registers work. Not verified there: mouse, mounting disks; not
  verified: as a server of Claude Code.

## MCP without a browser (2026-12-14)

`--headless`: `automation/headless.js` runs `V86_PCMachine` in Node and answers the same
calls as the page, so `actions.js` drives both. Time moves only when a call asks for it,
with no host clock: the same calls give the same state. Disks come from files and stay in
memory; `saveDisk` writes a new file. See `AUTOMATION.md`.

The server now answers the calls that wait before it stops at the end of its input.

Not tried: the headless PC with the user's Windows disk, and as a server of Claude Code.

## Windows for Workgroups on 2026-12-14

Tried through the MCP server on the user's disk, at 150 MIPS selected: Windows starts,
shows that the network driver did not load, and then the Program Manager. The mouse moves,
Enter and Alt menus work, and Solitaire opens in under 3 s. 24-34 MIPS, 60 pictures per
second, the time of the PC 100 %.

The hang of 2026-12-13 (no keyboard or mouse) did not happen. The cause of the change is
not known: the program changed (timer slice, clock) and the disk may have changed too
(before, the network driver loaded as far as a login box). Not tried: clicks, long use.

## Neon Deck page (2026-12-18)

The user asked for the Neon Deck page of the sibling projects here. Port from pce_ST's
`web/deck.html` and `web/js/deck/`, changed for the PC. Details, files and the rules it
copies from `ui.js`: `implementation/NEON_DECK.md`.

Decisions of the user (2026-12-18):

- **A PC keyboard on the deck** (new code with tests): 101 keys without Print Screen and
  Pause, which `keymap.js` does not send. `index.html` stays without a screen keyboard.
- **Port first, fix the layout later.** The layout problems that are pending in pce_ST,
  pce_MAC and A8E are here too (EMULATION: TELEMETRY covers part of MEDIA; short windows:
  low-row panels below the canvas, SNAPSHOTS over the keypad of the deck keyboard). They
  are to be fixed in the four projects together.

What is different from the sibling decks:

- `deck_machine.js` talks to `emulator_worker.js` itself (there is no app proxy): the
  same commands and events as `ui.js`. The PC does not start by itself (START).
- Screen: a 2D canvas with the worker's picture and the CRT canvas over it, in a 4:3
  frame (`#deckScreenFrame`). F1-F12 in the screen footer.
- MACHINE: START / POWER OFF, PAUSE, RESTART, AUDIO, CRT, MOUSE, FULLSCREEN, and memory and
  speed for the next start. No ROM, no joystick, no turbo.
- MEDIA: A:, B: and the CD-ROM drive. HARD DISKS: 64-1024 MB, empty (the worker writes
  the disks; a change on a running PC waits for a restart). SNAPSHOTS: the one slot of
  `index.html` (SAVE, LOAD).
- TELEMETRY: SPEED % (the PC's time against the real time), MIPS, pictures, IRQ 0 rate,
  and the BIOS data area (conventional memory, video mode, columns and rows, floppy
  drives, hard disks, shift and lock keys).

Bug found by the deck tests, fixed before the commit: the screen stops its mouse events
(so that p5 does not see them), so a `mouseup` listener on `window` never saw the button
go up and the PC kept the button down. The window now listens in the capture phase. The
sibling decks are not affected: they listen for `mouseup` on the screen itself.

Tests: `tests/library/deck_logic.test.js` (34), `tests/browser/deck.test.js` (29, one with
WebGL2 in software).

Not verified: Firefox and Safari, a HiDPI screen, the CRT filter on a real GPU, sound on
the deck, a real WebDAV server from the deck, DOS and Windows programs on the deck.

## Neon Deck layout in short and narrow windows (2026-12-18)

The layout item that was pending in the four projects (see "Neon Deck page" above).

- **Problem:** at the old minimum canvas (1100 x 700) there is not enough room for every
  panel at its minimum size: the side column needs 850 px in EMULATION (MACHINE 200,
  MEDIA 250, TELEMETRY 340), the STORAGE low row needs 620 px (library 320, hard disks
  290). In EMULATION, TELEMETRY covered part of MEDIA; in a short window the low row was
  below the canvas and SNAPSHOTS covered the keypad of the deck keyboard. `deck.html`
  had `overflow: hidden`, so the parts of the canvas outside the window could not be
  reached.
- **Decision (user):** the canvas grows, and the page scrolls in a smaller window. No
  overlap, and every panel keeps its minimum size.
- **Fix:** the same as in pce_ST (its finding 45). `deck_logic.MIN_CANVAS` (1140 x 850)
  is the minimum canvas of Neon Deck. `defaultPanels` has one rule for each column: the
  side column stacks MACHINE, MEDIA and the panel under it; the low row is at least
  220 px high and stays inside the canvas; SNAPSHOTS is always under PANELS. The screen
  follows the window height. `deck.html` has no `overflow` rule now, and the canvas
  margins are 44 px.
- **Tests first:** `tests/library/deck_logic.test.js` (36): every panel inside the canvas
  at its minimum size, no overlap between the visible panels, in 10 window sizes; the
  side column; SNAPSHOTS; EMULATION; the minimum canvas. It passes.
  `tests/browser/deck.test.js` has the new test "a window smaller than the canvas scrolls
  to every panel ..." (from pce_ST, where it failed before the fix).
- **Not verified here:** the browser tests did not run: there is no `build/out/` and Rust
  (`cargo`) is not installed in WSL on this machine, so `scripts/build-core.sh` stops.
- **Not changed:** a layout saved by Neon Deck before this fix keeps its old rectangles;
  choose a preset again to get the new ones.

## Neon Deck panel headers as tabs (2026-12-19)

- **Request (user):** panel headers drawn as a tab in the frame color, from the top-left
  corner, as wide as the title, with a diagonal right edge, not as a full-width strip. In
  the four projects (A8E, pce_MAC, pce_ST, v86_PC), to be reviewed by the user.
- **Change:** in Neon Deck (`neon-deck-starter` commit `f6636b5`): a new option
  `DeckAppConfig.panelHeaderStyle` (`"band"`, the default, or `"tab"`), a per-panel
  `headerStyle`, `DeckPanel.resolveHeaderStyle()` and `DeckAppMainLoop.drawPanelTabFrame()`.
  Only the drawing changes: geometry, saved layout and hit testing are the same. The new
  bundle is copied to `web/vendor/neon-deck/neon-deck.js` (before the copy it was the same
  as `neon-deck-starter` commit `5360274`), and `deck_conf.js` sets `"tab"`.
- **Test first:** `tests/browser/deck.test.js`, "panel headers are drawn as a solid tab
  ...": the page style is `tab` and, in the canvas pixels of DECK TOOLS, the tab is in the
  frame color and the area right of the tab, above the body, is not. It failed before the
  change.
- **Results (Chrome in WSL):** `deck.test.js` 31 passed, library 14 files passed.
- **Not verified:** the other themes than the default one, by eye.

## Neon Deck popups stay in view in a scrolled window (2026-12-20)

- **Request (user):** in `neon-deck-starter`'s new visual tester, the alert and confirm
  popups moved the page to the top; the user asked for a fix, and for the new bundle in the
  four projects.
- **Change:** the Neon Deck bundle comes from `neon-deck-starter` commit `fb83a44`.
  `DeckPopup` puts its box in the middle of the part of the canvas that the window shows,
  not in the middle of the full canvas. Before, in a window smaller than the canvas and
  scrolled, the box was out of view and only the dark cover showed. The same commit also
  fixes two widgets that this deck does not use: the `DeckDataTable` header width and the
  `SignalDialWidget` title, which was drawn over the ring. The bundle is copied to
  `web/vendor/neon-deck/neon-deck.js` (before the copy it was the same as commit `f6636b5`).
- **Test first:** `tests/browser/deck.test.js`, "in a small scrolled window a popup opens in view, and the
  page does not scroll": a 600 x 400 window scrolled to the bottom right; an alert box
  must be inside the window and the scroll position must not change. It failed with the
  old bundle (the box was at -198, -139). The first version read the scroll position too
  early, before the scroll bars came, and failed by 16 px in two projects; it now waits
  for the page to settle.
- **Results (Chrome in WSL):** `deck.test.js` 32 passed.
- **Not verified:** a real touch device, Firefox and Safari.

## The Neon Deck page is the main view (2026-12-30)

- **Request (user):** the Neon Deck page is the main view in the four projects, and the
  former page stays as an alternative. **Decision (user):** rename the files, keep no
  `deck.html`, and point every reference to the new names.
- **Change:** `web/deck.html` is now `web/index.html`; the former `web/index.html` is
  `web/classic.html`. The titles do not change. `scripts/serve.js` (`/` goes to
  `web/index.html`) and the redirect page of `scripts/build-dist.sh` do not change, so both
  open the deck. The MACHINE panel of the deck has a CLASSIC button (after FULLSCREEN, so
  no list covers it): after a confirmation it opens `classic.html` with the same URL
  options. The classic view has a deck link, `#linkDeckView`, next to the layout buttons
  (style `.viewSwitchLink` in `web/style.css`). The deck's storage keys do not depend on
  the file name (`pageKey`). The comments in `web/js/deck/` and the tests now say
  `classic.html` for the classic view and `index.html` for the deck.
- **MCP on the page:** `automation/page.js` looks for a tab titled `v86_PC`, and
  `V86_PCPage` comes from `ui.js`, so the MCP server on the page needs the classic view
  (`web/classic.html`). `README.md` says so. Not changed.
- **Tests changed for the new names (not weakened):** `browser.test.js` and
  `tests/automation/mcp.test.js` open `/web/classic.html`; `deck.test.js` opens
  `/web/index.html` for the deck and `/web/classic.html` where it checks the classic
  view. `tests/scripts/build_dist.test.js` counts the 30 files of the classic view in
  `classic.html` (the same file under its new name).
- **New tests:** `deck.test.js`, "the deck is the main view: CLASSIC opens classic.html
  after a confirmation, and classic.html links back"; `build_dist.test.js`, every file that
  the main view (the deck, 21 files with its worker) loads is in `dist/`.
- **Results (Chrome in WSL, 8 GB):** library 14 files, scripts 4 files and the publish
  workflow passed; `deck.test.js` 33 passed (peak Chrome memory 2.8 GB). Run alone,
  "what the PC writes on a floppy goes into its library entry" passed; under load it had
  failed. `browser.test.js` cannot finish: Chrome passes 6 GB and WSL stops answering
  (WSAETIMEDOUT). This is not caused by this change: HEAD does the same (5 GB after 4
  tests). With each test alone, HEAD passed 27 of 33 and this change 23 of 33; the
  failures change from run to run (memory, time-outs), and "restart boots the PC again"
  fails in both. `mcp.test.js` and `headless.test.js` were not run.
- **Open problem (before this change):** the classic view uses too much memory in
  `browser.test.js`. The other projects stay at 1.7-2.4 GB in their browser suites, and
  the deck of this project at 2.8 GB with the same core and worker, so the cause is
  probably in the classic view (`web/js/app/`) or in these tests. To do: measure
  `classic.html` without the tests (CRT on and off), then compare heap snapshots.
- **Not verified:** a real phone, Firefox and Safari. The published site changes only
  when the user publishes it.

## The layout preset follows the window (2026-12-30)

- **Request (user):** when the window goes to fullscreen and back, the layout preset fits
  the new size. **Decision (user):** make it an automatic feature of Neon Deck
  (`neon-deck-starter`), so every Neon Deck application gets it, and then use it here.
  Before, only the canvas followed the window; the panels kept the rectangles of the
  window where the preset was chosen.
- **Neon Deck:** a page can give `fitPanels(view, context)`. The framework fits the panels
  at start, on each `windowResized` and on `resetLayout()`, until the user drags or
  resizes a panel (saved as `layoutFitted`). `fitLayout()` applies it again. A refit
  changes only the rectangles, not the visibility.
- **Change:** `web/vendor/neon-deck/neon-deck.js` is the new bundle (built from the
  `neon-deck-starter` commit `4795963`). `web/js/deck/deck_panels.js` gives
  `fitPanels` (`deck_logic.defaultPanels` of the preset in use for the window size), and
  `applyLayoutPreset` calls `fitLayout()` in place of `applyPanelLayout`,
  `syncPanelBoundComponents` and `saveLayoutState`.
- A layout saved before this change is kept as it is (it can be a layout made by hand); it
  follows the window after the next preset choice.
- **New test:** `deck.test.js`, "the preset follows the window (fullscreen on and off)
  until the user drags a panel". With the old `deck_panels.js` it fails ("timed out
  waiting for: STORAGE for 1920x1080").
- **Results (Chrome in WSL):** `deck.test.js` 34 passed. The other suites were not
  run: they do not load the deck.
- **Not verified:** the real Fullscreen API in headless Chrome (the test changes the window
  size, which sends the same `resize` event); Firefox and Safari.

## The deck's library EXPORT gave the text "undefined" (2026-12-30)

- **Report (user, on A8E):** the deck's library EXPORT downloads one file with the text
  "undefined". The same code is in this project's deck.
- **Cause:** `web/js/deck/deck_machine.js` `exportLibrary` read `result.bytes`. The deck's
  library is on the main thread (`web/js/core/disk_library.js`), and its export gives an
  ArrayBuffer in `buffer`. `new Blob([undefined])` is the text "undefined", so EXPORT and
  WORKSPACE always gave a 9-byte `.v86pc` file. `classic.html` was not affected: its
  `packageBytes` takes both.
- **Fix:** `packageBytes(result)` in `deck_machine.js` (bytes, else
  `new Uint8Array(buffer)`, else an error in the DATA FEED).
- **New test:** `deck.test.js`, "EXPORT and WORKSPACE download a ZIP package (.v86pc), not
  the text 'undefined'". Before the fix it failed: "library.v86pc: a ZIP package, got
  {... size: 9, head: [117,110,100,101]}".
- **Results (Chrome in WSL):** `deck.test.js` 34 passed, 1 failed.
- **Flaky test (before this change):** "memory and speed are for the next start; the PC
  starts with them" fails with "the running PC keeps its speed: 2.986173 !== 50", alone
  (\`--only\`) too. It fails the same way with the code of \`a121346\` and of \`bed5aa0\`
  (before the layout fit), so this change does not cause it. It passed earlier on
  2026-12-30 in the same WSL machine. Not investigated: the speed value is read from a
  running PC, so it depends on the machine load. The new export test passes alone and in
  the suite.

## Rename a disk of the library (2026-12-31)

- **Report (user, on A8E):** after import and export with duplicate disks, there is no way to
  rename a disk in the library (only folders). The plan was agreed with the user for the four
  projects.
- **Core:** `renameFile(id, name)` in `web/js/core/disk_library.js`. The name is normalized;
  the extension stays (a name without one gets the old one). A name
  that another disk of the same folder has is refused, case-insensitive
  (`disk_library_duplicate`). `metaModified` is set, so remote sync carries the rename
  (`applyMetadata` already takes renames). A mounted floppy stays in its drive.
- **Deck:** RENAME renames the selected disk, or else the selected folder, to the NAME field.
  The DATA FEED logs "Renamed X to Y".
- **Classic view:** a pen button on each disk row (`prompt` for the name). The action column
  was 112px with a cell of `width: 11em` (132px), so a sixth button already went to a second
  line. Now the column is 176px, the buttons do not wrap, and the list minimum width is 576px
  (was 512px). Measured in Chrome on A8E (same CSS): one line, row 26px.
- **New tests:** `tests/library/disk_library.test.js` (rename, mounted disk, extension,
  duplicate, blank name, unknown id, manifest); `deck.test.js`, "RENAME renames the selected
  floppy (it stays in its drive); classic.html renames with the pen of its row". The test opens
  `classic.html` with the same URL options (`location.search`), so the page uses the test's own
  libraries (`?library=`).
- **Results (Chrome and Node 22 in WSL):** `disk_library.test.js` passed; `deck.test.js`
  36 passed; `browser.test.js` the five library tests (`--only=library`) passed.
- **Full `browser.test.js`, not finished:** the WSL machine stopped answering twice during it
  (the second time after "the keys of the real keyboard reach the PC"), with 7.3 GB free at
  the start. Not investigated; the five tests that use the classic library pass alone.
- **Not verified:** a rename carried by remote sync to a second machine.
