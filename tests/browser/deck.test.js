"use strict";
// Tests of web/index.html (the Neon Deck page) in a real (headless) Chrome.
//
// Usage:  node tests/browser/deck.test.js [--only=text]
// Requirements: as tests/browser/browser.test.js (scripts/build-core.sh already run and
// Chrome/Chromium installed, or CHROME=/path/to/browser). It starts its own server.
//
// The deck draws on a p5 canvas, so tests read its state through the page globals:
// V86_PCDeckMachine (the bridge), V86_PCDeckPanels (the panels), V86_PCDeckHardDisks,
// V86_PCDeckTelemetry, V86_PC_LIBRARY, V86_PC_HD_LIBRARY and DeckAppMainLoop (Neon Deck).
// Input goes through real mouse and key events where the behavior is about input; a spy
// on the worker messages records the scan codes and the mouse packets that the PC gets.
//
// The PC boots the small boot sectors of tests/core/boot_sectors.js. Each page has its
// own libraries ("?library=deck-N"); each test clears the page's local storage at the end.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { start } = require("../../scripts/serve.js");
const { launch } = require("./cdp.js");
const sectors = require("../core/boot_sectors.js");

const tests = [];
function test(name, fn, options) { tests.push(Object.assign({ name: name, fn: fn }, options || {})); }
// A test that needs WebGL2 runs in a second Chrome that draws it in software.
function glTest(name, fn) { test(name, fn, { gl: true }); }

let base = "";
let chrome = null;
let libraries = 0;

const b64 = function (bytes) { return Buffer.from(bytes).toString("base64"); };

const PAGE_HELPERS = `
  window.__bytes = function (b64) { return Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); }); };
  window.__file = function (name, b64) { return new File([__bytes(b64)], name); };
  // The client point at the center of a panel (p5 canvas coordinates + canvas offset).
  window.__panelCenter = function (key) {
    var p = DeckAppMainLoop.layoutManager.getDrawablePanels().find(function (q) { return q.key === key; });
    var c = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
    return { x: c.left + p.x + p.w / 2, y: c.top + p.y + p.h / 2 };
  };
  window.__canvasPoint = function (x, y) {
    var c = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
    return { x: c.left + x, y: c.top + y };
  };
  window.__launcher = function (label) {
    var b = V86_PCDeckPanels.panels.launchers.find(function (l) { return l.label === label; });
    return __canvasPoint(b.x + b.w / 2, b.y + b.h / 2);
  };
  // DECK TOOLS ("tools") is Neon Deck's own panel; the presets do not hide it.
  window.__visible = function () {
    return DeckAppMainLoop.layoutManager.getDrawablePanels().map(function (p) { return p.key; }).sort().join(',');
  };
  // Records the keyboard and mouse messages to the worker: a key message as its scan codes
  // in hex ("1e", "e0 48"), a mouse message as [dx, dy, buttons].
  window.__spyInput = function () {
    window.__keys = []; window.__mouse = [];
    var post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (message && message.command === 'key') __keys.push(message.args.map(function (b) { return b.toString(16).padStart(2, '0'); }).join(' '));
      if (message && message.command === 'mouse') __mouse.push(message.args.slice());
      return post.call(this, message, transfer);
    };
    return true;
  };
  window.__screenText = function () {
    return V86_PCDeckMachine.call('screenText').then(function (rows) { return rows.join('\\n'); });
  };
  window.__feed = [];
  V86_PCDeckMachine.setLogSink(function (e) { __feed.push(e.source + ': ' + e.message); });
  true;
`;

// Pages open with the CRT filter off unless the query says otherwise. Pages a test leaves
// open (because it failed) are closed by the runner.
const openPages = new Set();

async function openDeck(options) {
  const opts = options || {};
  const library = opts.library || "deck-" + ++libraries;
  const page = await chrome.openPage(base + "/web/index.html?library=" + library + (opts.query === undefined ? "&crt=0" : opts.query));
  page.library = library;
  openPages.add(page);
  const close = page.close;
  // keepData: the next page of the test reads the same local storage.
  page.close = async function (keepData) {
    openPages.delete(page);
    if (!keepData) await page.evaluate("localStorage.clear(); true").catch(function () { /* gone */ });
    return close();
  };
  await page.waitFor("document.readyState === 'complete' && window.V86_PCDeckPanels && DeckAppMainLoop.layoutManager && V86_PCDeckMachine.state.booted", 20000, "deck loaded");
  await page.waitFor("window.V86_PC_LIBRARY && V86_PC_LIBRARY.isRestored()", 15000, "library restored");
  await page.evaluate(PAGE_HELPERS);
  return page;
}

async function openIndex(library) {
  const page = await chrome.openPage(base + "/web/classic.html?library=" + library);
  openPages.add(page);
  const close = page.close;
  page.close = function () { openPages.delete(page); return close(); };
  await page.waitFor("!!window.V86_PCPage", 20000, "index loaded");
  return page;
}

// Puts a floppy in A: through the library and turns the PC on.
async function boot(page, image) {
  await page.evaluate("V86_PCDeckMachine.insertFloppyBytes('boot.img', __bytes('" + b64(image) + "'), 0).then(function () { return V86_PCDeckMachine.start(); }).then(function () { return true; })");
  await page.waitFor("V86_PCDeckMachine.isRunning()", 30000, "running");
}

function screenHas(page, text) {
  return page.waitFor("__screenText().then(function (t) { return t.indexOf(" + JSON.stringify(text) + ") >= 0; })", 30000, text);
}

// Drops a file on a panel through the bridge (the resolver maps the point to the panel).
function dropOn(panelKey, name, bytes) {
  return "(function(){var p=__panelCenter('" + panelKey + "');return V86_PCDeckMachine.dropFiles([__file(" + JSON.stringify(name) +
    ",'" + b64(bytes) + "')],p.x,p.y).then(function(){return true;});})()";
}

async function clickCanvas(page, point) {
  await page.mouse("mouseMoved", point.x, point.y);
  await page.mouse("mousePressed", point.x, point.y, "left");
  await page.mouse("mouseReleased", point.x, point.y, "left");
}

async function noPageErrors(page) {
  const bad = page.console.filter(function (l) { return /EXCEPTION|error:/i.test(l); });
  assert.deepEqual(bad, [], "errors in the console");
}

const blankFloppy = function () { return new Uint8Array(sectors.FLOPPY_BYTES); };

// ---- the page ----

test("the deck page loads in English with the WORK preset, the PC off and no errors", async function () {
  const page = await openDeck();
  const ui = await page.evaluate(`({
    title: document.title, lang: document.documentElement.lang,
    visible: __visible(),
    p5: !!document.querySelector('#cnv canvas.p5Canvas'),
    screenInHost: document.querySelector('#deckScreenHost > #deckScreenFrame > canvas#screen') !== null,
    crtInHost: document.querySelector('#deckScreenFrame > canvas#crt') !== null,
    pageKey: window.DeckAppConfig.pageKey,
    running: V86_PCDeckMachine.isRunning(),
    status: V86_PCDeckMachine.statusText(),
    start: V86_PCDeckPanels.machine.buttons[0].getLabel(),
  })`);
  assert.equal(ui.title, "v86_PC Neon Deck");
  assert.equal(ui.lang, "en");
  assert.equal(ui.visible, "feed,library,machine,media,panels,screen,snapshots,tools");
  assert.deepEqual([ui.p5, ui.screenInHost, ui.crtInHost], [true, true, true]);
  assert.equal(ui.pageKey, "v86_pc_deck");
  assert.equal(ui.running, false, "the PC does not start by itself");
  assert.match(ui.status, /^Choose a floppy, a hard disk or a CD-ROM/);
  assert.equal(ui.start, "START");
  await page.sleep(500);
  await noPageErrors(page);
  await page.close();
});

