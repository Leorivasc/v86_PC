# v86_PC automation

An MCP server with two modes:

- **Page** (default): controls the PC in the page that is open in Chrome. You and a program
  (for example an AI tool) use the same PC.
- **Headless** (`--headless`): a PC in Node, with no browser and no window.

```text
automation/mcp_server.js   MCP server over stdio
automation/actions.js      the actions
automation/page.js         talks to the page over Chrome's debugging port
automation/headless.js     the PC in Node
tests/automation/          tests: mcp (headless Chrome, ~20 s), headless (Node, ~15 s)
```

## Start

1. Start Chrome with `--remote-debugging-port=9222`. Any program on your computer can then
   control that Chrome: use a profile of its own if you do not want that for your own.
2. Open the page, or reload it after an update (Ctrl+Shift+R).
3. Register the server in your client. For Claude Code, `.mcp.json` of this project does
   it: start a session in this folder and accept the server.

```text
node automation/mcp_server.js [--headless] [--port 9222] [--url TEXT] [--cwd DIR] [--allow-any-path]
```

`--url` chooses the tab when more than one has v86_PC. File paths are relative to `--cwd`
and must stay inside it, unless `--allow-any-path` is given.

## Headless PC

It needs only the built core (`scripts/build-core.sh`). `.mcp.json` registers it as
`v86-pc-headless`. The actions are the same, with these differences:

- The time of the PC moves only in `wait`, `measure` and while keys or buttons are tapped.
  `wait` and `measure` count time of the PC, not of your clock. `measure` shows how fast
  your computer runs it (`ms` in the result is real time).
- The same calls give the same state: the clock starts on 1994-01-01, and no real time goes
  in. `debug.getStateHash` compares two runs (RAM and registers).
- There is no disk library: `mountFloppy` takes a `path` (an image of a floppy size), and
  `mountHardDisk` takes `{ unit, path }`. D: needs a C:.
- Disks stay in memory, also over power off. The files do not change.
  `media.saveDisk { disk: "floppyA" | "floppyB" | "hardDisk" | "hardDisk2", out }` writes a
  new file; it does not replace one.
- `power` takes any `mips` (1-1000, default 50) and `memoryMB` (1-512, default 32).

## Actions

One tool, `call_automation { domain, action, args }`.

| Domain | Action | Arguments and result |
|---|---|---|
| system | `getState` | running, paused, status, floppies, CD, hard disks, speed and memory, and the machine: time, frames, instructions, screen, timer |
| | `power` | `{ on, mips, memoryMB, confirm }`. `mips` and `memoryMB` are values of the page's two lists. |
| | `reset` | `{ confirm }` |
| | `pause`, `resume` | |
| | `wait` | `{ ms }` of real time, up to 60 000 |
| | `measure` | `{ ms }` (default 3000): time of the PC in percent of real time, MIPS, pictures per second, timer interrupts asked and given |
| media | `listDisks` | the floppies and hard disks of the libraries: `id`, `name` |
| | `mountFloppy` | `{ drive: 0 \| 1, id }`, or `{ drive, path }`: the file goes into the floppy library |
| | `ejectFloppy` | `{ drive }` |
| | `mountHardDisk` | `{ unit: 0 \| 1, id }` (`id: null` empties the unit). It waits for the next start (`pending`). |
| input | `key` | `{ key, action: "tap" \| "press" \| "release", modifiers, hold }`. `key` is a `KeyboardEvent.code`, or `Ctrl`, `Alt`, `Shift`, `Esc`. |
| | `typeText` | `{ text, hold }`, US layout, up to 2000 characters |
| | `mouse` | `{ dx, dy, buttons: ["left", "right", "middle"] }`, relative |
| | `click` | `{ button, double }` |
| | `releaseAll` | releases keys and buttons |
| debug | `screenText` | the rows of the text screen; empty in graphics modes |
| | `getRegisters` | registers, and if the CPU is in protected mode and paging |
| | `readMemory` | `{ address, length }` (physical, up to 65 536) as `hex` |
| artifacts | `captureScreenshot` | `{ out }`: the picture of the PC as PNG, without the CRT filter |

`power` (on a running PC) and `reset` need `confirm: true`: what the PC has not saved is
lost. Errors start with a code (`no_chrome`, `no_page`, `old_page`, `needs_confirm`,
`path_denied`, `bad_arguments`, `page_error`, ...).

## Not covered (yet)

Snapshots, the CD-ROM, the sound, the files in a disk, breakpoints and writing to memory.
