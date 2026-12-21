# CLAUDE.md

v86_PC is a PC emulator for the browser. It runs DOS games and
programs on a 386, for example Windows 3.11. It follows its sibling projects: an
emulation core compiled to WebAssembly, with the web shell (disk library, snapshots,
WebDAV sync, automation). The core is v86.

Read `implementation/NOTES.md` before planning and update it after every improvement. It
has the status, the decisions, the open questions and the next step.

## Project rules

- **Everything that goes into the repository is in English**: documentation, UI
  text, messages, code comments, test names and commit messages. We may talk in
  another language.
  **Language simplicity**: use simple English as in ASD-STE100, so that explanations
  are easy to read.
- **No external dependencies** in the project's code. Use Node's standard library
  and what is already in the repo. There is no `npm install` step. The emulation core is
  third-party code: it is copied into the repository, not installed. The tools that
  build it (Rust, Clang, Java) are build requirements and go in `README.md`.
- **Compatibility fixes are generic.** Never patch for one application or game.
- **Never push or merge** unless I ask.
- **Names:** the prefix for names, globals and storage keys is `V86_PC` / `v86_pc_`.
  No reference to jsA8E/A8E, pce_ST or pce_MAC may be introduced in the files that ship and run (code,
  UI text, comments, storage keys, paths). Developer documents (`CLAUDE.md`,
  `implementation/*.md`) may name the sibling projects. Attribution goes in `NOTICE.md`
  only.
- **Shell fixes go to all projects.** The web shell (library, sync, proxy, worker,
  renderer, automation) also lives in the sibling projects `../pce_ST`, `../pce_MAC` and
  `../A8E` (`jsA8E/`). When I give you a bug in the shell, find the same code in the
  others and say if it is affected. If it is, apply the fix there too, changed for that
  project's names and with its own regression test, `NOTES.md` entry and test run.
  Follow the rules of each project's own `CLAUDE.md`. Use the working projects, never a
  read-only copy.
- **Changes to third-party code** (the core) are generic fixes, go in their own commit,
  come with a test, and are listed in `implementation/NOTES.md`. Prefer the project's
  own layer when a change can live there.
- **Proprietary software is copyrighted** (MS-DOS, Windows 3.11, IBM and other
  proprietary BIOS files, games). Never commit it, never put it in test fixtures, never
  download it. The user keeps it in `roms/user/` (ignored by git). Free software (for
  example FreeDOS or a free BIOS) may be included only with its license and its notice.
- **Copies of sibling source** used for the port (`reference/`) are **read-only**. Do not
  edit, build, serve or test them. Copy from them into the project, rename and adapt, and
  record what was copied (`implementation/PORTING.md`).

## Project commands

Prerequisite: the core must be built (`scripts/build-core.sh`, about 1 minute; it needs
Rust with the WASM target, clang, Java, make and Node; see `README.md`). Run everything
from the repo root.

| Suite | Command | Time |
|---|---|---|
| Libraries, sync and the deck's logic (14 files) | `for t in tests/library/*.test.js; do node $t \|\| exit 1; done` | seconds |
| Scripts and key map (4 files) | `for t in build build_dist keymap serve; do node tests/scripts/$t.test.js \|\| exit 1; done` | seconds |
| Machine in Node (38 tests) | `node tests/core/machine.test.js` | ~20 s |
| Run loop in Node (5 tests) | `node tests/core/run_loop.test.js` | ~1 s |
| Sound in Node (8 tests) | `node tests/core/audio.test.js` | ~10 s |
| Page in real Chrome (35 tests) | `node tests/browser/browser.test.js` | ~2 min |
| Neon Deck page in real Chrome (32 tests) | `node tests/browser/deck.test.js` | ~1 min |
| MCP server on the page (12 tests) | `node tests/automation/mcp.test.js` | ~20 s |
| MCP server without a browser (10 tests) | `node tests/automation/headless.test.js` | ~15 s |
| Publish workflow (7 tests) | `node tests/scripts/publish_workflow.test.js` | seconds |

- **One test:** `--only=<part of its name>` (machine, run loop, sound and browser suites).
- **Everything:** run the suites above in order; stop at the first failure.
- Add new suites to this table.

If commands don't work or tests are missing, tell me instead of guessing.

## Core rule: leave it better than you found it

- **New code** must come with tests in the same change.
- **Code you modify** gets tests for the behavior you touched, even if it had none before.
- **Code you don't touch:** leave it alone. Do not add tests or refactor
  unrelated code unless I ask.
- **Code ported from a sibling project** is new code here: it comes with its tests (port
  the matching tests and adapt them).
- Some things cannot be tested here (real touch devices, Firefox, Safari, the CRT
  filter on a real GPU, how the sound is heard). When your change depends on one of them,
  say what was not verified in your summary and in `NOTES.md` ("Not verified").

## Bugs: regression test first

1. Write a test that reproduces the bug and confirm it **fails**.
2. Fix the code.
3. Confirm the test passes and the rest of the suite still passes.

## Before refactoring untested code

1. First write tests that capture the **current** behavior (even if it looks odd).
2. Confirm they pass **before** changing anything.
3. Refactor and confirm they still pass.
4. If you find behavior that looks like a bug, report it. Don't silently "fix" it during a refactor.

## What a good test looks like here

- Test behaviors: happy path, edge cases (0, empty, exact limits), invalid input.
- Arrange / Act / Assert, one behavior per test, descriptive names (in English).
- Assert concrete expected values with `assert.equal(total, 180)` or
  `assert.deepEqual(...)` (`node:assert/strict`), not just truthiness.
- Use Node's built-in `assert` and the project's own harnesses. Do not add a test
  framework.
- Mock only external dependencies (network, WebDAV, time). Never mock the emulator
  core to test the core.
- Make sure the test **can fail**: break the code on purpose, or check the opposite case.
- Machine tests are deterministic: advance emulated time, never `setTimeout`/real time,
  and use a fixed clock. `V86_PCMachine` does this; after `loadState` see its header.
- Screens are checked with pixel ratios in regions, not with exact hashes of the
  picture, so that a core update does not break every test.
- Browser tests: wait for the event or state you need, don't read state right after an
  action; leave no data behind (`localStorage`, IndexedDB); keep timing thresholds loose.
- A test that needs the user's files prints `NOT RUN` without them. `NOT RUN` is not a
  pass: say so in your summary.

## Hard rules

- **Never modify, delete, skip, or weaken an existing test to make it pass.**
  If you think a test is wrong, stop and explain why.
- Always run the tests before saying a task is done, and show the result.
- If existing tests are already failing before your change, tell me which ones.
  Don't fix or hide them unless asked.
- **Flaky tests:** if a test fails and you suspect timing, rerun that one test with
  `--only=`. If it passes, report it as flaky (name, the message and that it passed
  on rerun); do not call it fixed and do not change it.