test("the deck is the main view: CLASSIC opens classic.html after a confirmation, and classic.html links back", async function () {
  const page = await openDeck();
  assert.equal(await page.evaluate("location.pathname"), "/web/index.html");
  const search = await page.evaluate("location.search");
  const point = await page.evaluate("(function(){var p=DeckAppMainLoop.panelWidgets.find(function(e){return e.key==='machine';}).widget;" +
    "var b=p.buttons.find(function(t){return t.label==='CLASSIC';});" +
    "var c=document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();" +
    "return {x:c.left+b.x+b.w/2,y:c.top+b.y+b.h/2};})()");
  await clickCanvas(page, point);
  await page.waitFor("DeckAppMainLoop.popupManager.isOpen()", 5000, "the confirmation");
  await page.evaluate("DeckAppMainLoop.popupManager.close(true); true");
  await page.waitFor("location.pathname === '/web/classic.html' && document.readyState === 'complete' && !!window.V86_PCPage", 20000, "the classic view");
  assert.equal(await page.evaluate("location.search"), search, "the URL options go with the page");
  assert.equal(await page.evaluate("document.getElementById('linkDeckView').getAttribute('href')"), "index.html");
  await page.evaluate("document.getElementById('linkDeckView').click(); true");
  await page.waitFor("location.pathname === '/web/index.html' && window.DeckAppMainLoop && DeckAppMainLoop.layoutManager", 20000, "the deck again");
  await page.close();
});

test("START boots the floppy in A:; the status line and the button follow; POWER OFF turns the PC off", async function () {
  const page = await openDeck();
  await boot(page, sectors.print("HELLO FROM THE DECK"));
  await screenHas(page, "HELLO FROM THE DECK");
  assert.match(await page.evaluate("V86_PCDeckMachine.statusText()"), /^Running \(32 MB, 50 MIPS\)\.$/);
  assert.equal(await page.evaluate("V86_PCDeckPanels.machine.buttons[0].getLabel()"), "POWER OFF");
  await page.waitFor("V86_PCDeckMachine.state.frames > 0 && document.getElementById('screen').width === 720", 10000, "a text picture");
  await page.evaluate("V86_PCDeckMachine.power().then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.isRunning()"), false);
  assert.equal(await page.evaluate("V86_PCDeckMachine.statusText()"), "The PC is off.");
  assert.deepEqual(await page.evaluate("V86_PCDeckMachine.floppyInfo(0)"), { name: "boot.img", modified: false }, "the floppy stays in A:");
  await noPageErrors(page);
  await page.close();
});

test("panel headers are drawn as a solid tab as wide as the label, not as a full-width band", async function () {
  const page = await openDeck();
  // Only DECK TOOLS stays visible, so that no other panel covers its header.
  const result = await page.evaluate(`(function () {
    var m = DeckAppMainLoop;
    var panels = m.layoutManager.getDrawablePanels();
    var styles = panels.map(function (p) { return p.resolveHeaderStyle ? p.resolveHeaderStyle(m.config.panelHeaderStyle) : 'none'; });
    panels.forEach(function (p) { if (p.key !== 'tools') m.setPanelVisibility(p.key, false); });
    return { pageStyle: m.config.panelHeaderStyle || '', styles: Array.from(new Set(styles)) };
  })()`);
  assert.equal(result.pageStyle, "tab");
  assert.deepEqual(result.styles, ["tab"]);
  await page.sleep(300);
  const px = await page.evaluate(`(function () {
    var p = DeckAppMainLoop.layoutManager.getPanel('tools');
    var c = document.querySelector('#cnv canvas.p5Canvas');
    var d = c.width / c.getBoundingClientRect().width;
    var ctx = c.getContext('2d');
    function at(x, y) { return Array.from(ctx.getImageData(Math.round(x * d), Math.round(y * d), 1, 1).data.slice(0, 3)); }
    var f = UI.panelFrame || UI[p.accent] || UI.line;
    return { frame: [f[0], f[1], f[2]], tab: at(p.x + 4, p.y + 16), band: at(p.x + p.w - 8, p.y + 6),
      body: at(p.x + p.w - 8, p.y + 40) };
  })()`);
  function near(a, b) { return a.every(function (v, i) { return Math.abs(v - b[i]) <= 40; }); }
  assert.ok(near(px.tab, px.frame), "the tab is solid in the frame color: " + px.tab + " vs " + px.frame);
  assert.ok(!near(px.band, px.frame), "right of the tab, above the body, there is no header: " + px.band);
  assert.ok(!near(px.body, px.frame), "the body is not in the frame color: " + px.body);
  await noPageErrors(page);
  await page.close();
});

test("the screen sits in the SCREEN panel with a 4:3 picture and follows the panel", async function () {
  const page = await openDeck();
  await page.sleep(300);
  const box = await page.evaluate(`(function () {
    var r = V86_PCDeckPanels.screen.rect;
    var host = document.getElementById('deckScreenHost');
    var c = document.getElementById('screen').getBoundingClientRect();
    return { rect: r, left: parseInt(host.style.left, 10), top: parseInt(host.style.top, 10), w: parseInt(host.style.width, 10),
      h: parseInt(host.style.height, 10), cw: c.width, ch: c.height, display: host.style.display };
  })()`);
  assert.deepEqual([box.left, box.top, box.w, box.h], [box.rect.x, box.rect.y, box.rect.w, box.rect.h]);
  assert.ok(Math.abs(box.cw / box.ch - 4 / 3) < 0.01, "aspect " + (box.cw / box.ch));
  assert.ok(box.cw >= box.rect.w - 1 || box.ch >= box.rect.h - 1, "the picture fills the width or the height");
  assert.equal(box.display, "");
  await page.evaluate("DeckAppMainLoop.setPanelVisibility('screen', false); true");
  await page.waitFor("document.getElementById('deckScreenHost').style.display === 'none'", 3000, "screen hidden");
  await page.evaluate("DeckAppMainLoop.setPanelVisibility('screen', true); true");
  await page.waitFor("document.getElementById('deckScreenHost').style.display === ''", 3000, "screen shown again");
  await page.close();
});

test("a panel moved over the screen is cut out of the screen; a popup hides the screen", async function () {
  const page = await openDeck();
  await page.sleep(300);
  assert.equal(await page.evaluate("document.getElementById('deckScreenHost').style.clipPath"), "", "no cut at first");
  await page.evaluate(`(function () {
    var p = DeckAppMainLoop.layoutManager.getDrawablePanels().find(function (q) { return q.key === 'feed'; });
    var s = V86_PCDeckPanels.screen.rect;
    p.x = s.x + 20; p.y = s.y + 30; DeckAppMainLoop.syncPanelBoundComponents(); return true;
  })()`);
  await page.waitFor("/evenodd/.test(document.getElementById('deckScreenHost').style.clipPath)", 3000, "clip path");
  assert.match(await page.evaluate("document.getElementById('deckScreenHost').style.clipPath"), /M 20 30 H /);
  await page.evaluate("window.__answer = window.NeonDeck.confirm({ title: 'TEST', message: 'Hello' }); true");
  await page.waitFor("document.getElementById('deckScreenHost').style.display === 'none'", 3000, "hidden under the popup");
  await page.evaluate("DeckAppMainLoop.popupManager.close(false); true");
  await page.waitFor("document.getElementById('deckScreenHost').style.display === ''", 3000, "shown after the popup");
  await page.close();
});

// ---- input ----

