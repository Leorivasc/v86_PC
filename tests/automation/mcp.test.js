"use strict";
// The MCP server on the page in a real Chrome.

const assert = require("node:assert/strict");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { start } = require("../../scripts/serve.js");
const { launch } = require("../browser/cdp.js");
const { createSession } = require("../../automation/mcp_server.js");
const sectors = require("../core/boot_sectors.js");

const root = path.join(__dirname, "../..");
const tests = [];
const test = (name, run) => tests.push({ name, run });

let session, work, nextId = 0;
const rpc = (method, params) => session.receive({ jsonrpc: "2.0", id: ++nextId, method, params });
// The answer of one action: its JSON, its image, or { error } with the text.
async function call(domain, action, args) {
  const { result, error } = await rpc("tools/call", { name: "call_automation", arguments: { domain, action, args } });
  if (error) return { protocolError: error.message };
  if (result.isError) return { error: result.content[0].text };
  if (result.content[0].type === "image") return { image: result.content[0] };
  return JSON.parse(result.content[0].text);
}
async function screenHas(text) {
  for (let i = 0; i < 300; i++) {
    const { rows } = await call("debug", "screenText");
    if (rows && rows.join("\n").includes(text)) return true;
    await call("system", "wait", { ms: 100 });
  }
  return false;
}

test("initialize and tools/list describe one tool", async () => {
  const start = await rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.equal(start.result.serverInfo.name, "v86_PC");
  const list = await rpc("tools/list");
  assert.deepEqual(list.result.tools.map((t) => t.name), ["call_automation"]);
  assert.equal(await session.receive({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("an unknown action is a protocol error that lists the actions", async () => {
  const answer = await call("system", "constructor");
  assert.match(answer.protocolError, /Unknown action: system.constructor.*getState/);
});

test("the state of a PC that is off", async () => {
  const state = await call("system", "getState");
  assert.equal(state.running, false);
  assert.equal(state.machine, null);
});

test("a floppy from a file boots, and typed text reaches the PC", async () => {
  fs.writeFileSync(path.join(work, "echo.img"), sectors.echo());
  assert.deepEqual(await call("media", "mountFloppy", { path: "echo.img" }), { name: "echo.img" });
  assert.equal((await call("system", "power", { on: true })).running, true);
  await call("system", "wait", { ms: 3000 });
  assert.deepEqual(await call("input", "typeText", { text: "Hi 5!" }), { typed: 5 });
  assert.ok(await screenHas("Hi 5!"), "the typed text is on the screen");
});

test("a screenshot is a PNG of the PC's picture, and can go to a file", async () => {
  const answer = await call("artifacts", "captureScreenshot", { out: "shot.png" });
  assert.equal(answer.image.mimeType, "image/png");
  assert.equal(fs.readFileSync(path.join(work, "shot.png")).subarray(1, 4).toString(), "PNG");
});

test("measure reports the speed and the timer", async () => {
  const speed = await call("system", "measure", { ms: 500 });
  assert.equal(speed.timerAskedHz, 18);
  assert.ok(speed.pcTimePercent > 50 && speed.pcTimePercent < 150, "time: " + speed.pcTimePercent);
  assert.ok(speed.picturesPerSecond > 0);
});

test("memory and registers are read", async () => {
  assert.equal((await call("debug", "readMemory", { address: 0x7c00, length: 2 })).hex, "30e4");
  assert.equal((await call("debug", "getRegisters")).protectedMode, false);
});

test("power off and reset need confirm, so the user's session is not lost by chance", async () => {
  assert.match((await call("system", "power", { on: false })).error, /^needs_confirm/);
  assert.match((await call("system", "reset")).error, /^needs_confirm/);
  assert.equal((await call("system", "getState")).running, true);
  assert.equal((await call("system", "power", { on: false, confirm: true })).running, false);
});

test("bad input is refused before anything happens", async () => {
  assert.match((await call("input", "typeText", { text: "a€" })).error, /^bad_arguments/);
  assert.match((await call("input", "key", { key: "KeyA" })).error, /The machine is off/);
  assert.match((await call("media", "mountFloppy", { path: "../outside.img" })).error, /^path_denied/);
  assert.match((await call("artifacts", "captureScreenshot", { out: "/tmp/x.png" })).error, /^path_denied/);
});

test("the actions of a headless PC are refused on the page", async () => {
  assert.match((await call("media", "saveDisk", { disk: "floppyA", out: "x.img" })).error, /^headless_only/);
  assert.match((await call("media", "mountHardDisk", { unit: 0, path: "echo.img" })).error, /^headless_only/);
  assert.match((await call("debug", "getStateHash")).error, /^headless_only/);
});

test("without Chrome, or without a tab, the answer says what to do", async () => {
  const free = await new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const ask = async (options) => {
    const other = createSession(options);
    const { result } = await other.receive({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "call_automation", arguments: { domain: "system", action: "getState" } } });
    other.dispose();
    return result.content[0].text;
  };
  assert.match(await ask({ port: free }), /^no_chrome: .*--remote-debugging-port/);
  assert.match(await ask({ port: chromePort, url: "no-such-page" }), /^no_page/);
});

test("the server answers over stdio", async () => {
  const child = spawn(process.execPath, [path.join(root, "automation/mcp_server.js"), "--port", String(chromePort)]);
  const line = new Promise((resolve) => child.stdout.once("data", (data) => resolve(JSON.parse(data))));
  child.stdin.write('{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
  assert.deepEqual(await line, { jsonrpc: "2.0", id: 7, result: {} });
  child.stdin.end();
  await new Promise((resolve) => child.on("exit", resolve));
});

let chromePort;
(async () => {
  const site = await start(0);
  const base = "http://127.0.0.1:" + site.address().port;
  const chrome = await launch();
  work = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-mcp-"));
  let failed = 0, passed = 0;
  try {
    chromePort = chrome.port;
    const page = await chrome.openPage(base + "/web/classic.html?library=mcp");
    await page.waitFor("!!window.V86_PCPage", 20000, "the page");
    session = createSession({ port: chromePort, cwd: work });
    for (const t of tests) {
      try { await t.run(); passed++; console.log("ok - " + t.name); }
      catch (error) { failed++; console.log("FAIL - " + t.name + "\n" + (error.stack || error)); }
    }
    session.dispose();
  } finally {
    await chrome.close();
    site.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
