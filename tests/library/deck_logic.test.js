/* global __dirname, console, process, require */
// The pure logic of the Neon Deck page (web/js/deck/deck_logic.js): the clip path that cuts
// deck panels out of the emulator screen, the screen size, the layout presets, the panel
// under a point, the on-screen PC keyboard, and the telemetry values.
// The page itself is tested in tests/browser/deck.test.js.

const assert = require("node:assert/strict");
const path = require("node:path");
const Logic = require(path.join(__dirname, "..", "..", "web", "js", "deck", "deck_logic.js"));
const Keymap = require(path.join(__dirname, "..", "..", "web", "js", "core", "keymap.js"));

const tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

// ---- clip path ----

test("clip path: no holes, or holes outside the screen, give no clip", function () {
  const rect = { x: 100, y: 50, w: 400, h: 300 };
  assert.equal(Logic.clipPathFor(rect, []), "");
  assert.equal(Logic.clipPathFor(rect, undefined), "");
  assert.equal(Logic.clipPathFor(rect, [{ x: 0, y: 0, w: 100, h: 50 }]), "", "touching at a corner is not an overlap");
  assert.equal(Logic.clipPathFor(rect, [{ x: 600, y: 0, w: 50, h: 50 }]), "");
});

test("clip path: a panel over the screen is cut out, in coordinates relative to the screen", function () {
  const rect = { x: 100, y: 50, w: 400, h: 300 };
  assert.equal(Logic.clipPathFor(rect, [{ x: 150, y: 100, w: 50, h: 40 }]),
    "path(evenodd, 'M0 0 H400 V300 H0 Z M50 50 H100 V90 H50 Z')");
});

test("clip path: a panel larger than the screen is clipped to the screen's edges", function () {
  const rect = { x: 100, y: 50, w: 400, h: 300 };
  assert.equal(Logic.clipPathFor(rect, [{ x: 450, y: 0, w: 500, h: 100 }]),
    "path(evenodd, 'M0 0 H400 V300 H0 Z M350 0 H400 V50 H350 Z')");
});

test("clip path: every overlapping panel adds one cut", function () {
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  const clip = Logic.clipPathFor(rect, [{ x: 10, y: 10, w: 10, h: 10 }, { x: 200, y: 0, w: 5, h: 5 }, { x: 50, y: 60, w: 10, h: 10 }]);
  assert.equal(clip, "path(evenodd, 'M0 0 H100 V100 H0 Z M10 10 H20 V20 H10 Z M50 60 H60 V70 H50 Z')");
});

// ---- screen size ----

test("screen size: the PC's 4:3 picture fits the width or the height of the area", function () {
  assert.deepEqual(Logic.fitAspect(640, 2000, Logic.SCREEN_ASPECT), { w: 640, h: 480 }, "limited by the width");
  assert.deepEqual(Logic.fitAspect(2000, 300, Logic.SCREEN_ASPECT), { w: 400, h: 300 }, "limited by the height");
  assert.deepEqual(Logic.fitAspect(800, 600, Logic.SCREEN_ASPECT), { w: 800, h: 600 }, "exact size");
});

test("screen size: an empty or tiny area still gives a 1 x 1 picture", function () {
  assert.deepEqual(Logic.fitAspect(0, 0, Logic.SCREEN_ASPECT), { w: 1, h: 1 });
  assert.deepEqual(Logic.fitAspect(-5, 10, Logic.SCREEN_ASPECT), { w: 1, h: 1 });
});

// ---- layout presets ----

test("presets: EMULATION, WORK and STORAGE; each shows the screen and the main panels", function () {
  assert.deepEqual(Logic.PRESET_NAMES, ["emulation", "work", "storage"]);
  for (const name of Logic.PRESET_NAMES) {
    const shown = Logic.LAYOUT_PRESETS[name];
    for (const key of ["screen", "machine", "panels", "media"]) assert.ok(shown.indexOf(key) >= 0, name + " shows " + key);
  }
  assert.equal(Logic.isPreset("work"), true);
  assert.equal(Logic.isPreset("development"), false);
  assert.equal(Logic.isPreset("toString"), false, "not an inherited property");
});