test("keys typed on the screen reach the PC as scan codes, not a deck text field", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await page.evaluate("__spyInput(); V86_PCDeckPanels.library.nameInput.focused = true; document.getElementById('screen').focus(); true");
  for (const [code, key, vk] of [["KeyH", "h", 72], ["KeyI", "i", 73]]) {
    await page.key("keyDown", code, key, vk);
    await page.key("keyUp", code, key, vk);
  }
  await page.key("rawKeyDown", "ArrowUp", "ArrowUp", 38);
  await page.key("keyUp", "ArrowUp", "ArrowUp", 38);
  await screenHas(page, "hi");
  assert.deepEqual(await page.evaluate("__keys"), ["23", "a3", "17", "97", "e0 48", "e0 c8"]);
  assert.equal(await page.evaluate("V86_PCDeckPanels.library.nameInput.getValue()"), "");
  await page.close();
});

test("keys are not sent while the PC is off", async function () {
  const page = await openDeck();
  await page.evaluate("__spyInput(); document.getElementById('screen').focus(); true");
  await page.key("keyDown", "KeyA", "a", 65);
  await page.key("keyUp", "KeyA", "a", 65);
  await page.evaluate("V86_PCDeckMachine.virtualKey(true, 'KeyB'); V86_PCDeckMachine.virtualKey(false, 'KeyB'); true");
  await page.sleep(200);
  assert.deepEqual(await page.evaluate("__keys"), []);
  await page.close();
});

test("a click on the screen blurs the deck text fields and gives the screen the focus", async function () {
  const page = await openDeck();
  await page.evaluate("V86_PCDeckPanels.library.nameInput.focused = true; true");
  await clickCanvas(page, await page.evaluate("__panelCenter('screen')"));
  await page.waitFor("document.activeElement === document.getElementById('screen')", 3000, "screen focused");
  assert.equal(await page.evaluate("V86_PCDeckPanels.library.nameInput.focused"), false);
  await page.close();
});

test("leaving the window lets go of the physical keys, not of the keys held on the deck keyboard", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  await page.evaluate("__spyInput(); document.getElementById('screen').focus(); true");
  await page.key("rawKeyDown", "KeyQ", "q", 81);
  await page.evaluate("V86_PCDeckMachine.virtualKey(true, 'KeyW'); window.dispatchEvent(new Event('blur')); true");
  await page.sleep(100);
  assert.deepEqual(await page.evaluate("__keys"), ["10", "11", "90"]);
  await page.close();
});

test("the KEYBOARD launcher opens the keyboard on top of the library, which is in the same place", async function () {
  const page = await openDeck();
  await clickCanvas(page, await page.evaluate("__launcher('KEYBOARD')"));
  await page.waitFor("DeckAppMainLoop.isPanelVisible('keyboard')", 3000, "keyboard shown");
  const top = await page.evaluate("(function(){var c=__panelCenter('keyboard');var r=document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();" +
    "return [DeckAppMainLoop.layoutManager.findTopPanel(c.x-r.left,c.y-r.top).key, V86_PCDeckPanels.resolveDrop(__panelCenter('library').x,__panelCenter('library').y)," +
    "DeckAppMainLoop.panelWidgets[DeckAppMainLoop.panelWidgets.length-1].key];})()");
  assert.deepEqual(top, ["keyboard", null, "keyboard"]);
  await clickCanvas(page, await page.evaluate("__launcher('FLOPPY LIBRARY')"));
  await page.waitFor("!DeckAppMainLoop.isPanelVisible('library')", 3000, "library closed");
  await clickCanvas(page, await page.evaluate("__launcher('FLOPPY LIBRARY')"));
  await page.waitFor("DeckAppMainLoop.isPanelVisible('library')", 3000, "library shown");
  assert.deepEqual(await page.evaluate("V86_PCDeckPanels.resolveDrop(__panelCenter('keyboard').x, __panelCenter('keyboard').y)"), { kind: "library", folderId: "root" });
  await page.close();
});

test("the deck keyboard is a PC keyboard in 6 rows; Shift holds for one key; Caps Lock is an ordinary key; hiding it lets go", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await page.evaluate("__spyInput(); DeckAppMainLoop.setPanelVisibility('library', false); DeckAppMainLoop.setPanelVisibility('keyboard', true); true");
  await page.waitFor("V86_PCDeckPanels.keyboard.rects.length > 0 && V86_PCDeckPanels.keyboard.rects[0].w > 5", 3000, "keyboard laid out");
  const shape = await page.evaluate("({ rows: new Set(V86_PCDeckPanels.keyboard.rects.map(function (r) { return Math.round(r.y); })).size," +
    " keys: V86_PCDeckPanels.keyboard.rects.length, labels: ['Escape', 'F12', 'NumpadEnter'].map(function (c) { var r = V86_PCDeckPanels.keyboard.rects.find(function (k) { return k.key.code === c; }); return r && r.key.main; }) })");
  assert.deepEqual(shape, { rows: 6, keys: 99, labels: ["Esc", "F12", "Ent"] });
  const keyPoint = function (code) {
    return page.evaluate("(function(){var r=V86_PCDeckPanels.keyboard.rects.find(function(k){return k.key.code==='" + code + "';});return __canvasPoint(r.x+r.w/2,r.y+r.h/2);})()");
  };
  await clickCanvas(page, await keyPoint("ShiftLeft"));
  await clickCanvas(page, await keyPoint("KeyA"));
  await clickCanvas(page, await keyPoint("KeyB"));
  assert.deepEqual(await page.evaluate("__keys"), ["2a", "1e", "9e", "aa", "30", "b0"]);
  await screenHas(page, "Ab");
  await page.evaluate("__keys.length = 0; true");
  await clickCanvas(page, await keyPoint("CapsLock"));
  assert.deepEqual(await page.evaluate("__keys"), ["3a", "ba"], "Caps Lock goes down and up like any key");
  // Alt locked (two quick taps), then the panel is hidden: it lets go.
  const alt = await keyPoint("AltLeft");
  await clickCanvas(page, alt);
  await clickCanvas(page, alt);
  await page.evaluate("__keys.length = 0; DeckAppMainLoop.setPanelVisibility('keyboard', false); true");
  await page.waitFor("__keys.length === 1", 3000, "key released");
  assert.deepEqual(await page.evaluate("__keys"), ["b8"]);
  await page.close();
});

test("the function keys F1-F12 sit at the bottom right of the SCREEN panel; a key is held while the button is down", async function () {
  const page = await openDeck();
  await boot(page, sectors.functionKeys());
  await screenHas(page, "Booting from Floppy");
  await page.evaluate("__spyInput(); true");
  const keys = await page.evaluate("V86_PCDeckPanels.screen.functionKeys.map(function (b) { return { label: b.label, x: b.x, y: b.y, w: b.w, h: b.h }; })");
  assert.deepEqual(keys.map(function (k) { return k.label; }), Array.from({ length: 12 }, function (_, i) { return "F" + (i + 1); }));
  const panel = await page.evaluate("(function(){var p=V86_PCDeckPanels.screen.panel;return {x:p.x,y:p.y,w:p.w,h:p.h};})()");
  const screen = await page.evaluate("V86_PCDeckPanels.screen.rect");
  const last = keys[keys.length - 1];
  // Under the picture, in one row, at the right and clear of the resize corner.
  assert.ok(keys.every(function (k) { return k.y === keys[0].y && k.y >= screen.y + screen.h && k.y + k.h <= panel.y + panel.h; }), "one row under the picture");
  assert.ok(last.x + last.w <= panel.x + panel.w - 20 && last.x + last.w >= panel.x + panel.w - 40, "right-aligned: " + (panel.x + panel.w - last.x - last.w));
  const f5 = keys[4];
  const point = await page.evaluate("__canvasPoint(" + (f5.x + f5.w / 2) + "," + (f5.y + f5.h / 2) + ")");
  await page.mouse("mouseMoved", point.x, point.y);
  await page.mouse("mousePressed", point.x, point.y, "left");
  await page.sleep(100);
  assert.deepEqual(await page.evaluate("__keys"), ["3f"], "held while the button is down");
  await page.mouse("mouseReleased", point.x, point.y, "left");
  await page.waitFor("__keys.length === 2", 3000, "key released");
  assert.deepEqual(await page.evaluate("__keys"), ["3f", "bf"]);
  assert.equal(await page.evaluate("document.activeElement === document.getElementById('screen')"), true, "the screen keeps the keyboard focus");
  // F12 too: the boot sector shows "G" for it (see boot_sectors.js).
  const f12 = await page.evaluate("__canvasPoint(" + (last.x + last.w / 2) + "," + (last.y + last.h / 2) + ")");
  await clickCanvas(page, f12);
  await screenHas(page, "PG");
  await page.close();
});

