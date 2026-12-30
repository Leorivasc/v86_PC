"use strict";
// The page in headless Chrome. Needs the built core and Chrome or Chromium
// (or CHROME=/path/to/browser). It starts its own server on a free port.

const assert = require("node:assert/strict");
const { start } = require("../../scripts/serve.js");
const { launch } = require("./cdp.js");
const sectors = require("../core/boot_sectors.js");

const tests = [];
const test = (name, run) => tests.push({ name, run });
// A test that needs WebGL2 runs in a second Chrome that draws it in software. That is slow,
// so the other tests run without WebGL2, with the CRT filter off.
const glTest = (name, run) => tests.push({ name, run, gl: true });
let chrome, base;

// Each test has its own disk library: the profile of the browser is one for all tests.
let libraries = 0;
async function openPage(library = "test-" + ++libraries) {
  const page = await chrome.openPage(base + "/web/classic.html?library=" + library);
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

// Makes an empty hard disk in the hard-disk panel and puts it in C:.
async function newDisk(page, megabytes) {
  await page.evaluate(`(() => {
    if (document.getElementById("hardDiskPanel").hidden) document.getElementById("btnHardDisks").click();
    document.querySelector(".hd-size").value = "${megabytes}";
  })()`);
  const count = await page.evaluate('document.querySelectorAll(".hd-item").length');
  await page.waitFor('!document.querySelector(".hd-create").disabled', 10000, "panel ready");
  await page.evaluate('document.querySelector(".hd-create").click()');
  await page.waitFor(`document.querySelectorAll(".hd-item").length === ${count + 1} && !document.querySelector(".hd-mount-c").disabled || document.querySelectorAll(".hd-item").length === ${count + 1}`, 30000, "created");
  await page.evaluate(`[...document.querySelectorAll(".hd-item")].pop().querySelector(".hd-mount-c").click()`);
  await page.waitFor('!document.querySelector(\'.hd-unit[data-unit="0"] .hd-unmount\').disabled', 30000, "in C:");
}
const diskByte = (page) => page.evaluate('V86_PCPage.call("readHardDisk", 0).then((d) => [d.length / 1048576, d[1023]])');
const written = (page) => page.waitFor('V86_PCPage.call("readHardDisk", 0).then((d) => d[1023] === 0xaa)', 30000, "the write");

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

const keysShown = 'document.getElementById("functionKeys").classList.contains("visible")';
const centerOf = async (page, selector) => {
  const r = await rect(page, selector);
  return [r.x + r.width / 2, r.y + r.height / 2];
};

test("the function keys show over the top of the screen, and F1 to F12 reach the PC", async (page) => {
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".functionKey")].map((b) => b.textContent)'),
    Array.from({ length: 12 }, (_, i) => "F" + (i + 1)));
  await boot(page, sectors.functionKeys());
  await screenHas(page, "Booting from Floppy");
  await page.sleep(500);
  assert.equal(await page.evaluate(keysShown), false);
  await page.mouse("mouseMoved", ...await centerOf(page, "#functionKeys"));
  await page.waitFor(keysShown, 3000, "shown");
  await page.evaluate('document.getElementById("screen").focus()');
  for (let i = 1; i <= 12; i++) {
    const [x, y] = await centerOf(page, `.functionKey[data-code=F${i}]`);
    await page.mouse("mouseMoved", x, y);
    await page.mouse("mousePressed", x, y, "left");
    await page.mouse("mouseReleased", x, y, "left");
  }
  await screenHas(page, "LMNOPABCDEFG");
  assert.equal(await page.evaluate("document.activeElement.id"), "screen", "the keyboard stays on the screen");
  assert.equal(await page.evaluate('document.querySelectorAll(".functionKey.pressed").length'), 0);
  const bar = await rect(page, "#functionKeys");
  await page.mouse("mouseMoved", bar.x + bar.width / 2, bar.y + bar.height + 60);
  await page.waitFor("!" + keysShown, 3000, "hidden");
});

test("the status line is in the lower right corner of the screen", async (page) => {
  await boot(page, sectors.print("x"));
  const line = await rect(page, "#status");
  const area = await rect(page, ".screenViewport");
  assert.ok(area.x + area.width - (line.x + line.width) <= 10, "at the right edge");
  assert.ok(area.y + area.height - (line.y + line.height) <= 10, "at the bottom edge");
  assert.ok(line.x > area.x + area.width / 2, "not on the left, where the DOS prompt is");
});