test("presets: every panel has a rectangle; the preset decides which ones are visible", function () {
  const panels = Logic.defaultPanels("storage", 1200, 900);
  assert.deepEqual(panels.map(function (p) { return p.key; }),
    ["screen", "machine", "panels", "media", "keyboard", "library", "harddisks", "snapshots", "feed", "telemetry", "remote"]);
  assert.deepEqual(panels.filter(function (p) { return p.visible; }).map(function (p) { return p.key; }),
    ["screen", "machine", "panels", "media", "library", "harddisks", "remote"]);
  for (const p of panels) {
    assert.ok(p.w >= p.minSize.w && p.h >= p.minSize.h, p.key + " is at least its minimum size");
  }
});

test("presets: an unknown preset gives WORK", function () {
  assert.deepEqual(Logic.defaultPanels("nonsense", 1200, 900), Logic.defaultPanels("work", 1200, 900));
});

// Window sizes from smaller than the smallest canvas to a large screen.
const WINDOW_SIZES = [[300, 200], [1100, 700], [1100, 744], [1280, 720], [1366, 768], [1280, 800], [1200, 900],
  [1440, 900], [1920, 1080], [2560, 1440]];

// The canvas of the deck page for a window: the window less the margins, never smaller than
// MIN_CANVAS (the page then scrolls).
function canvasFor(size) {
  return { w: Math.max(Logic.MIN_CANVAS.w, size[0] - 44), h: Math.max(Logic.MIN_CANVAS.h, size[1] - 44) };
}

test("presets: every panel is inside the canvas at its minimum size or more, in every window size", function () {
  // Also the panels a preset hides: PANELS opens them in these rectangles.
  for (const size of WINDOW_SIZES) {
    const c = canvasFor(size);
    for (const name of Logic.PRESET_NAMES) {
      for (const p of Logic.defaultPanels(name, size[0], size[1])) {
        const where = size.join(" x ") + " " + name + ": " + p.key + " " + [p.x, p.y, p.w, p.h].join("/");
        assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= c.w && p.y + p.h <= c.h, where + " is inside " + c.w + " x " + c.h);
        assert.ok(p.w >= p.minSize.w && p.h >= p.minSize.h, where + " is at least its minimum size");
      }
    }
  }
});

test("presets: the visible panels of a preset do not overlap, in every window size", function () {
  for (const size of WINDOW_SIZES) {
    for (const name of Logic.PRESET_NAMES) {
      const shown = Logic.defaultPanels(name, size[0], size[1]).filter(function (p) { return p.visible; });
      for (let i = 0; i < shown.length; i++) {
        for (let j = i + 1; j < shown.length; j++) {
          const a = shown[i], b = shown[j];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          assert.equal(overlap, false, size.join(" x ") + " " + name + ": " + a.key + " overlaps " + b.key);
        }
      }
    }
  }
});

test("presets: the side column stacks MACHINE, MEDIA and the panel under them", function () {
  for (const size of WINDOW_SIZES) {
    for (const name of Logic.PRESET_NAMES) {
      const panels = Logic.defaultPanels(name, size[0], size[1]);
      const find = function (key) { return panels.find(function (p) { return p.key === key; }); };
      const media = find("media");
      assert.equal(media.y, find("machine").y + find("machine").h + 10, "MEDIA is under MACHINE");
      for (const key of ["feed", "telemetry", "remote"]) {
        assert.ok(find(key).y >= media.y + media.h + 10, size.join(" x ") + " " + name + ": " + key + " is under MEDIA");
      }
    }
  }
});

