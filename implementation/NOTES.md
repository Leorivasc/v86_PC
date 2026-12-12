# v86_PC: implementation notes

Read this file before planning. Update it after every improvement.

**Project language: English.** Documentation, UI text, messages, code comments, test
names and commit messages are in English. Conversations may be in any language (the user
writes in Spanish).

## Status (2026-12-12)

- **Planning only. There is no code.** The folder was empty before these notes.
  It has `CLAUDE.md`, `AGENTS.md` and this file, and is now a git repository.
- Build tools for v86 are installed and checked (see "Build tools").
- **Next step: phase 0 (feasibility test). It waits for the user's approval.** The user
  asked to write these notes first.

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

## v86: what is known

Source: the README at <https://github.com/copy/v86>, read on 2026-12-12. **Nothing here
was run or measured yet.**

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

| Risk | Effect | How to check |
|---|---|---|
| Speed of old games | v86 runs as fast as it can; some games from the 1980s run too fast. A speed limiter may be needed. | Phase 0: run an old game. |
| FM (AdLib) music | Claude's memory says that v86 does not synthesize FM well. **Not verified.** Many DOS games use it. This is the largest concern. | Phase 0: play AdLib music. The user judges the sound by ear. |
| Node and determinism | Tests and automation need the core in Node, with a fixed clock and repeatable runs. | Phase 0. |
| Build tools | Clang 18 with Rust 1.98 is not tried yet. | Phase 0: build. |
| Proprietary software | MS-DOS and Windows 3.11 are Microsoft's. | Never commit them, never put them in test fixtures, never download them. The user supplies them (in a folder ignored by git). |

## Plan

The same way as `pce_ST` and `pce_MAC`:

0. **Feasibility test**, outside this repository (in a temporary folder).
1. The core as a library, with tests in Node.
2. The web shell, piece by piece: page; library and snapshots; automation and MCP; then
   sync, hard disks, on-screen keyboard and deployment.

### Phase 0 steps (not started)

1. Download the v86 source (with its BIOS files) from GitHub, and an official FreeDOS
   image.
2. Build it.
3. Boot FreeDOS in Node and in the browser.
4. Test whether the clock and the snapshots allow repeatable tests.
5. Check AdLib music, speed, and the BIOS licenses.
6. Windows 3.11 comes after, when the user gives the disks.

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

## Not verified

Everything about v86 comes from its README or from memory. Nothing was downloaded, built
or run.