// The brightness of one point of the CRT picture; x and y are parts of its size (0 to 1).
const crtLight = (page, x, y) => page.evaluate(`V86_PCPage.crtPixel(${x}, ${y}).slice(0, 3).reduce((a, b) => a + b) / 3`);

glTest("the CRT filter draws the picture of the PC, the right way up", async (page) => {
  await boot(page, sectors.halfWhite());
  await page.waitFor('document.getElementById("screen").width === 320', 30000, "mode 13h");
  await page.sleep(300);
  assert.equal(await page.evaluate('document.getElementById("btnCrt").getAttribute("aria-pressed")'), "true");
  assert.ok(await visible(page, "crt"), "the CRT picture is shown");
  assert.ok(await crtLight(page, 0.5, 0.25) > 150, "white in the top half");
  assert.ok(await crtLight(page, 0.5, 0.75) < 40, "black in the bottom half");
  // A black border keeps the corners of the picture inside the round tube: the DOS prompt
  // is in a corner.
  assert.ok(await crtLight(page, 0.5, 0.015) < 40, "the border");
  assert.ok(await crtLight(page, 0.5, 0.07) > 150, "the picture inside the border");
  const screen = await rect(page, "#screen"), crt = await rect(page, "#crt");
  assert.ok(Math.abs(screen.x - crt.x) <= 2 && Math.abs(screen.y - crt.y) <= 2, "over the screen");
  assert.ok(Math.abs(screen.width - crt.width) <= 2 && Math.abs(screen.height - crt.height) <= 2, "the same size");
  // The picture stays when the PC is paused and the window changes its size.
  await click(page, "pause");
  await page.sleep(300);
  await page.setViewport(800, 700);
  await page.sleep(300);
  assert.ok(await crtLight(page, 0.5, 0.25) > 150, "still drawn");
});

glTest("the CRT button gives a clean image, and the choice is kept", async (first) => {
  assert.equal(await visible(first, "crt"), true);
  await click(first, "btnCrt");
  assert.equal(await visible(first, "crt"), false);
  assert.equal(await first.evaluate('getComputedStyle(document.getElementById("screen")).opacity'), "1");
  const page = await reopen(first);
  try {
    assert.equal(await page.evaluate('document.getElementById("btnCrt").getAttribute("aria-pressed")'), "false");
    assert.equal(await visible(page, "crt"), false);
    await click(page, "btnCrt");
    assert.equal(await visible(page, "crt"), true);
  } finally {
    await page.evaluate('localStorage.removeItem("v86_pc_crt_enabled")');
    await page.close();
  }
});

const soundSeconds = (page) => page.evaluate("V86_PCPage.sound.played() / 48000");

test("the sound of the PC reaches the page, and the button mutes it", async (first) => {
  await choose(first, "floppy", sectors.speakerTone());
  await press(first, "start"); // a real click: the browser then allows sound
  await first.waitFor("V86_PCPage.sound.played() > 24000", 30000, "half a second of sound");
  assert.equal(await first.evaluate("V86_PCPage.sound.state()"), "running");
  await click(first, "btnAudio");
  assert.equal(await first.evaluate('document.getElementById("btnAudio").getAttribute("aria-pressed")'), "false");
  const before = await soundSeconds(first);
  await first.sleep(500);
  assert.equal(await soundSeconds(first), before, "nothing while muted");
  const page = await reopen(first);
  try {
    assert.equal(await page.evaluate('document.getElementById("btnAudio").getAttribute("aria-pressed")'), "false");
  } finally {
    await page.evaluate('localStorage.removeItem("v86_pc_audio_enabled")');
    await page.close();
  }
});