test("presets: SNAPSHOTS is under PANELS in the left column", function () {
  for (const size of WINDOW_SIZES) {
    const panels = Logic.defaultPanels("work", size[0], size[1]);
    const find = function (key) { return panels.find(function (p) { return p.key === key; }); };
    assert.equal(find("snapshots").x, find("panels").x);
    assert.equal(find("snapshots").y, find("panels").y + find("panels").h + 10);
  }
});

test("presets: in EMULATION the screen fits the window; the low row stays inside the canvas", function () {
  // In a wide window the height limits the screen.
  const panels = Logic.defaultPanels("emulation", 1920, 900);
  const find = function (key) { return panels.find(function (p) { return p.key === key; }); };
  assert.equal(find("screen").y + find("screen").h, 900 - 44 - 12, "the screen ends 12 px above the canvas bottom");
  // The keyboard is hidden in EMULATION; PANELS opens it over the bottom of the screen.
  assert.equal(find("keyboard").y + find("keyboard").h, 900 - 44 - 12);
});

test("presets: the screen panel keeps room for a picture with the PC's aspect", function () {
  const screen = Logic.defaultPanels("emulation", 1200, 900)[0];
  const display = Logic.fitAspect(screen.w - 12, screen.h - 42, Logic.SCREEN_ASPECT);
  assert.equal(screen.key, "screen");
  assert.ok(Math.abs(display.w - (screen.w - 12)) <= 1, "the display uses the whole width: " + display.w + " of " + (screen.w - 12));
});

test("presets: WORK gives the library the whole low row; STORAGE shares it with the hard disks", function () {
  const work = Logic.defaultPanels("work", 1200, 900);
  const storage = Logic.defaultPanels("storage", 1200, 900);
  const find = function (list, key) { return list.find(function (p) { return p.key === key; }); };
  assert.equal(find(work, "library").w, find(work, "screen").w);
  assert.ok(find(storage, "library").w < find(storage, "screen").w);
  assert.equal(find(storage, "harddisks").x, find(storage, "library").x + find(storage, "library").w + 10);
});

test("presets: a small window gives the layout of the minimum canvas", function () {
  const small = Logic.defaultPanels("work", 300, 200);
  const large = Logic.defaultPanels("work", Logic.MIN_CANVAS.w + 44, Logic.MIN_CANVAS.h + 44);
  for (let i = 0; i < small.length; i++) {
    assert.equal(small[i].x, large[i].x, small[i].key + " x");
    assert.equal(small[i].w, large[i].w, small[i].key + " w");
  }
});

test("presets: the minimum canvas holds the tallest side column and the widest low row", function () {
  // Side column of EMULATION: MACHINE 200, MEDIA 250 at least, TELEMETRY 340, gaps and margins.
  assert.equal(Logic.MIN_CANVAS.h, 28 + 200 + 10 + 250 + 10 + 340 + 12);
  // Low row of STORAGE: the library (320) and the hard disks (290) beside the side column.
  assert.ok(Logic.MIN_CANVAS.w - 518 >= 320 + 10 + 290);
});

// ---- the panel under a point ----

test("panel under a point: the last panel drawn wins; outside every panel gives null", function () {
  const panels = [
    { key: "screen", x: 0, y: 0, w: 100, h: 100 },
    { key: "library", x: 50, y: 50, w: 100, h: 100 },
  ];
  assert.equal(Logic.topPanelAt(panels, 10, 10), "screen");
  assert.equal(Logic.topPanelAt(panels, 60, 60), "library", "the library is drawn above the screen");
  assert.equal(Logic.topPanelAt(panels, 150, 150), "library", "the edge belongs to the panel");
  assert.equal(Logic.topPanelAt(panels, 151, 10), null);
  assert.equal(Logic.topPanelAt([], 10, 10), null);
});

