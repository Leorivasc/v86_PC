"use strict";
// The MCP server on a PC without a browser (--headless).

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { createSession } = require("../../automation/mcp_server.js");
const sectors = require("../core/boot_sectors.js");

const root = path.join(__dirname, "../..");
const tests = [];
const test = (name, run) => tests.push({ name, run });

let work, sessions = [], nextId = 0;

// A new server with its own PC. call() gives the JSON, the image, or { error }.
function open() {
  const session = createSession({ headless: true, cwd: work });
  sessions.push(session);
  const rpc = (method, params) => session.receive({ jsonrpc: "2.0", id: ++nextId, method, params });
  return async (domain, action, args) => {
    const { result, error } = await rpc("tools/call", { name: "call_automation", arguments: { domain, action, args } });
    if (error) return { protocolError: error.message };
    if (result.isError) return { error: result.content[0].text };
    if (result.content[0].type === "image") return { image: result.content[0] };
    return JSON.parse(result.content[0].text);
  };
}

const file = (name, bytes) => { fs.writeFileSync(path.join(work, name), bytes); return name; };
const saved = (name) => fs.readFileSync(path.join(work, name));

// Boots, writes its own boot sector to sector 2 of drive `dl` (00h: A:, 80h: C:), halts.
const writer = (dl) => sectors.floppy([
  0x31, 0xc0, 0x8e, 0xc0,               // es = 0
  0xbb, 0x00, 0x7c,                     // bx = 7C00h
  0xb8, 0x01, 0x03,                     // ah = 3 (write), 1 sector
  0xb9, 0x02, 0x00,                     // cylinder 0, sector 2
  0xba, dl, 0x00,                       // head 0, drive
  0xcd, 0x13,
  0xf4, 0xeb, 0xfd,
]);

async function bootEcho(call) {
  await call("media", "mountFloppy", { path: file("echo.img", sectors.echo()) });
  await call("system", "power", { on: true, memoryMB: 8 });
  await call("system", "wait", { ms: 3000 });
}

test("a floppy from a file boots, and typed text reaches the PC", async () => {
  const call = open();
  await bootEcho(call);
  assert.deepEqual(await call("input", "typeText", { text: "Hi 5!" }), { typed: 5 });
  await call("system", "wait", { ms: 200 });
  assert.ok((await call("debug", "screenText")).rows.join("\n").includes("Hi 5!"));
});

test("the time of the PC moves only when a call asks for it", async () => {
  const call = open();
  await call("system", "power", { on: true, memoryMB: 8 });
  const before = (await call("system", "getState")).machine;
  await new Promise((resolve) => setTimeout(resolve, 100));
  const still = (await call("system", "getState")).machine;
  await call("system", "wait", { ms: 1000 });
  const after = (await call("system", "getState")).machine;
  assert.equal(still.timeMs, before.timeMs);
  assert.equal(after.frames - before.frames, 60);
});

test("a paused PC does not move", async () => {
  const call = open();
  await call("system", "power", { on: true, memoryMB: 8 });
  await call("system", "pause");
  await call("system", "wait", { ms: 500 });
  assert.equal((await call("system", "getState")).machine.frames, 0);
  await call("system", "resume");
  await call("system", "wait", { ms: 500 });
  assert.equal((await call("system", "getState")).machine.frames, 30);
});

test("two runs of the same script end in the same state", async () => {
  const run = async () => {
    const call = open();
    await bootEcho(call);
    await call("input", "typeText", { text: "abc" });
    return (await call("debug", "getStateHash")).hash;
  };
  const first = await run();
  assert.match(first, /^[0-9a-f]{8}$/);
  assert.equal(await run(), first);
});

test("a screenshot is a PNG of the PC's picture, and can go to a file", async () => {
  const call = open();
  await bootEcho(call);
  const answer = await call("artifacts", "captureScreenshot", { out: "shot.png" });
  assert.equal(answer.image.mimeType, "image/png");
  const png = saved("shot.png");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [720, 400]);
});

