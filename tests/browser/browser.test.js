"use strict";
// The page in headless Chrome. Needs the built core and Chrome or Chromium
// (or CHROME=/path/to/browser). It starts its own server on a free port.

const assert = require("node:assert/strict");
const { start } = require("../../scripts/serve.js");
const { launch } = require("./cdp.js");
const sectors = require("../core/boot_sectors.js");

const tests = [];
const test = (name, run) => tests.push({ name, run });
let chrome, base;

async function openPage() {
  const page = await chrome.openPage(base + "/web/index.html");
  await page.waitFor("!!window.V86_PCPage", 20000, "the page");
  return page;
}

// Gives a file input a file, as the user's choice in the file dialog does.
function choose(page, id, bytes) {
  const data = Buffer.from(bytes).toString("base64");
  return page.evaluate(`(() => {
    const bytes = Uint8Array.from(atob("${data}"), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "${id}.img"));
    const input = document.getElementById("${id}");
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
  })()`);
}

const click = (page, id) => page.evaluate(`document.getElementById("${id}").click()`);
const status = (page) => page.evaluate('document.getElementById("status").textContent');
const screenHas = (page, text) => page.waitFor(
  `V86_PCPage.call("screenText").then((rows) => rows.join("\\n").includes(${JSON.stringify(text)}))`, 30000, text);
// The color of one pixel of the screen.
const pixel = (page, x, y) => page.evaluate(
  `Array.from(document.getElementById("screen").getContext("2d").getImageData(${x}, ${y}, 1, 1).data)`);
const litPixels = (page, width, height) => page.evaluate(
  `document.getElementById("screen").getContext("2d").getImageData(0, 0, ${width}, ${height}).data.filter((v, i) => i % 4 === 0 && v > 100).length`);

async function boot(page, image) {
  await choose(page, "floppy", image);
  await click(page, "start");
  await page.waitFor('document.getElementById("status").textContent === "Running."', 30000, "running");
}

test("the page opens in English with the machine off", async (page) => {
  assert.equal(await page.evaluate("document.title"), "v86_PC");
  assert.match(await status(page), /^Choose a floppy, a hard disk or a CD-ROM/);
  assert.equal(await page.evaluate('document.getElementById("pause").disabled'), true);
  assert.equal(await page.evaluate("V86_PCPage.frames"), 0);
});

test("a floppy from the picker boots and its text is drawn", async (page) => {
  await boot(page, sectors.print("HELLO FROM THE PAGE"));
  await screenHas(page, "HELLO FROM THE PAGE");
  await page.waitFor('document.getElementById("screen").width === 720', 10000, "text size");
  await page.sleep(300);
  assert.ok(await litPixels(page, 171, 16) > 300, "the first line has lit pixels");
  assert.equal(await litPixels(page, 171, 16) < 171 * 16 / 2, true);
});

test("a graphics mode is shown with its size and colors", async (page) => {
  await boot(page, sectors.halfWhite());
  await page.waitFor('document.getElementById("screen").width === 320', 30000, "mode 13h");
  await page.sleep(300);
  assert.deepEqual(await pixel(page, 10, 10), [255, 255, 255, 255]);
  assert.deepEqual(await pixel(page, 10, 150), [0, 0, 0, 255]);
});

test("the keys of the real keyboard reach the PC", async (page) => {
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await page.sleep(500);
  await page.evaluate('document.getElementById("screen").focus()');
  for (const [code, key, vk] of [["KeyH", "h", 72], ["KeyI", "i", 73]]) {
    await page.key("keyDown", code, key, vk);
    await page.key("keyUp", code, key, vk);
  }
  await screenHas(page, "hi");
});

test("pause stops the pictures and resume continues", async (page) => {
  await boot(page, sectors.print("x"));
  await click(page, "pause");
  await page.sleep(300);
  const frames = await page.evaluate("V86_PCPage.frames");
  await page.sleep(500);
  assert.equal(await page.evaluate("V86_PCPage.frames"), frames);
  assert.equal(await status(page), "Paused.");
  await click(page, "pause");
  await page.waitFor(`V86_PCPage.frames > ${frames + 5}`, 10000, "more pictures");
});

test("drive A can be emptied and gets a new floppy while the PC runs", async (page) => {
  await boot(page, sectors.print("first"));
  await click(page, "eject");
  await page.waitFor('document.getElementById("status").textContent === "Drive A is empty."', 10000, "eject");
  assert.equal(await page.evaluate('V86_PCPage.call("readFloppy", 0)'), null);
  await choose(page, "floppy", sectors.print("second"));
  await page.waitFor('document.getElementById("status").textContent === "Floppy inserted."', 10000, "insert");
  assert.equal(await page.evaluate('V86_PCPage.call("readFloppy", 0).then((b) => b.length)'), sectors.FLOPPY_BYTES);
});

test("a new hard disk has the chosen size and the guest writes reach it", async (page) => {
  await page.evaluate('document.getElementById("blank").value = "64"');
  await boot(page, sectors.writeSector(0x80));
  await page.waitFor('V86_PCPage.call("readHardDisk").then((d) => d.length === 64 * 1024 * 1024 && d[1023] === 0xaa)', 30000, "the write");
});

test("a file that is not a floppy gives a message", async (page) => {
  await choose(page, "floppy", new Uint8Array(1000));
  await click(page, "start");
  await page.waitFor('document.getElementById("status").textContent.includes("Not a floppy image")', 30000, "message");
  assert.equal(await page.evaluate('document.getElementById("pause").disabled'), true);
});

(async () => {
  const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).toLowerCase();
  const server = await start(0);
  base = "http://127.0.0.1:" + server.address().port;
  chrome = await launch({});
  let passed = 0, failed = 0;
  for (const t of tests) {
    if (only && !t.name.toLowerCase().includes(only)) continue;
    let page;
    try {
      page = await openPage();
      await t.run(page);
      assert.deepEqual(page.console, []);
      passed++;
      console.log("ok - " + t.name);
    } catch (error) {
      failed++;
      console.log("FAIL - " + t.name + "\n" + (error.stack || error) + (page ? "\n" + page.console.join("\n") : ""));
    }
    if (page) await page.close();
  }
  await chrome.close();
  server.close();
  console.log("\n" + passed + " passed, " + failed + " failed");
  if (!passed && !failed) console.log("No test matches.");
  process.exit(failed || !(passed + failed) ? 1 : 0);
})();
