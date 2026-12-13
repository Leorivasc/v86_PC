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

// Each test has its own disk library: the profile of the browser is one for all tests.
let libraries = 0;
async function openPage(library = "test-" + ++libraries) {
  const page = await chrome.openPage(base + "/web/index.html?library=" + library);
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

const rect = (page, selector) => page.evaluate(
  `(() => { const r = document.querySelector("${selector}").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right }; })()`);
const visible = async (page, id) => (await rect(page, "#" + id)).width > 0;
const disabled = (page, id) => page.evaluate(`document.getElementById("${id}").disabled`);
// A real click, which the browser accepts as the user's action.
async function press(page, id) {
  const r = await rect(page, "#" + id);
  await page.mouse("mousePressed", r.x + r.width / 2, r.y + r.height / 2, "left");
  await page.mouse("mouseReleased", r.x + r.width / 2, r.y + r.height / 2, "left");
}

test("the toolbar has its style and its icons", async (page) => {
  assert.equal(await page.evaluate("getComputedStyle(document.body).backgroundColor"), "rgb(13, 17, 23)");
  await page.waitFor('document.fonts.check(\'900 16px "Font Awesome 6 Free"\')', 10000, "icon font");
  assert.ok((await rect(page, "#start")).height >= 44);
  assert.equal(await visible(page, "start"), true);
  assert.equal(await visible(page, "pause"), false);
  assert.equal(await disabled(page, "reset"), true);
  assert.equal(await disabled(page, "power"), true);
  await boot(page, sectors.print("x"));
  assert.equal(await visible(page, "start"), false);
  assert.equal(await visible(page, "pause"), true);
  assert.equal(await disabled(page, "reset"), false);
});

test("the screen keeps a 4:3 shape and fits in the window", async (page) => {
  for (let i = 0; i < 5; i++) await click(page, "libraryNew"); // a library with disks
  await page.waitFor('document.querySelectorAll("#libraryList li[data-id]").length === 5', 10000, "disks");
  for (const [width, height] of [[1400, 900], [600, 900], [1400, 500]]) {
    await page.setViewport(width, height, false);
    await page.sleep(300);
    const screen = await rect(page, "#screen");
    assert.ok(Math.abs(screen.width / screen.height - 4 / 3) < 0.02, width + "x" + height + ": " + screen.width + "x" + screen.height);
    assert.ok(screen.right <= width && screen.bottom <= height, width + "x" + height + " is too big");
    assert.ok(screen.height > 200, "not too small: " + screen.height);
    const around = await rect(page, ".screenViewport");
    assert.ok(screen.height <= around.height + 1, width + "x" + height + " is cut: " + screen.height + " in " + around.height);
  }
});

test("the second toolbar row opens and closes", async (page) => {
  assert.equal(await visible(page, "mips"), false);
  await click(page, "btnControlsCollapse");
  assert.equal(await visible(page, "mips"), true);
  await click(page, "btnControlsCollapse");
  assert.equal(await visible(page, "mips"), false);
});

test("the buttons show the names of the chosen files", async (page) => {
  await choose(page, "floppy", sectors.print("x"));
  assert.equal(await page.evaluate('document.getElementById("floppyName").textContent'), "floppy.img");
});

test("restart boots the PC again", async (page) => {
  await boot(page, sectors.print("AGAIN"));
  await screenHas(page, "AGAIN");
  await click(page, "eject");
  await choose(page, "floppy", sectors.print("OTHER"));
  await page.waitFor('document.getElementById("status").textContent === "Floppy inserted."', 10000, "insert");
  await click(page, "reset");
  await screenHas(page, "OTHER");
});

test("power off keeps the hard disk for the next start", async (page) => {
  await page.evaluate('document.getElementById("blank").value = "64"');
  await boot(page, sectors.writeSector(0x80));
  await page.waitFor('V86_PCPage.call("readHardDisk").then((d) => d[1023] === 0xaa)', 30000, "the write");
  await click(page, "power");
  await page.waitFor('document.getElementById("status").textContent.startsWith("The PC is off.")', 10000, "off");
  assert.equal(await disabled(page, "pause"), true);
  await boot(page, sectors.print("x"));
  assert.equal(await page.evaluate('V86_PCPage.call("readHardDisk").then((d) => d[1023])'), 0xaa);
});

test("a new disk choice replaces the disk that was kept", async (page) => {
  await page.evaluate('document.getElementById("blank").value = "64"');
  await boot(page, sectors.writeSector(0x80));
  await page.waitFor('V86_PCPage.call("readHardDisk").then((d) => d[1023] === 0xaa)', 30000, "the write");
  await click(page, "power");
  await page.waitFor('document.getElementById("status").textContent.startsWith("The PC is off.")', 10000, "off");
  await page.evaluate('(() => { const s = document.getElementById("blank"); s.value = "256"; s.dispatchEvent(new Event("change")); })()');
  await boot(page, sectors.print("x"));
  assert.deepEqual(await page.evaluate('V86_PCPage.call("readHardDisk").then((d) => [d.length, d[1023]])'), [256 * 1024 * 1024, 0]);
});

test("the two fullscreen buttons enlarge the screen or the whole page", async (page) => {
  for (const [id, element] of [["btnFullscreen", "screenViewport"], ["btnAppFullscreen", ""]]) {
    await press(page, id);
    await page.waitFor("!!document.fullscreenElement", 5000, id);
    assert.equal(await page.evaluate(element ? "document.fullscreenElement.className" : 'document.fullscreenElement === document.documentElement ? "" : "other"'), element);
    await page.evaluate("document.exitFullscreen()");
    await page.waitFor("!document.fullscreenElement", 5000, "exit");
  }
});
const entries = (page) => page.evaluate('V86_PCPage.library.list().then((all) => all.map((e) => e.kind + ":" + e.name))');
const waitStatus = (page, text) => page.waitFor(
  `document.getElementById("status").textContent.startsWith(${JSON.stringify(text)})`, 30000, text);
const panelNames = (page) => page.evaluate('[...document.querySelectorAll("#libraryList .library-name")].map((e) => e.textContent)');
const inDrive = (page) => page.evaluate('[...document.querySelectorAll("#libraryList li.inDrive .library-name")].map((e) => e.textContent)');
const entryButton = (page, name, action) => page.evaluate(
  `[...document.querySelectorAll("#libraryList li[data-id]")].find((li) => li.querySelector(".library-name").textContent === ${JSON.stringify(name)}).querySelector("[data-action=${action}]").click()`);
// Opens the same library again, as a reload of the page does.
async function reopen(page) {
  const library = new URL(await page.evaluate("location.href")).searchParams.get("library");
  await page.close();
  return openPage(library);
}

test("chosen files go into the library and into their drives, and stay after a reload", async (first) => {
  await choose(first, "floppy", sectors.print("KEPT"));
  await choose(first, "cdrom", new Uint8Array(4096));
  await first.waitFor('document.querySelectorAll("#libraryList li.inDrive").length === 2', 10000, "two disks");
  const page = await reopen(first);
  try {
    await page.waitFor('document.getElementById("floppyName").textContent === "floppy.img"', 10000, "name");
    assert.deepEqual(await inDrive(page), ["floppy.img", "cdrom.img"]);
    await click(page, "start");
    await screenHas(page, "KEPT");
    assert.deepEqual(page.console, []);
  } finally { await page.close(); }
});

test("what the PC writes is saved while it runs, without turning it off", async (first) => {
  await first.evaluate('document.getElementById("blank").value = "64"');
  await boot(first, sectors.writeSector(0x80));
  await first.waitFor(`V86_PCPage.library.list().then((all) => {
    const disk = all.find((e) => e.kind === "hdd");
    return !!disk && V86_PCPage.library.read(disk.id).then((b) => new Uint8Array(b, 0, 1024)[1023] === 0xaa);
  })`, 30000, "saved");
  const page = await reopen(first);
  try {
    assert.deepEqual(await entries(page), ["floppy:floppy.img", "hdd:Disk 64 MB.img"]);
    assert.deepEqual(await inDrive(page), ["floppy.img", "Disk 64 MB.img"]);
  } finally { await page.close(); }
});

test("the library button shows and hides the panel", async (page) => {
  assert.equal(await visible(page, "libraryPanel"), true);
  await click(page, "btnLibrary");
  assert.equal(await visible(page, "libraryPanel"), false);
  await click(page, "btnLibrary");
  assert.equal(await visible(page, "libraryPanel"), true);
});

test("the panel makes a new hard disk and puts it in and out of the drive", async (page) => {
  await page.evaluate('document.getElementById("libraryNewSize").value = "256"');
  await click(page, "libraryNew");
  await page.waitFor('document.querySelectorAll("#libraryList li.inDrive").length === 1', 10000, "new disk");
  assert.deepEqual(await panelNames(page), ["Disk 256 MB.img"]);
  await entryButton(page, "Disk 256 MB.img", "mount");
  await page.waitFor('document.querySelectorAll("#libraryList li.inDrive").length === 0', 10000, "out");
  assert.equal(await page.evaluate('document.getElementById("diskName").textContent'), "Hard disk");
});

test("the panel copies, renames and deletes disks", async (page) => {
  await choose(page, "floppy", sectors.print("x"));
  await page.waitFor('document.querySelectorAll("#libraryList li[data-id]").length === 1', 10000, "added");
  await entryButton(page, "floppy.img", "duplicate");
  await page.waitFor('document.querySelectorAll("#libraryList li[data-id]").length === 2', 10000, "copy");
  await page.evaluate('window.prompt = () => "work.img"; window.confirm = () => true;');
  await entryButton(page, "floppy (2).img", "rename");
  await page.waitFor('document.getElementById("libraryList").textContent.includes("work.img")', 10000, "renamed");
  await entryButton(page, "work.img", "delete");
  await page.waitFor('document.querySelectorAll("#libraryList li[data-id]").length === 1', 10000, "deleted");
  await entryButton(page, "floppy.img", "delete"); // it is in the drive
  await waitStatus(page, "Take the disk out of the drive before you delete it.");
  assert.deepEqual(await panelNames(page), ["floppy.img"]);
});

test("a CD can be changed while the PC runs, a hard disk cannot", async (page) => {
  await boot(page, sectors.print("x"));
  await choose(page, "cdrom", new Uint8Array(4096));
  await waitStatus(page, "CD inserted.");
  await choose(page, "harddisk", new Uint8Array(1024 * 1024));
  await waitStatus(page, "The hard disk goes in when you turn the PC off and on.");
});

test("the same disk cannot run in two tabs", async (first) => {
  await choose(first, "floppy", sectors.print("x"));
  await click(first, "start");
  await waitStatus(first, "Running.");
  const library = new URL(await first.evaluate("location.href")).searchParams.get("library");
  const second = await openPage(library);
  try {
    await second.waitFor('document.getElementById("floppyName").textContent === "floppy.img"', 10000, "name");
    await click(second, "start");
    await waitStatus(second, "floppy.img is in use in another tab.");
    assert.deepEqual(second.console, []);
  } finally { await second.close(); }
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
    if (page) await page.close().catch(() => {});
  }
  await chrome.close();
  server.close();
  console.log("\n" + passed + " passed, " + failed + " failed");
  if (!passed && !failed) console.log("No test matches.");
  process.exit(failed || !(passed + failed) ? 1 : 0);
})();