test("a click on the running screen captures the mouse; the PC gets the movement and the buttons", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  await page.evaluate("__spyInput()");
  const center = await page.evaluate("__panelCenter('screen')");
  await clickCanvas(page, center);
  await page.waitFor("document.pointerLockElement === document.getElementById('screen')", 5000, "pointer captured");
  assert.equal(await page.evaluate("V86_PCDeckMachine.isMouseCaptured()"), true);
  await page.mouse("mouseMoved", center.x + 30, center.y + 10);
  await page.mouse("mousePressed", center.x + 30, center.y + 10, "left");
  await page.mouse("mouseReleased", center.x + 30, center.y + 10, "left");
  await page.mouse("mousePressed", center.x + 30, center.y + 10, "right");
  await page.mouse("mouseReleased", center.x + 30, center.y + 10, "right");
  await page.waitFor("__mouse.some(function (m) { return m[2] === 1; }) && __mouse.some(function (m) { return m[2] === 2; }) && __mouse[__mouse.length - 1][2] === 0", 3000, "both buttons down and up")
    .catch(async function (err) { throw new Error(err.message + ": " + JSON.stringify(await page.evaluate("__mouse"))); });
  const moves = await page.evaluate("__mouse.filter(function (m) { return m[0] !== 0 || m[1] !== 0; })");
  assert.ok(moves.length > 0, "the movement reached the PC");
  await page.close();
});

test("a click on the screen of a PC that is off does not capture the mouse", async function () {
  const page = await openDeck();
  await clickCanvas(page, await page.evaluate("__panelCenter('screen')"));
  await page.sleep(300);
  assert.equal(await page.evaluate("document.pointerLockElement"), null);
  await page.close();
});

// ---- presets, panels and settings ----

test("presets: STORAGE shows the hard disks and remote sync; the choice is remembered", async function () {
  let page = await openDeck();
  const library = page.library;
  await page.evaluate("V86_PCDeckPanels.panels.presetSelect.setValue('storage'); true");
  await page.waitFor("__visible() === 'harddisks,library,machine,media,panels,remote,screen,tools'", 3000, "STORAGE panels");
  assert.equal(await page.evaluate("localStorage.getItem('v86_pc_deck_layout_preset')"), "storage");
  await page.evaluate("V86_PCDeckPanels.applyLayoutPreset('emulation'); true");
  await page.waitFor("__visible() === 'machine,media,panels,screen,telemetry,tools'", 3000, "EMULATION panels");
  await page.close(true);
  page = await openDeck({ library: library });
  assert.equal(await page.evaluate("__visible()"), "machine,media,panels,screen,telemetry,tools");
  assert.equal(await page.evaluate("V86_PCDeckPanels.panels.presetSelect.getValue()"), "emulation");
  await page.close();
});

test("a window smaller than the canvas scrolls to every panel; a large window has no scroll bars", async function () {
  const page = await openDeck();
  const sizes = function () {
    return page.evaluate(`(function () {
      var e = document.scrollingElement, c = document.querySelector('#cnv canvas.p5Canvas');
      return { scrollW: e.scrollWidth, scrollH: e.scrollHeight, clientW: e.clientWidth, clientH: e.clientHeight,
        canvasW: c.width / (window.devicePixelRatio || 1), canvasH: c.height / (window.devicePixelRatio || 1) };
    })()`);
  };
  try {
    await page.setViewport(1000, 700);
    await page.waitFor("document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect().height >= V86_PCDeckLogic.MIN_CANVAS.h", 3000, "minimum canvas");
    await page.evaluate("V86_PCDeckPanels.applyLayoutPreset('emulation'); true");
    let s = await sizes();
    assert.ok(s.scrollW >= s.canvasW && s.scrollH >= s.canvasH, "the page can scroll over the whole canvas: " + JSON.stringify(s));
    // Scroll to the bottom right: TELEMETRY, the last panel of the side column, is in view;
    // the screen stays on its panel.
    await page.evaluate("window.scrollTo(1e6, 1e6); true");
    const view = await page.evaluate(`(function () {
      var c = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
      var t = DeckAppMainLoop.layoutManager.getPanel('telemetry'), s = V86_PCDeckPanels.screen.rect;
      var h = document.getElementById('deckScreenHost').getBoundingClientRect();
      return { right: c.left + t.x + t.w, bottom: c.top + t.y + t.h, w: innerWidth, h: innerHeight,
        hostDx: h.left - (c.left + s.x), hostDy: h.top - (c.top + s.y) };
    })()`);
    assert.ok(view.right <= view.w && view.bottom <= view.h, "telemetry in view: " + JSON.stringify(view));
    assert.deepEqual([Math.round(view.hostDx), Math.round(view.hostDy)], [0, 0], "the screen follows the page scroll");
    await page.setViewport(1600, 1000);
    await page.waitFor("document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect().height > V86_PCDeckLogic.MIN_CANVAS.h", 3000, "larger canvas");
    s = await sizes();
    assert.ok(s.scrollW <= s.clientW && s.scrollH <= s.clientH, "no scroll bars: " + JSON.stringify(s));
  } finally {
    await page.close(true);
  }
});

test("the preset follows the window (fullscreen on and off) until the user drags a panel", async function () {
  const page = await openDeck();
  // True when the panel rectangles are the preset's for the window size.
  const isPreset = function (preset, w, h) {
    return "V86_PCDeckLogic.defaultPanels('" + preset + "', " + w + ", " + h + ").every(function (p) {" +
      " var q = DeckAppMainLoop.layoutManager.getPanel(p.key); return q.x === p.x && q.y === p.y && q.w === p.w && q.h === p.h; })";
  };
  const rect = function (key) {
    return page.evaluate("(function () { var p = DeckAppMainLoop.layoutManager.getPanel('" + key + "'); return [p.x, p.y, p.w, p.h]; })()");
  };
  const viewport = async function (w, h) {
    await page.setViewport(w, h);
    await page.waitFor("innerWidth === " + w + " && innerHeight === " + h, 3000, w + "x" + h);
  };
  try {
    // A window, the STORAGE preset; a larger window (as fullscreen), then the window again.
    await viewport(1280, 800);
    await page.evaluate("V86_PCDeckPanels.applyLayoutPreset('storage'); true");
    await page.waitFor(isPreset("storage", 1280, 800), 3000, "STORAGE for 1280x800");
    await viewport(1920, 1080);
    await page.waitFor(isPreset("storage", 1920, 1080), 3000, "STORAGE for 1920x1080");
    await viewport(1280, 800);
    await page.waitFor(isPreset("storage", 1280, 800), 3000, "STORAGE for 1280x800 again");
    assert.equal(await page.evaluate("localStorage.getItem('v86_pc_deck_layout_preset')"), "storage");
    // The user drags MACHINE by its header: a new window size keeps the layout.
    const from = await page.evaluate(`(function () {
      NeonDeck.setPanelLayoutEditMode(true);
      var p = DeckAppMainLoop.layoutManager.getPanel('machine'), r = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
      return { x: r.left + p.x + 60, y: r.top + p.y + 10 };
    })()`);
    await page.mouse("mouseMoved", from.x, from.y);
    await page.mouse("mousePressed", from.x, from.y, "left");
    for (let i = 1; i <= 5; i++) {
      await page.mouse("mouseMoved", from.x - 6 * i, from.y + 4 * i, "left");
      await page.sleep(40);
    }
    await page.mouse("mouseReleased", from.x - 30, from.y + 20, "left");
    await page.waitFor("NeonDeck.isLayoutFitted() === false", 3000, "the user layout");
    const machine = await rect("machine");
    const screen = await rect("screen");
    await viewport(1600, 1000);
    await page.sleep(400);
    assert.deepEqual(await rect("machine"), machine, "the dragged panel stays");
    assert.deepEqual(await rect("screen"), screen, "the other panels stay");
    // The preset again: it fits this window and follows it again.
    await page.evaluate("V86_PCDeckPanels.applyLayoutPreset('work'); true");
    await page.waitFor(isPreset("work", 1600, 1000) + " && NeonDeck.isLayoutFitted()", 3000, "WORK for 1600x1000");
  } finally {
    await page.close();
  }
});