test("the FM music of the PC reaches the page", async (page) => {
  await choose(page, "floppy", sectors.fmNote());
  await press(page, "start");
  await page.waitFor("V86_PCPage.sound.played() > 24000", 30000, "half a second of sound");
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

const enabled = (page, id) => page.waitFor(`!document.getElementById("${id}").disabled`, 30000, id);
const openSnapshots = (page) => page.evaluate(
  'if (document.getElementById("snapshotPanel").hidden) document.getElementById("btnSnapshots").click()');
const saveSnapshot = async (page) => {
  await openSnapshots(page);
  await click(page, "btnSnapshotSave");
  await page.waitFor('document.getElementById("status").textContent.startsWith("Snapshot saved")', 30000, "saved");
};
const loadSnapshot = async (page) => {
  await openSnapshots(page);
  await enabled(page, "btnSnapshotLoad");
  await page.evaluate('document.getElementById("status").textContent = ""');
  await click(page, "btnSnapshotLoad");
  await page.waitFor('document.getElementById("status").textContent.startsWith("Snapshot loaded")', 30000, "loaded");
};
test("the snapshot button opens a panel that tells what the slot holds", async (page) => {
  const text = (id) => page.evaluate(`document.getElementById("${id}").textContent`);
  assert.equal(await page.evaluate('document.getElementById("snapshotPanel").hidden'), true);
  await click(page, "btnSnapshots");
  assert.equal(await page.evaluate('document.getElementById("snapshotPanel").hidden'), false);
  assert.equal(await text("snapshotState"), "Empty");
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await click(page, "btnSnapshotSave");
  await page.waitFor('document.getElementById("snapshotState").textContent === "Saved"', 30000, "slot");
  await click(page, "btnSnapshots");
  assert.equal(await page.evaluate('document.getElementById("snapshotPanel").hidden'), true);
});

const type = (page, codes) => page.evaluate(`V86_PCPage.call("key", ${JSON.stringify(codes)})`);

test("a snapshot brings the screen back, also after the page is loaded again", async (first) => {
  assert.equal(await first.evaluate('document.getElementById("btnSnapshotLoad").disabled'), true);
  await boot(first, sectors.echo());
  await screenHas(first, "Booting from Floppy");
  await first.sleep(300);
  await type(first, [0x23, 0xa3, 0x17, 0x97]); // h, i
  await screenHas(first, "hi");
  await saveSnapshot(first);
  await type(first, [0x2c, 0xac]); // z
  await screenHas(first, "hiz");
  const second = await openPage("test-" + libraries);
  await loadSnapshot(second);
  await screenHas(second, "hi");
  assert.equal(await second.evaluate('V86_PCPage.call("screenText").then((r) => r.join("").includes("hiz"))'), false);
  await type(second, [0x2d, 0xad]); // x: the PC runs on
  await screenHas(second, "hix");
});

test("loading a snapshot puts the hard disk back, after the user agrees", async (page) => {
  await newDisk(page, 64);
  await click(page, "start");
  await page.waitFor('document.getElementById("status").textContent === "Running."', 30000, "running");
  await saveSnapshot(page); // the disk is empty
  await click(page, "power");
  await page.waitFor('document.getElementById("status").textContent === "The PC is off."', 30000, "off");
  await boot(page, sectors.writeSector(0x80)); // writes to C:
  await written(page);

  await page.evaluate("window.confirm = () => false");
  await enabled(page, "btnSnapshotLoad");
  await click(page, "btnSnapshotLoad");
  await page.sleep(500);
  assert.equal((await diskByte(page))[1], 0xaa, "refused: nothing changes");

  await page.evaluate("window.confirm = () => true");
  await loadSnapshot(page);
  assert.equal((await diskByte(page))[1], 0);
});

test("a snapshot with a CD asks for the same CD before it loads", async (page) => {
  const image = new Uint8Array(64 * 2048);
  await choose(page, "cdrom", image);
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await saveSnapshot(page);
  await click(page, "power"); // the CD leaves the drive
  await page.waitFor('document.getElementById("status").textContent === "The PC is off."', 30000, "off");
  await enabled(page, "btnSnapshotLoad");
  await click(page, "btnSnapshotLoad");
  await page.waitFor('document.getElementById("status").textContent === "Put the CD cdrom.img in the drive first."', 30000, "asks");
  assert.equal(await page.evaluate('document.getElementById("start").hidden'), false, "still off");
  await choose(page, "cdrom", image);
  await loadSnapshot(page);
  await type(page, [0x2d, 0xad]); // x
  await screenHas(page, "x");
});

test("a new hard disk has the chosen size and the guest writes reach it", async (page) => {
  await newDisk(page, 64);
  await boot(page, sectors.writeSector(0x80));
  await written(page);
  assert.deepEqual(await diskByte(page), [64, 0xaa]);
});

test("a file that is not a floppy gives a message", async (page) => {
  await choose(page, "floppy", new Uint8Array(1000));
  await page.waitFor('document.getElementById("status").textContent.includes("Not a floppy image")', 30000, "message");
  assert.equal(await page.evaluate('document.getElementById("floppyName").textContent'), "Floppy A");
  assert.equal(await page.evaluate('V86_PCPage.floppies.listAllFiles().length'), 0);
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
  await newDisk(page, 64); // both panels, with something in them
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

const off = async (page) => {
  await click(page, "power");
  await page.waitFor('document.getElementById("status").textContent === "The PC is off."', 30000, "off");
};

test("power off keeps what the PC wrote on the hard disk and on the floppy", async (page) => {
  await newDisk(page, 64);
  await boot(page, sectors.writeSector(0x80));
  await written(page);
  await off(page);
  assert.equal(await disabled(page, "pause"), true);
  await boot(page, sectors.writeSector(0x00));
  assert.equal((await diskByte(page))[1], 0xaa);
  await page.waitFor('V86_PCPage.call("readFloppy", 0).then((d) => d[1023] === 0xaa)', 30000, "floppy write");
  await off(page);
  assert.equal(await page.evaluate('V86_PCPage.floppies.listAllFiles()[0].bytes[1023]'), 0xaa);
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
const waitStatus = (page, text) => page.waitFor(
  `document.getElementById("status").textContent.startsWith(${JSON.stringify(text)})`, 30000, text);
const floppyNames = (page) => page.evaluate('V86_PCPage.floppies.listAllFiles().map((e) => e.name)');
const name = (page, id) => page.evaluate(`document.getElementById("${id}").textContent`);
// Opens the same libraries again, as a reload of the page does.
async function reopen(page) {
  const library = new URL(await page.evaluate("location.href")).searchParams.get("library");
  await page.close();
  return openPage(library);
}

test("a chosen floppy goes into the library and stays in its drive after a reload; a CD does not", async (first) => {
  await choose(first, "floppy", sectors.print("KEPT"));
  await choose(first, "cdrom", new Uint8Array(4096));
  await waitStatus(first, "cdrom.img is in the CD-ROM drive.");
  assert.deepEqual(await floppyNames(first), ["floppy.img"]);
  await first.sleep(500);
  const page = await reopen(first);
  try {
    await page.waitFor('document.getElementById("floppyName").textContent === "floppy.img"', 10000, "name");
    assert.equal(await name(page, "cdName"), "CD-ROM");
    assert.deepEqual(await page.evaluate("V86_PCPage.hardDisks.list()"), []);
    await click(page, "start");
    await screenHas(page, "KEPT");
    assert.deepEqual(page.console, []);
  } finally { await page.close(); }
});

test("what the PC writes on the hard disk is saved while it runs", async (first) => {
  await newDisk(first, 64);
  await boot(first, sectors.writeSector(0x80));
  await first.waitFor(`V86_PCPage.hardDisks.list().then((all) => V86_PCPage.hardDisks.read(all[0].id))
    .then((b) => new Uint8Array(b, 0, 1024)[1023] === 0xaa)`, 30000, "saved");
  const page = await reopen(first);
  try {
    assert.equal(await page.evaluate("V86_PCPage.hardDisks.getMounts().then((m) => !!m[0] && !m[1])"), true);
  } finally { await page.close(); }
});

test("a CD is used once: turning the PC off takes it out", async (page) => {
  await boot(page, sectors.print("x"));
  await choose(page, "cdrom", new Uint8Array(4096));
  await waitStatus(page, "CD inserted.");
  assert.equal(await name(page, "cdName"), "cdrom.img");
  await off(page);
  assert.equal(await name(page, "cdName"), "CD-ROM");
});

test("a floppy goes into B: from the library and comes out again", async (page) => {
  await boot(page, sectors.print("x"));
  await page.evaluate(`V86_PCPage.floppies.createBlankFloppy("second.img")
    .then((e) => V86_PCPage.floppies.mountFile(e.id, 1))`);
  assert.equal(await page.evaluate('V86_PCPage.call("readFloppy", 1).then((b) => b.length)'), sectors.FLOPPY_BYTES);
  await page.evaluate(`V86_PCPage.floppies.unmountFile(V86_PCPage.floppies.listAllFiles().find((e) => e.name === "second.img").id)`);
  assert.equal(await page.evaluate('V86_PCPage.call("readFloppy", 1)'), null);
});

test("the two layouts and the two panel buttons show and hide the panels", async (page) => {
  assert.deepEqual([await visible(page, "diskLibraryPanel"), await visible(page, "hardDiskPanel")], [true, false]);
  await click(page, "btnLayoutEmulation");
  assert.equal(await visible(page, "diskLibraryPanel"), false);
  await click(page, "btnHardDisks");
  assert.deepEqual([await visible(page, "diskLibraryPanel"), await visible(page, "hardDiskPanel")], [true, true]);
  await click(page, "btnDiskLibrary");
  assert.equal(await visible(page, "diskLibraryPanel"), false);
  await click(page, "btnHardDisks");
  assert.equal(await visible(page, "hardDiskPanel"), false);
});

test("a hard disk mounted while the PC runs waits for a restart, which the dialog offers", async (page) => {
  await choose(page, "cdrom", new Uint8Array(4096));
  await boot(page, sectors.print("x"));
  await newDisk(page, 64);
  assert.equal(await page.evaluate('document.querySelector(".hd-restart-dialog").open'), true);
  assert.equal(await page.evaluate('V86_PCPage.call("readHardDisk", 0)'), null);
  await page.evaluate('document.querySelector(".hd-restart-now").click()');
  await page.waitFor('V86_PCPage.call("readHardDisk", 0).then((d) => !!d).catch(() => false)', 30000, "restarted");
  assert.equal(await name(page, "cdName"), "cdrom.img");
});

test("the same hard disk cannot run in two tabs", async (first) => {
  await newDisk(first, 64);
  await click(first, "start");
  await waitStatus(first, "Running.");
  const library = new URL(await first.evaluate("location.href")).searchParams.get("library");
  const second = await openPage(library);
  try {
    await click(second, "start");
    await waitStatus(second, "Hard disk.img is in use in another tab.");
    assert.deepEqual(second.console, []);
  } finally { await second.close(); }
});

const panelClick = (page, selector) => page.evaluate(`document.querySelector("#diskLibraryPanel ${selector}").click()`);

test("the floppy library makes a blank floppy, adds files to it and lists them", async (page) => {
  await page.evaluate('window.prompt = () => "work.img"');
  await panelClick(page, ".disklib-new-floppy-btn");
  await page.waitFor('V86_PCPage.floppies.listAllFiles().length === 1', 10000, "blank floppy");
  await page.waitFor('!!document.querySelector(".disklib-list .fa-folder-open")', 10000, "row");
  await page.evaluate('document.querySelector(".disklib-list .fa-folder-open").closest("button").click()');
  await page.waitFor('!document.querySelector(".disklib-atr-view").hidden', 10000, "contents");
  await page.evaluate(`(() => { const t = new DataTransfer(); t.items.add(new File(["hello"], "note.txt"));
    const i = document.querySelector(".disklib-atr-add-files-input"); i.files = t.files; i.dispatchEvent(new Event("change")); })()`);
  await page.waitFor('document.querySelector(".disklib-atr-list").textContent.includes("NOTE.TXT")', 10000, "the file");
});

test("the floppy library exports itself as one package", async (page) => {
  await choose(page, "floppy", sectors.print("x"));
  await page.waitFor('V86_PCPage.floppies.listAllFiles().length === 1', 10000, "floppy");
  const bytes = await page.evaluate(`V86_PCPage.floppies.exportPackage({}).then((r) => {
    const b = new Uint8Array(r.buffer || r.bytes); return [b[0], b[1], b.length > 1474560, r.fileName || r.name]; })`);
  assert.deepEqual(bytes, [0x50, 0x4b, true, "library.v86pc"]);
});

test("the remote sync settings open from the library", async (page) => {
  await panelClick(page, ".disklib-remote-settings-btn");
  assert.equal(await page.evaluate('document.querySelector(".remoteSyncDialog").open'), true);
});

(async () => {
  const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).toLowerCase();
  const server = await start(0);
  base = "http://127.0.0.1:" + server.address().port;
  const chromes = {};
  const browser = async (gl) => (chromes[gl] = chromes[gl] || await launch(gl ? { args: ["--enable-unsafe-swiftshader"] } : {}));
  let passed = 0, failed = 0;
  for (const t of tests) {
    if (only && !t.name.toLowerCase().includes(only)) continue;
    let page;
    try {
      chrome = await browser(!!t.gl);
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
  for (const each of Object.values(chromes)) await each.close();
  server.close();
  console.log("\n" + passed + " passed, " + failed + " failed");
  if (!passed && !failed) console.log("No test matches.");
  process.exit(failed || !(passed + failed) ? 1 : 0);
})();