test("bring to the top: the panel moves to the end, the others keep their order", function () {
  const key = function (p) { return p.key; };
  const list = [{ key: "screen" }, { key: "keyboard" }, { key: "library" }, { key: "feed" }];
  assert.deepEqual(Logic.moveToEnd(list, "keyboard", key).map(key), ["screen", "library", "feed", "keyboard"]);
  assert.deepEqual(Logic.moveToEnd(list, "feed", key).map(key), ["screen", "keyboard", "library", "feed"], "already last");
  assert.deepEqual(Logic.moveToEnd(list, "remote", key).map(key), ["screen", "keyboard", "library", "feed"], "unknown key");
  assert.deepEqual(Logic.moveToEnd([], "screen", key), []);
  assert.deepEqual(list.map(key), ["screen", "keyboard", "library", "feed"], "the list itself does not change");
});

// ---- the on-screen keyboard ----

test("keyboard: one rectangle per key, inside the box, without overlaps", function () {
  const layout = Logic.pcKeyboardLayout();
  const rects = Logic.keyRects(layout, Logic.KEYBOARD_COLUMNS, Logic.KEYBOARD_ROWS, 10, 20, 780, 200);
  assert.equal(rects.length, layout.length);
  for (const r of rects) {
    assert.ok(r.x >= 10 && r.y >= 20 && r.x + r.w <= 790 && r.y + r.h <= 220, (r.key.code || r.key.main) + " is inside the box");
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.equal(overlap, false, (a.key.code || a.key.main) + " overlaps " + (b.key.code || b.key.main));
    }
  }
});

test("keyboard: a key is twice as wide as a column and the keys are square in a wide box", function () {
  const layout = Logic.pcKeyboardLayout();
  const rects = Logic.keyRects(layout, Logic.KEYBOARD_COLUMNS, Logic.KEYBOARD_ROWS, 0, 0, 3900, 240);
  const q = rects.find(function (r) { return r.key.code === "KeyQ"; });
  const enter = rects.find(function (r) { return r.key.code === "NumpadEnter"; });
  assert.ok(Math.abs(q.w - q.h) < 0.001, "Q is square: " + q.w + " x " + q.h);
  assert.ok(q.h <= 40, "the height limits the size: " + q.h);
  assert.ok(enter.h > q.h * 1.9, "the keypad enter is two rows high");
});

test("keyboard: the 101 keys of a PC that the keymap knows, each code once", function () {
  const layout = Logic.pcKeyboardLayout();
  const codes = layout.map(function (k) { return k.code; });
  // 101 keys less Print Screen and Pause, which the keymap does not send.
  assert.equal(layout.length, 99);
  assert.equal(new Set(codes).size, codes.length, "no code twice");
  for (const code of codes) assert.notDeepEqual(Keymap.scancodes(code, true), [], code + " has a scan code");
  for (const code of ["Escape", "F1", "F12", "Backspace", "Enter", "Space", "ArrowUp", "Insert", "NumLock", "NumpadEnter", "Numpad0"]) {
    assert.ok(codes.indexOf(code) >= 0, code + " is on the keyboard");
  }
});

test("keyboard: Shift, Ctrl and Alt on both sides are the modifiers; the lock keys are ordinary keys", function () {
  const modifiers = Logic.pcKeyboardLayout().filter(function (k) { return k.modifier; }).map(function (k) { return k.code; }).sort();
  assert.deepEqual(modifiers, ["AltLeft", "AltRight", "ControlLeft", "ControlRight", "ShiftLeft", "ShiftRight"]);
});

test("keyboard: every row of the main block is 30 columns wide; the blocks keep their columns", function () {
  const layout = Logic.pcKeyboardLayout();
  for (let row = 2; row <= 6; row++) {
    const main = layout.filter(function (k) { return k.r === row && k.c <= 30; });
    const width = main.reduce(function (sum, k) { return sum + k.s; }, 0);
    assert.equal(width, 30, "row " + row + " of the main block");
  }
  for (const k of layout) {
    assert.ok(k.c >= 1 && k.c + k.s - 1 <= Logic.KEYBOARD_COLUMNS, k.code + " is in the columns");
    assert.ok(k.r >= 1 && k.r + k.rs - 1 <= Logic.KEYBOARD_ROWS, k.code + " is in the rows");
    if (/^(Numpad|NumLock)/.test(k.code)) assert.ok(k.c >= 39, k.code + " is in the keypad");
  }
});