// Bug: the deck's library is on the main thread and gives the package as an ArrayBuffer
// (result.buffer); the deck read result.bytes and the download was the text "undefined".
test("EXPORT and WORKSPACE download a ZIP package (.v86pc), not the text 'undefined'", async function () {
  const page = await openDeck();
  try {
    for (const w of [{ only: false, name: "library.v86pc" }, { only: true, name: "workspace.v86pc" }]) {
      const file = await page.evaluate(`(async function () {
        var files = [], create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = function (blob) { files.push({ blob: blob }); return create.call(URL, blob); };
        HTMLAnchorElement.prototype.click = function () { if (files.length) files[files.length - 1].name = this.download; };
        try { await V86_PCDeckMachine.exportLibrary(${w.only}); } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
        if (files.length !== 1) return { count: files.length };
        var head = Array.from(new Uint8Array(await files[0].blob.slice(0, 4).arrayBuffer()));
        return { count: 1, name: files[0].name, size: files[0].blob.size, head: head };
      })()`);
      assert.equal(file.count, 1, w.name + ": one download");
      assert.equal(file.name, w.name);
      assert.deepEqual(file.head, [0x50, 0x4b, 0x03, 0x04], w.name + ": a ZIP package, got " + JSON.stringify(file));
      assert.ok(file.size >= 22, w.name + ": size " + file.size);
    }
  } finally {
    await page.close();
  }
});

test("RENAME renames the selected floppy (it stays in its drive); classic.html renames with the pen of its row", async function () {
  const page = await openDeck();
  const named = function (name) { return "V86_PC_LIBRARY.listFiles('root').find(function (f) { return f.name === " + JSON.stringify(name) + "; })"; };
  // Selects the floppy in FLOPPY LIBRARY, types the name and clicks RENAME on the canvas.
  const renameOnDeck = async function (diskName, newName) {
    const point = await page.evaluate(`(function () {
      var p = DeckAppMainLoop.panelWidgets.find(function (e) { return e.key === 'library'; }).widget;
      var f = ${named(diskName)};
      p.folderId = 'root';
      p.list.selectedKey = 'file:' + f.id;
      p.nameInput.setValue(${JSON.stringify(newName)});
      var b = p.fileTools.find(function (t) { return t.label === 'RENAME'; });
      var c = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
      return { x: c.left + b.x + b.w / 2, y: c.top + b.y + b.h / 2 };
    })()`);
    await clickCanvas(page, point);
  };
  try {
    await page.setViewport(1600, 1000);
    await page.evaluate("V86_PCDeckMachine.createBlankFloppy('RenameMe', 'root').then(function () { return V86_PCDeckMachine.createBlankFloppy('Taken', 'root'); }).then(function () { return true; })");
    await page.waitFor(named("RenameMe.img") + " && " + named("Taken.img"), 5000, "two floppies");
    await page.evaluate("V86_PCDeckMachine.mountLibraryFile(" + named("RenameMe.img") + ", 1).then(function () { return true; })");
    await page.waitFor(named("RenameMe.img") + ".mountedSlot === 1", 5000, "in the drive");
    // A name without the extension gets it; the floppy stays in its drive.
    await renameOnDeck("RenameMe.img", "Renamed");
    await page.waitFor(named("Renamed.img"), 5000, "the new name");
    assert.equal(await page.evaluate(named("Renamed.img") + ".mountedSlot"), 1, "still in its drive");
    // The name of the other floppy (other case) is refused.
    await renameOnDeck("Renamed.img", "taken.img");
    await page.sleep(400);
    assert.ok(await page.evaluate("!!" + named("Renamed.img")), "a taken name is refused");
    // classic.html: the pen of the row (the prompt answers "Classic").
    // The same URL options (a page of its own libraries in the tests).
    await page.evaluate("location.href = 'classic.html' + location.search; true");
    // classic.html draws the floppy rows when its library panel is open.
    await page.waitFor("location.pathname.endsWith('/classic.html') && document.readyState === 'complete' && !!window.V86_PCPage && !!document.getElementById('btnDiskLibrary')", 30000, "the classic view");
    await page.evaluate("if (document.getElementById('diskLibraryPanel').hidden) document.getElementById('btnDiskLibrary').click(); true");
    await page.waitFor("location.pathname.endsWith('/classic.html') && !!document.querySelector('button.disklib-rename-btn[title=\"Rename Taken.img\"]')", 30000, "the classic view with the library");
    await page.evaluate("window.prompt = function () { return 'Classic'; }; document.querySelector('button.disklib-rename-btn[title=\"Rename Taken.img\"]').click(); true");
    await page.waitFor("!!document.querySelector('button.disklib-rename-btn[title=\"Rename Classic.img\"]')", 5000, "the classic row with the new name");
  } finally {
    await page.close();
  }
});

test("in a small scrolled window a popup opens in view, and the page does not scroll", async function () {
  const page = await openDeck();
  try {
    // Arrange: the canvas is larger than the window; scroll to the bottom right.
    await page.setViewport(600, 400);
    await page.waitFor("document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect().height >= V86_PCDeckLogic.MIN_CANVAS.h", 3000, "minimum canvas");
    // The scroll bars come after the resize; scroll again when the page is settled.
    await page.evaluate("window.scrollTo(1e6, 1e6); true");
    await page.sleep(500);
    await page.evaluate("window.scrollTo(1e6, 1e6); true");
    await page.sleep(200);
    const before = await page.evaluate("[Math.round(scrollX), Math.round(scrollY)]");
    assert.ok(before[0] > 0 && before[1] > 0, "the page is scrolled: " + before);
    // Act: open an alert.
    await page.evaluate("window.NeonDeck.alert({ title: 'TEST', message: 'Hello' }); true");
    await page.sleep(300);
    const r = await page.evaluate(`(function () {
      var c = document.querySelector('#cnv canvas.p5Canvas').getBoundingClientRect();
      var k = c.width / width, b = DeckAppMainLoop.popupManager.getPopupBounds();
      return { open: DeckAppMainLoop.popupManager.isOpen(), scroll: [Math.round(scrollX), Math.round(scrollY)],
        left: c.left + b.x * k, top: c.top + b.y * k, right: c.left + (b.x + b.w) * k, bottom: c.top + (b.y + b.h) * k,
        w: innerWidth, h: innerHeight };
    })()`);
    await page.evaluate("DeckAppMainLoop.popupManager.close(true); true");
    // Assert: the box is inside the window and the scroll position is the same.
    assert.equal(r.open, true);
    assert.deepEqual(r.scroll, before, "the page did not scroll");
    assert.ok(r.left >= 0 && r.top >= 0 && r.right <= r.w && r.bottom <= r.h, "the popup is in view: " + JSON.stringify(r));
    await noPageErrors(page);
  } finally {
    await page.close(true);
  }
});

