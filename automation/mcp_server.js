#!/usr/bin/env node
"use strict";
// MCP server (stdio, JSON-RPC 2.0, one message per line) for the v86_PC page that is open
// in Chrome, or with --headless for a PC in Node. See AUTOMATION.md.
// Run: node automation/mcp_server.js [--headless] [--port 9222] [--url TEXT] [--cwd DIR] [--allow-any-path]

const path = require("path");
const readline = require("readline");
const { createPage } = require("./page.js");
const { createActions } = require("./actions.js");
const { createHeadlessPage } = require("./headless.js");

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION = "0.1.0";

const ACTIONS = {
  system: "getState, power {on, mips, memoryMB, confirm}, reset {confirm}, pause, resume, wait {ms}, measure {ms}",
  media: "listDisks, mountFloppy {drive: 0|1, id | path}, ejectFloppy {drive}, mountHardDisk {unit: 0|1, id | null}",
  input: "key {key, action: tap|press|release, modifiers, hold}, typeText {text}, mouse {dx, dy, buttons: [left, right, middle]}, click {button, double}, releaseAll",
  debug: "screenText, getRegisters, readMemory {address, length}",
  artifacts: "captureScreenshot {out}",
};

const TOOL = {
  name: "call_automation",
  title: "Call v86_PC Automation",
  description: "Control the v86_PC emulator (a PC for DOS and Windows) that is open in the user's Chrome. " +
    "{ domain, action, args }. " + Object.entries(ACTIONS).map(([domain, list]) => domain + ": " + list).join(". ") +
    ". Keys are KeyboardEvent.code names (KeyA, Enter, ArrowUp, F1) or Ctrl, Alt, Shift, Esc. screenText is empty " +
    "in graphics modes: use captureScreenshot. The user sees and uses the same PC: power off, restart and reset " +
    "need confirm: true, and only do them when the user agrees. A hard disk that is mounted while the PC runs " +
    "waits for the next start.",
  inputSchema: {
    type: "object", additionalProperties: false,
    properties: {
      domain: { type: "string", enum: Object.keys(ACTIONS) },
      action: { type: "string" },
      args: { type: "object", additionalProperties: true },
    },
    required: ["domain", "action"],
  },
};

// The same tool on a headless PC.
const HEADLESS_TOOL = Object.assign({}, TOOL, {
  description: "Control a v86_PC emulator (a PC for DOS and Windows) that runs in this server, with no window. " +
    "{ domain, action, args }. " + Object.entries(ACTIONS).map(([domain, list]) => domain + ": " + list).join(". ") +
    ". Also: media.mountHardDisk {unit, path}, media.saveDisk {disk: floppyA|floppyB|hardDisk|hardDisk2, out}, " +
    "debug.getStateHash. Disks come from files (no library) and stay in memory: the files do not change, saveDisk " +
    "writes a new file. The time of the PC moves only in wait, measure and while keys or buttons are tapped, so " +
    "call wait after a command. mips and memoryMB of power take any value.",
});

const protocolError = (code, message) => Object.assign(new Error(message), { code, protocol: true });

function createSession(options) {
  const tool = options.headless ? HEADLESS_TOOL : TOOL;
  const page = options.headless ? createHeadlessPage() : createPage({ port: options.port || 9222, url: options.url });
  const actions = createActions({
    page, cwd: options.cwd || process.cwd(), confinePaths: options.confinePaths !== false,
  });

  async function callTool(params) {
    if (params.name !== TOOL.name) throw protocolError(-32602, "Unknown tool: " + params.name);
    const { domain, action, args } = params.arguments || {};
    const group = Object.prototype.hasOwnProperty.call(actions, domain) ? actions[domain] : null;
    if (!group || !Object.prototype.hasOwnProperty.call(group, action)) {
      throw protocolError(-32602, "Unknown action: " + domain + "." + action + ". " + JSON.stringify(ACTIONS));
    }
    try {
      const result = await group[action](args || {});
      if (result && result.png) {
        return { content: [
          { type: "image", data: result.png, mimeType: "image/png" },
          { type: "text", text: result.width + "x" + result.height },
        ] };
      }
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: (error.code || "error") + ": " + error.message }] };
    }
  }

  async function handle(message) {
    switch (message.method) {
      case "initialize": {
        const asked = message.params && message.params.protocolVersion;
        return {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "v86_PC", version: VERSION },
        };
      }
      case "ping": return {};
      case "tools/list": return { tools: [tool] };
      case "tools/call": return callTool(message.params || {});
      default: throw protocolError(-32601, "Unknown method: " + message.method);
    }
  }

  // One message at a time, so that two calls never drive the PC together. Gives the
  // response, or null for a notification.
  let queue = Promise.resolve();
  function receive(message) {
    const run = queue.then(async () => {
      if (!message || message.id === undefined) return null;
      try {
        return { jsonrpc: "2.0", id: message.id, result: await handle(message) };
      } catch (error) {
        return { jsonrpc: "2.0", id: message.id, error: { code: error.protocol ? error.code : -32603, message: error.message } };
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  // drain(): waits for the calls that are still in the queue.
  return { receive, drain: () => queue, dispose: () => page.close() };
}

function parseArgs(argv) {
  const options = { confinePaths: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--headless") options.headless = true;
    else if (argv[i] === "--port") options.port = Number(argv[++i]);
    else if (argv[i] === "--url") options.url = argv[++i];
    else if (argv[i] === "--cwd") options.cwd = path.resolve(argv[++i]);
    else if (argv[i] === "--allow-any-path") options.confinePaths = false;
    else throw new Error("Unknown option: " + argv[i]);
  }
  return options;
}

function main() {
  const session = createSession(parseArgs(process.argv.slice(2)));
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch (error) {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    session.receive(message).then((response) => { if (response) send(response); });
  });
  // The end of the input: answer what was asked, then stop.
  lines.on("close", async () => {
    await session.drain();
    await new Promise((resolve) => setImmediate(resolve)); // the last answer goes out
    session.dispose();
    process.stdout.write("", () => process.exit(0));
  });
}

if (require.main === module) main();

module.exports = { createSession };