test("what the PC writes on a floppy stays after power off, and only saveDisk makes a file", async () => {
  const call = open();
  const image = writer(0x00);
  await call("media", "mountFloppy", { path: file("write.img", image) });
  await call("system", "power", { on: true, memoryMB: 8 });
  await call("system", "wait", { ms: 3000 });
  await call("system", "power", { on: false, confirm: true });
  assert.deepEqual(await call("media", "saveDisk", { disk: "floppyA", out: "after.img" }), { bytes: image.length });
  assert.deepEqual(saved("after.img").subarray(512, 1024), Buffer.from(image.subarray(0, 512)));
  assert.deepEqual(saved("write.img"), Buffer.from(image), "the given file does not change");
});

test("a hard disk from a file gets the writes of the PC", async () => {
  const call = open();
  const boot = writer(0x80);
  await call("media", "mountFloppy", { path: file("hdwrite.img", boot) });
  file("c.img", new Uint8Array(8 * 1024 * 1024));
  assert.deepEqual(await call("media", "mountHardDisk", { unit: 0, path: "c.img" }), { pending: false });
  await call("system", "power", { on: true, memoryMB: 8 });
  await call("system", "wait", { ms: 3000 });
  assert.equal((await call("system", "getState")).hardDisks[0], "c.img");
  await call("media", "saveDisk", { disk: "hardDisk", out: "c-after.img" });
  assert.deepEqual(saved("c-after.img").subarray(512, 1024), Buffer.from(boot.subarray(0, 512)));
});

test("measure reports how fast this computer runs the PC", async () => {
  const call = open();
  await bootEcho(call);
  const speed = await call("system", "measure", { ms: 500 });
  assert.equal(speed.timerAskedHz, 18);
  assert.ok(speed.pcTimePercent > 0 && speed.picturesPerSecond > 0);
});

test("bad input is refused", async () => {
  const call = open();
  assert.match((await call("media", "mountFloppy", { path: file("short.img", new Uint8Array(100)) })).error, /^bad_arguments/);
  assert.match((await call("media", "mountFloppy", { id: "x" })).error, /^bad_arguments/);
  assert.match((await call("system", "power", { on: true, mips: 0 })).error, /^bad_arguments/);
  assert.match((await call("input", "key", { key: "KeyA" })).error, /The machine is off/);
  assert.match((await call("media", "saveDisk", { disk: "floppyA", out: "none.img" })).error, /^not_found/);
  file("keep.img", new Uint8Array(1474560));
  await call("media", "mountFloppy", { path: "keep.img" });
  assert.match((await call("media", "saveDisk", { disk: "floppyA", out: "keep.img" })).error, /^path_denied.*exists/);
});

test("over stdio, only the protocol goes to the output", async () => {
  file("echo.img", sectors.echo());
  const child = spawn(process.execPath, [path.join(root, "automation/mcp_server.js"), "--headless", "--cwd", work]);
  let out = "";
  child.stdout.on("data", (data) => (out += data));
  const call = (id, domain, action, args) => child.stdin.write(JSON.stringify(
    { jsonrpc: "2.0", id, method: "tools/call", params: { name: "call_automation", arguments: { domain, action, args } } }) + "\n");
  call(1, "media", "mountFloppy", { path: "echo.img" });
  call(2, "system", "power", { on: true, memoryMB: 8 });
  call(3, "system", "wait", { ms: 2000 });
  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));
  assert.deepEqual(out.trim().split("\n").map((line) => JSON.parse(line).id), [1, 2, 3]);
});

(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-headless-"));
  const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).toLowerCase();
  let failed = 0, passed = 0;
  for (const t of tests) {
    if (only && !t.name.toLowerCase().includes(only)) continue;
    try { await t.run(); passed++; console.log("ok - " + t.name); }
    catch (error) { failed++; console.log("FAIL - " + t.name + "\n" + (error.stack || error)); }
    while (sessions.length) sessions.pop().dispose();
  }
  fs.rmSync(work, { recursive: true, force: true });
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed || !(passed + failed) ? 1 : 0);
})();
