# v86_PC

A PC emulator for the browser, for DOS games and programs on a 386 and later, for
example Windows 3.11. The core is [v86](https://github.com/copy/v86), compiled to
WebAssembly.

**Status:** the core works as a library, with tests in Node. There is no web page yet.
See `implementation/NOTES.md`.

## Build

Tested on Linux Mint 22.3 with Rust 1.98, Clang 18, Java 21, make 4.3 and Node 18.

```bash
sudo apt install make clang default-jre-headless wget
rustup target add wasm32-unknown-unknown      # Rust from https://rustup.rs
scripts/build-core.sh                         # about 1 minute -> build/out/
```

The first build downloads Closure Compiler from Maven (v86's Makefile does it).
`NODE_DIR=/path/to/node/bin` chooses another Node.

## Test

```bash
node tests/scripts/build.test.js
node tests/core/machine.test.js               # --only=<part of a name> runs one test
```

## Use the core from Node

`web/js/core/pc_machine.js` creates a PC and steps it. The clock of the machine follows
the instructions that it runs, so runs can repeat. See the comments in that file and
`tests/core/machine.test.js`.

## License

The project's code is under the GNU General Public License, version 2 (`COPYING`). See
`NOTICE.md` for the other works that it includes.
