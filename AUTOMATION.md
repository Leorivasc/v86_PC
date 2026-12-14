# v86_PC automation

An MCP server that controls the PC in the page that is open in Chrome: you and a program
(for example an AI tool) use the same PC.

```text
automation/mcp_server.js   MCP server over stdio
automation/actions.js      the actions
automation/page.js         talks to the page over Chrome's debugging port
tests/automation/          tests in a headless Chrome (~20 s)
```

## Start

1. Start Chrome with `--remote-debugging-port=9222`. Any program on your computer can then
   control that Chrome: use a profile of its own if you do not want that for your own.
2. Open the page, or reload it after an update (Ctrl+Shift+R).
3. Register the server in your client. For Claude Code, `.mcp.json` of this project does
   it: start a session in this folder and accept the server.

```text
node automation/mcp_server.js [--port 9222] [--url TEXT] [--cwd DIR] [--allow-any-path]
```

`--url` chooses the tab when more than one has v86_PC. File paths are relative to `--cwd`
and must stay inside it, unless `--allow-any-path` is given.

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

A PC without a browser that runs the same each time, snapshots, the CD-ROM, the hard-disk
contents, breakpoints and writing to memory.