test("memory and speed are for the next start; the PC starts with them", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  assert.equal((await page.evaluate("V86_PCDeckMachine.call('inspect')")).clockMips, 50);
  await page.evaluate("V86_PCDeckPanels.machine.speedSelect.setValue(10); V86_PCDeckPanels.machine.memorySelect.setValue(16); true");
  assert.deepEqual(await page.evaluate("[V86_PCDeckMachine.state.mips, V86_PCDeckMachine.state.memoryMB]"), [10, 16]);
  assert.equal((await page.evaluate("V86_PCDeckMachine.call('inspect')")).clockMips, 50, "the running PC keeps its speed");
  assert.ok(await page.evaluate("__feed.indexOf('MACHINE: Speed 10 MIPS at the next start') >= 0"));
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return V86_PCDeckMachine.start(); }).then(function () { return true; })");
  assert.equal((await page.evaluate("V86_PCDeckMachine.call('inspect')")).clockMips, 10);
  assert.match(await page.evaluate("V86_PCDeckMachine.statusText()"), /^Running \(16 MB, 10 MIPS\)\.$/);
  await page.close();
});

test("PAUSE stops the PC's time and CONTINUE starts it again; RESTART boots the floppy again", async function () {
  const page = await openDeck();
  await boot(page, sectors.print("FIRST BOOT"));
  await screenHas(page, "FIRST BOOT");
  await page.evaluate("V86_PCDeckMachine.togglePause().then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckPanels.machine.buttons[1].getLabel()"), "CONTINUE");
  const t0 = (await page.evaluate("V86_PCDeckMachine.call('inspect')")).timeMs;
  await page.sleep(400);
  assert.equal((await page.evaluate("V86_PCDeckMachine.call('inspect')")).timeMs, t0, "the time stands still");
  await page.evaluate("V86_PCDeckMachine.togglePause().then(function () { return true; })");
  await page.waitFor("V86_PCDeckMachine.call('inspect').then(function (m) { return m.timeMs > " + t0 + "; })", 5000, "the time moves");
  await page.evaluate("V86_PCDeckMachine.reset().then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.statusText()"), "Restarted.");
  await screenHas(page, "FIRST BOOT");
  await page.close();
});

test("AUDIO and CRT are shared preferences with classic.html", async function () {
  let page = await openDeck({ query: "" });
  const library = page.library;
  await page.evaluate("V86_PCDeckMachine.setAudioEnabled(false); V86_PCDeckMachine.setCrtEnabled(false); true");
  assert.deepEqual(await page.evaluate("[localStorage.getItem('v86_pc_audio_enabled'), localStorage.getItem('v86_pc_crt_enabled')]"), ["false", "false"]);
  await page.close(true);
  page = await openIndex(library);
  assert.deepEqual(await page.evaluate("[document.getElementById('btnAudio').getAttribute('aria-pressed'), document.getElementById('btnCrt').getAttribute('aria-pressed')]"), ["false", "false"]);
  await page.evaluate("localStorage.clear(); true");
  await page.close();
});

// ---- media ----

test("drops: a floppy on the screen goes into A:, an .iso into the CD drive, a floppy on the library into its folder", async function () {
  const page = await openDeck();
  await page.evaluate(dropOn("screen", "Games.ima", blankFloppy()));
  await page.waitFor("V86_PCDeckMachine.floppyInfo(0) && V86_PCDeckMachine.floppyInfo(0).name === 'Games.img'", 10000, "in A:");
  await page.evaluate(dropOn("screen", "Second.img", blankFloppy()));
  await page.waitFor("V86_PCDeckMachine.floppyInfo(1) && V86_PCDeckMachine.floppyInfo(1).name === 'Second.img'", 10000, "in B:, the free drive");
  await page.evaluate(dropOn("screen", "Drivers.iso", new Uint8Array(2048 * 16)));
  assert.equal(await page.evaluate("V86_PCDeckMachine.cdName()"), "Drivers.iso");
  await page.evaluate(dropOn("library", "Work.vfd", blankFloppy()));
  await page.waitFor("V86_PC_LIBRARY.listAllFiles().length === 3", 5000, "three library entries");
  const files = await page.evaluate("V86_PC_LIBRARY.listFiles().map(function (f) { return f.name + ':' + f.mountedSlot; }).sort()");
  assert.deepEqual(files, ["Games.img:0", "Second.img:1", "Work.img:-1"]);
  // A panel that takes no files, and a file that is not a floppy.
  await page.evaluate(dropOn("machine", "Other.img", blankFloppy()));
  await page.evaluate(dropOn("library", "notes.txt", new Uint8Array(100)));
  await page.sleep(300);
  assert.equal(await page.evaluate("V86_PC_LIBRARY.listAllFiles().length"), 3);
  assert.equal(await page.evaluate("V86_PCDeckPanels.resolveDrop(__panelCenter('machine').x, __panelCenter('machine').y)"), null);
  assert.ok(await page.evaluate("__feed.some(function (l) { return /notes\\.txt is not a floppy image/.test(l); })"), "the refusal is in the DATA FEED");
  // The CD is used once: turning the PC off takes it out.
  await page.evaluate("V86_PCDeckMachine.start().then(function () { return V86_PCDeckMachine.powerOff(); }).then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.cdName()"), "");
  await page.close();
});

test("drops: a file dragged from the desktop onto the library panel is added to the library", async function () {
  const page = await openDeck();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-deck-"));
  const file = path.join(dir, "Dragged.img");
  fs.writeFileSync(file, blankFloppy());
  try {
    const p = await page.evaluate("__panelCenter('library')");
    await page.drag("dragEnter", p.x, p.y, [file]);
    await page.drag("dragOver", p.x, p.y, [file]);
    await page.drag("drop", p.x, p.y, [file]);
    await page.waitFor("V86_PC_LIBRARY.listAllFiles().map(function (f) { return f.name; }).join() === 'Dragged.img'", 10000, "added");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await page.close();
  }
});

test("floppy library: NEW FLOPPY, a folder, the trash; a floppy goes into B: and out again", async function () {
  const page = await openDeck();
  await page.evaluate("V86_PCDeckMachine.createBlankFloppy('Games', 'root').then(function () { return true; })");
  await page.waitFor("V86_PC_LIBRARY.listFiles('root').length === 1", 5000, "blank floppy");
  const blank = await page.evaluate("V86_PC_LIBRARY.listFiles('root')[0]");
  assert.deepEqual([blank.name, blank.size], ["Games.img", 1474560]);
  await page.evaluate("V86_PCDeckMachine.createLibraryFolder('Disks', 'root').then(function () { return true; })");
  const folder = await page.evaluate("V86_PC_LIBRARY.listFolders('root')[0].id");
  await page.evaluate("V86_PCDeckMachine.moveLibraryFile(V86_PC_LIBRARY.listFiles('root')[0], '" + folder + "').then(function () { return true; })");
  assert.deepEqual(await page.evaluate("V86_PCDeckMachine.listLibraryFiles('" + folder + "').map(function (f) { return f.name; })"), ["Games.img"]);
  await page.evaluate("V86_PCDeckMachine.mountLibraryFile(V86_PC_LIBRARY.listAllFiles()[0], 1).then(function () { return true; })");
  await page.waitFor("V86_PCDeckMachine.floppyInfo(1) && V86_PCDeckMachine.floppyInfo(1).name === 'Games.img'", 5000, "in B:");
  await page.evaluate("V86_PCDeckMachine.ejectFloppy(1).then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.floppyInfo(1)"), null, "taken out");
  await page.evaluate("V86_PCDeckMachine.createBlankFloppy('Spare', 'root').then(function () { return V86_PCDeckMachine.deleteLibraryFile(V86_PC_LIBRARY.listFiles('root')[0]); }).then(function () { return true; })");
  assert.deepEqual(await page.evaluate("V86_PCDeckMachine.listLibraryTrash().map(function (f) { return f.name; })"), ["Spare.img"]);
  await page.evaluate("V86_PCDeckMachine.restoreLibraryTrash(V86_PCDeckMachine.listLibraryTrash()[0]).then(function () { return true; })");
  assert.deepEqual(await page.evaluate("V86_PCDeckMachine.listLibraryFiles('root').map(function (f) { return f.name; })"), ["Spare.img"]);
  await page.close();
});