test("keyboard modifiers: tap holds for one key, a quick second tap locks, a third tap lets go", function () {
  let m = Logic.tapModifier("off", 0, 1000, 350);
  assert.deepEqual(m, { state: "latched", at: 1000 });
  m = Logic.tapModifier(m.state, m.at, 1200, 350);
  assert.deepEqual(m, { state: "locked", at: 1000 });
  m = Logic.tapModifier(m.state, m.at, 5000, 350);
  assert.deepEqual(m, { state: "off", at: 0 });
});

test("keyboard modifiers: a slow second tap lets the latched modifier go instead of locking it", function () {
  assert.deepEqual(Logic.tapModifier("latched", 1000, 1350, 350), { state: "off", at: 0 }, "exactly at the limit");
  assert.deepEqual(Logic.tapModifier("latched", 1000, 1349, 350), { state: "locked", at: 1000 });
});

// ---- telemetry ----

// The BIOS data area as the read gives it (little-endian).
function biosData(values) {
  const bytes = new Uint8Array(Logic.READ_LENGTH);
  const at = function (addr) { return addr - Logic.READ_START; };
  const D = Logic.BIOS_DATA;
  const put16 = function (addr, v) { bytes[at(addr)] = v & 255; bytes[at(addr) + 1] = (v >>> 8) & 255; };
  put16(D.equipment, values.equipment);
  put16(D.baseMemoryKB, values.baseMemoryKB);
  bytes[at(D.keyboardFlags)] = values.keyboardFlags;
  bytes[at(D.videoMode)] = values.videoMode;
  put16(D.columns, values.columns);
  put16(D.timerTicks, values.timerTicks & 0xffff);
  put16(D.timerTicks + 2, values.timerTicks >>> 16);
  bytes[at(D.hardDisks)] = values.hardDisks;
  bytes[at(D.rows)] = values.rows;
  return bytes;
}

// A PC at the DOS prompt: two floppy drives, 640 KB, 80 x 25 text, one hard disk, Num Lock on.
const DOS_PROMPT = {
  equipment: 0x0041 | 0x0020, baseMemoryKB: 640, keyboardFlags: 0x20, videoMode: 3, columns: 80,
  timerTicks: 0x00012345, hardDisks: 1, rows: 24,
};

test("telemetry: the read covers every BIOS value it decodes", function () {
  assert.equal(Logic.READ_START, 0x400);
  for (const name of Object.keys(Logic.BIOS_DATA)) {
    const addr = Logic.BIOS_DATA[name];
    assert.ok(addr >= Logic.READ_START && addr + 4 <= Logic.READ_START + Logic.READ_LENGTH, name + " is in the read");
  }
});

test("telemetry: the BIOS data area is decoded little-endian, with the drives, the mode and the keys", function () {
  const v = Logic.readBiosData(biosData(DOS_PROMPT));
  assert.deepEqual(v, {
    equipment: 0x61, floppyDrives: 2, baseMemoryKB: 640, keyboardFlags: 0x20, flags: ["NUM"],
    videoMode: 3, columns: 80, rows: 25, timerTicks: 0x12345, hardDisks: 1, valid: true,
  });
});

test("telemetry: no floppy bit gives 0 drives; the shift and lock flags are named in bit order", function () {
  const v = Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { equipment: 0x00c0, keyboardFlags: 0xff })));
  assert.equal(v.floppyDrives, 0, "bit 0 is off: the count bits do not matter");
  assert.deepEqual(v.flags, ["RSHIFT", "LSHIFT", "CTRL", "ALT", "SCROLL", "NUM", "CAPS", "INS"]);
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { equipment: 1 }))).floppyDrives, 1);
});