test("what the PC writes on a floppy goes into its library entry", async function () {
  const page = await openDeck();
  const image = sectors.writeSector(0);
  await boot(page, image);
  // The boot sector copies itself to sector 2; the library gets it a moment later.
  await page.waitFor("(function(){var f=V86_PC_LIBRARY.listAllFiles()[0];return V86_PCDeckMachine.readLibraryBytes(f).then(function(b){" +
    "for(var i=0;i<512;i++){if(b[512+i]!==b[i])return false;}return b[512+510]===0x55;});})()", 15000, "the write in the library");
  assert.equal(await page.evaluate("V86_PC_LIBRARY.listAllFiles()[0].name"), "boot.img");
  assert.equal(await page.evaluate("V86_PCDeckMachine.floppyInfo(0).modified"), false, "nothing waits any more");
  await page.close();
});

test("the MEDIA panel names the floppies and the CD; the screen footer shows their lights", async function () {
  const page = await openDeck();
  await page.evaluate(dropOn("screen", "Dos.img", blankFloppy()));
  await page.evaluate(dropOn("screen", "Tools.iso", new Uint8Array(2048 * 16)));
  await page.waitFor("V86_PCDeckMachine.floppyInfo(0)", 5000, "in A:");
  const media = await page.evaluate("(function(){var m=DeckAppMainLoop.panelWidgets.find(function(w){return w.key==='media';}).widget;" +
    "return { eject: m.driveRows.map(function (r) { return r.eject.isDisabled(); }), cdY: m.cdY > m.rowsY };})()");
  assert.deepEqual(media, { eject: [false, true], cdY: true });
  await page.close();
});

// ---- snapshots ----

test("snapshots: SAVE keeps the running PC in the slot that classic.html shows; LOAD brings it back", async function () {
  let page = await openDeck();
  const library = page.library;
  await boot(page, sectors.echo());
  await screenHas(page, "Booting from Floppy");
  await page.evaluate("document.getElementById('screen').focus(); true");
  for (const [code, key, vk] of [["KeyO", "o", 79], ["KeyK", "k", 75]]) {
    await page.key("keyDown", code, key, vk);
    await page.key("keyUp", code, key, vk);
  }
  await screenHas(page, "ok");
  await page.evaluate("V86_PCDeckMachine.saveSnapshot().then(function () { return true; })");
  const record = await page.evaluate("({ mips: V86_PCDeckMachine.state.snapshot.mips, memoryMB: V86_PCDeckMachine.state.snapshot.memoryMB, floppies: V86_PCDeckMachine.state.snapshot.floppies.map(function (f) { return f && f.name; }) })");
  assert.deepEqual(record, { mips: 50, memoryMB: 32, floppies: ["boot.img", null] });
  assert.equal(await page.evaluate("V86_PCDeckMachine.statusText()"), "Snapshot saved.");
  await page.evaluate("V86_PCDeckMachine.reset().then(function () { return true; })");
  await page.waitFor("__screenText().then(function (t) { return t.indexOf('ok') < 0; })", 15000, "the text is gone after the restart");
  await page.evaluate("V86_PCDeckMachine.loadSnapshot().then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.statusText()"), "Snapshot loaded.");
  await screenHas(page, "ok");
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return true; })");
  await page.close(true);
  page = await openIndex(library);
  await page.waitFor("document.getElementById('snapshotState').textContent === 'Saved'", 10000, "the slot on classic.html");
  await page.evaluate("localStorage.clear(); true");
  await page.close();
});

test("snapshots: SAVE needs a running PC; LOAD needs a CD of the snapshot in the drive", async function () {
  const page = await openDeck();
  const tools = "V86_PCDeckPanels.snapshots.tools.map(function (b) { return b.isDisabled(); })";
  assert.deepEqual(await page.evaluate(tools), [true, true], "off and no snapshot");
  await page.evaluate(dropOn("screen", "Setup.iso", new Uint8Array(2048 * 16)));
  await boot(page, sectors.echo());
  await page.evaluate("V86_PCDeckMachine.saveSnapshot().then(function () { return true; })");
  assert.deepEqual(await page.evaluate(tools), [false, false]);
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return V86_PCDeckMachine.loadSnapshot(); }).then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckMachine.statusText()"), "Put the CD Setup.iso in the drive first.");
  assert.equal(await page.evaluate("V86_PCDeckMachine.isRunning()"), false);
  await page.close();
});

test("the SNAPSHOTS panel at its minimum height shows its buttons and every text line, with no overlap", async function () {
  const page = await openDeck();
  await boot(page, sectors.echo());
  await page.evaluate("V86_PCDeckMachine.saveSnapshot().then(function () { return true; })");
  // The panel at its minimum size (the size of a short window) and a busy label shown.
  await page.evaluate(`(function () {
    var p = DeckAppMainLoop.layoutManager.getDrawablePanels().find(function (q) { return q.key === 'snapshots'; });
    p.w = p.minSize.w; p.h = p.minSize.h; V86_PCDeckMachine.state.snapshotBusy = 'SAVING';
    DeckAppMainLoop.syncPanelBoundComponents(); return true;
  })()`);
  await page.sleep(200);
  const box = await page.evaluate(`(function () {
    var s = V86_PCDeckPanels.snapshots, p = s.panel;
    textSize(10);
    var lines = s.textLines();
    return { panel: { x: p.x, y: p.y, w: p.w, h: p.h }, body: { x: s.x, w: s.w }, textY: s.textY, lineH: s.LINE_H, lines: lines,
      widths: lines.map(function (l) { return textWidth(l); }),
      buttons: s.tools.map(function (b) { return { label: b.label, x: b.x, y: b.y, w: b.w, h: b.h }; }) };
  })()`);
  await page.evaluate("V86_PCDeckMachine.state.snapshotBusy = ''; true");
  assert.equal(box.lines.length, 4, "busy, then the date, the machine and the floppy of the slot: " + JSON.stringify(box.lines));
  assert.equal(box.lines[0], "SAVING...");
  assert.equal(box.lines[2], "32 MB, 50 MIPS");
  assert.equal(box.lines[3], "FD boot.img");
  const bottom = box.panel.y + box.panel.h - 4;
  for (const b of box.buttons) {
    assert.ok(b.x >= box.panel.x && b.x + b.w <= box.panel.x + box.panel.w, b.label + " inside the panel width");
    assert.ok(b.y + b.h <= box.textY, b.label + " above the text");
  }
  assert.ok(box.textY + box.lines.length * box.lineH <= bottom, "the text ends at " + (box.textY + box.lines.length * box.lineH) + ", the panel at " + bottom);
  box.widths.forEach(function (w, i) { assert.ok(w <= box.body.w, "line not cut: " + box.lines[i] + " (" + Math.round(w) + " > " + box.body.w + ")"); });
  await page.close();
});

// ---- hard disks ----

test("hard disks: CREATE adds a blank disk; D: waits for C:; C: on a running PC waits for the restart the deck offers", async function () {
  const page = await openDeck();
  await page.evaluate("V86_PCDeckMachine.setConfirm(function (title, message) { window.__asked = title + ': ' + message; return Promise.resolve(true); }); true");
  await page.evaluate("V86_PCDeckHardDisks.create('Work.img', 64).then(function () { return true; })");
  await page.waitFor("V86_PCDeckHardDisks.getView().disks.length === 1", 5000, "disk listed");
  const disk = await page.evaluate("V86_PCDeckHardDisks.getView().disks[0]");
  assert.deepEqual([disk.name, disk.size, disk.unit], ["Work.img", 64 * 1024 * 1024, -1]);
  // D: alone is refused.
  await page.evaluate("V86_PCDeckHardDisks.mount(1, '" + disk.id + "').then(function () { return true; })");
  assert.match(await page.evaluate("V86_PCDeckHardDisks.getView().status"), /^Mount a disk in C: first/);
  assert.deepEqual(await page.evaluate("V86_PC_HD_LIBRARY.getMounts()"), [null, null]);
  // On a running PC the disk waits; the deck asks, the PC restarts with it.
  await boot(page, sectors.echo());
  await page.evaluate("V86_PCDeckHardDisks.mount(0, '" + disk.id + "').then(function () { return true; })");
  assert.match(await page.evaluate("window.__asked"), /^RESTART: Work\.img will be in C: when the PC starts again\./);
  await page.waitFor("V86_PCDeckMachine.isRunning() && V86_PCDeckHardDisks.getView().units[0].name === 'Work.img' && !V86_PCDeckHardDisks.getView().units[0].pending", 30000, "in C: after the restart");
  assert.deepEqual(await page.evaluate("V86_PC_HD_LIBRARY.getMounts()"), [disk.id, null]);
  assert.equal(await page.evaluate("V86_PCDeckHardDisks.getView().disks[0].unit"), 0);
  assert.equal(await page.evaluate("V86_PCDeckMachine.call('readHardDisk', 0).then(function (d) { return d.length; })"), 64 * 1024 * 1024);
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return true; })");
  await page.close();
});

test("hard disks: a disk mounted while the PC is off is in C: at once; a restart refused waits for the next start", async function () {
  const page = await openDeck();
  await page.evaluate("V86_PCDeckMachine.setConfirm(function () { return Promise.resolve(false); }); true");
  await page.evaluate("V86_PCDeckHardDisks.create('Off.img', 64).then(function () { return true; })");
  await page.waitFor("V86_PCDeckHardDisks.getView().disks.length === 1", 5000, "disk listed");
  const id = await page.evaluate("V86_PCDeckHardDisks.getView().disks[0].id");
  await page.evaluate("V86_PCDeckHardDisks.mount(0, '" + id + "').then(function () { return true; })");
  assert.equal(await page.evaluate("V86_PCDeckHardDisks.getView().status"), "Off.img is in C:.");
  await boot(page, sectors.echo());
  await page.evaluate("V86_PCDeckHardDisks.unmount(0).then(function () { return true; })");
  const unit = await page.evaluate("V86_PCDeckHardDisks.getView().units[0]");
  assert.deepEqual([unit.name, unit.remembered, unit.pending], ["Off.img", false, "unmount"]);
  assert.equal(await page.evaluate("V86_PCDeckHardDisks.getView().status"), "The change waits for the next start of the PC.");
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return true; })");
  await page.close();
});

// ---- telemetry ----

test("telemetry reads the BIOS data area and the counters of the running PC", async function () {
  const page = await openDeck();
  await boot(page, sectors.print("TELEMETRY"));
  await screenHas(page, "TELEMETRY");
  await page.evaluate("DeckAppMainLoop.setPanelVisibility('telemetry', true); true");
  // Several samples, 250 ms apart at least, give the rates.
  await page.waitFor("(function(){var d=V86_PCDeckTelemetry.sample();return d.online && d.bios && d.bios.valid && d.history.length >= 3;})()", 10000, "telemetry");
  const t = await page.evaluate("(function(){var d=V86_PCDeckTelemetry.sample();return { bios: d.bios, speed: d.speedPct, mips: d.mips, timerHz: d.timerHz," +
    " lines: V86_PCDeckPanels.telemetry.systemLines(d) };})()");
  assert.deepEqual([t.bios.baseMemoryKB, t.bios.videoMode, t.bios.columns, t.bios.rows], [639, 3, 80, 25]);
  assert.ok(t.bios.floppyDrives >= 1, "the BIOS sees the floppy drive");
  assert.ok(t.speed > 10, "the PC's time moves: " + t.speed + " %");
  // The boot sector waits in HLT: few instructions run, but some do (the timer interrupt).
  assert.ok(t.mips > 0, "instructions run: " + t.mips);
  assert.ok(t.timerHz > 5, "timer interrupts: " + t.timerHz);
  assert.equal(t.lines.length, 3);
  assert.match(t.lines[0], /^MODE 03H TEXT 80X25 {2}PICTURE 720X400 TEXT$/);
  assert.match(t.lines[1], /^BASE 639 KB {2}FLOPPIES \d {2}HARD DISKS 0 {2}TIMER 18 HZ$/);
  assert.match(t.lines[2], /^KEYS /);
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return true; })");
  await page.waitFor("!V86_PCDeckTelemetry.sample().online", 3000, "offline");
  await noPageErrors(page);
  await page.close();
});

// ---- the CRT filter ----

glTest("with WebGL2 the CRT filter draws the picture over the screen; CRT off shows the plain picture", async function () {
  const page = await openDeck({ query: "&crt=1" });
  await page.waitFor("V86_PCDeckMachine.state.crtReady", 15000, "the CRT shaders");
  assert.deepEqual(await page.evaluate("[document.getElementById('crt').hidden, document.getElementById('screen').classList.contains('underCrt')]"), [false, true]);
  await boot(page, sectors.halfWhite());
  await page.waitFor("document.getElementById('screen').width === 320", 30000, "mode 13h");
  await page.waitFor("V86_PCDeckMachine.crtPixel(0.3, 0.2)[0] > 100", 10000, "white at the top");
  assert.ok((await page.evaluate("V86_PCDeckMachine.crtPixel(0.3, 0.8)"))[0] < 40, "black at the bottom");
  await page.evaluate("V86_PCDeckMachine.setCrtEnabled(false); true");
  assert.deepEqual(await page.evaluate("[document.getElementById('crt').hidden, document.getElementById('screen').classList.contains('underCrt')]"), [true, false]);
  await page.evaluate("V86_PCDeckMachine.powerOff().then(function () { return true; })");
  await page.close();
});

(async function main() {
  const only = process.argv.find(function (a) { return a.indexOf("--only=") === 0; });
  const filter = only ? only.slice(7).toLowerCase() : null;
  const server = await start(0);
  base = "http://127.0.0.1:" + server.address().port;
  const chromes = {};
  const browser = async function (gl) {
    chromes[gl] = chromes[gl] || await launch(Object.assign({ width: 1200, height: 900 }, gl ? { args: ["--enable-unsafe-swiftshader"] } : {}));
    return chromes[gl];
  };
  let failed = 0, passed = 0;
  try {
    for (const t of tests) {
      if (filter && t.name.toLowerCase().indexOf(filter) < 0) continue;
      chrome = await browser(!!t.gl);
      const t0 = Date.now();
      try {
        await t.fn();
        passed++;
        console.log("ok   - " + t.name + " (" + (Date.now() - t0) + " ms)");
      } catch (err) {
        failed++;
        console.log("FAIL - " + t.name + "\n       " + (err && err.message ? err.message : err));
      }
      for (const page of Array.from(openPages)) await page.close().catch(function () { /* already gone */ });
    }
  } finally {
    for (const each of Object.values(chromes)) await each.close();
    server.close();
  }
  console.log(passed + " passed, " + failed + " failed");
  if (!passed && !failed) console.log("No test matches.");
  process.exit(failed || !(passed + failed) ? 1 : 0);
})();