test("telemetry: a BIOS without the rows byte gives 25 rows", function () {
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { rows: 0 }))).rows, 25);
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { rows: 49 }))).rows, 50);
});

test("telemetry: the values are not valid before the BIOS sets them up", function () {
  assert.equal(Logic.readBiosData(new Uint8Array(Logic.READ_LENGTH)).valid, false, "all zero");
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { baseMemoryKB: 641 }))).valid, false, "more than 640 KB");
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { columns: 0 }))).valid, false, "no text columns");
  assert.equal(Logic.readBiosData(biosData(Object.assign({}, DOS_PROMPT, { baseMemoryKB: 1 }))).valid, true, "the lowest value");
});

test("telemetry: video mode names", function () {
  assert.deepEqual([0, 1, 2, 3, 7].map(Logic.videoModeName), ["TEXT", "TEXT", "TEXT", "TEXT", "TEXT"]);
  assert.deepEqual([4, 6, 0x0d, 0x10, 0x11, 0x13].map(Logic.videoModeName), ["CGA", "CGA", "EGA", "EGA", "VGA", "VGA"]);
  assert.equal(Logic.videoModeName(0x6a), "MODE 6AH");
  assert.equal(Logic.videoModeName(8), "MODE 08H");
});

test("telemetry rates: speed, MIPS, pictures and timer interrupts per second between two samples", function () {
  const a = { t: 1000, timeMs: 5000, instructions: 1e6, frames: 100, interrupts: 500 };
  const b = { t: 1500, timeMs: 5500, instructions: 1e6 + 25e6, frames: 130, interrupts: 509.1 };
  const r = Logic.rateStep(a, b);
  assert.equal(r.dt, 0.5);
  assert.equal(r.speedPct, 100, "the PC time moves with the real time");
  assert.equal(r.mips, 50);
  assert.equal(r.fps, 60);
  assert.ok(Math.abs(r.timerHz - 18.2) < 1e-9, "the 18.2 Hz timer: " + r.timerHz);
  assert.equal(Logic.rateStep(a, Object.assign({}, b, { timeMs: 5250 })).speedPct, 50, "half the real speed");
});

test("telemetry rates: no first sample, no time, or counters that move back give null", function () {
  const a = { t: 1000, timeMs: 5000, instructions: 5000, frames: 10, interrupts: 3 };
  assert.equal(Logic.rateStep(null, a), null);
  assert.equal(Logic.rateStep(a, Object.assign({}, a)), null, "no time passed");
  assert.equal(Logic.rateStep(a, { t: 1250, timeMs: 10, instructions: 10, frames: 0, interrupts: 0 }), null, "a new start");
  assert.equal(Logic.rateStep(a, Object.assign({}, a, { t: 1250, interrupts: 2 })), null, "the interrupts moved back");
  assert.deepEqual(Logic.rateStep(a, Object.assign({}, a, { t: 1250 })), { dt: 0.25, speedPct: 0, mips: 0, fps: 0, timerHz: 0 }, "a paused PC");
});

test("sizes: bytes, KB and MB, also past 2 GB; bad input is 0 B", function () {
  assert.equal(Logic.formatSize(0), "0 B");
  assert.equal(Logic.formatSize(1023), "1023 B");
  assert.equal(Logic.formatSize(1024), "1.0 KB");
  assert.equal(Logic.formatSize(819200), "800.0 KB");
  assert.equal(Logic.formatSize(4 * 1024 * 1024 * 1024), "4096.0 MB");
  assert.equal(Logic.formatSize(undefined), "0 B");
  assert.equal(Logic.formatSize(-3), "0 B");
});

(async function main() {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); } catch (err) { failed++; console.error("FAIL - " + t.name + "\n" + (err && err.stack ? err.stack : err)); }
  }
  if (failed) { console.error(failed + " test(s) failed"); process.exit(1); }
  console.log("deck_logic.test.js passed (" + tests.length + " tests)");
})();
