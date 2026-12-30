// Pure logic of the Neon Deck page (index.html): no DOM, no p5, no machine. The deck
// scripts use it in the page, and tests/library/deck_logic.test.js loads it in Node.
//
// - clipPathFor / fitAspect: the emulator screen is a DOM canvas over the p5 canvas; the
//   deck panels drawn above it are cut out of it with an even-odd clip path.
// - LAYOUT_PRESETS / defaultPanels / topPanelAt / moveToEnd: the panel rectangles of each
//   preset, the panel under a point (for file drops) and a panel brought to the top.
// - pcKeyboardLayout / keyRects / tapModifier: the on-screen PC keyboard (101 keys), the
//   rectangles of its keys, and its one-shot / locked modifiers.
// - readBiosData / videoModeName / rateStep: the TELEMETRY panel values from the BIOS
//   data area and two samples of the machine counters (inspect of the worker).
(function (root) {
  "use strict";

  // ---- the screen overlay ----

  // CSS clip-path that keeps rect and removes the parts of holes that overlap it. The
  // coordinates of the path are relative to rect. "" when no hole overlaps rect.
  function clipPathFor(rect, holes) {
    let cuts = "";
    for (const hole of holes || []) {
      const x0 = Math.max(0, hole.x - rect.x);
      const y0 = Math.max(0, hole.y - rect.y);
      const x1 = Math.min(rect.w, hole.x + hole.w - rect.x);
      const y1 = Math.min(rect.h, hole.y + hole.h - rect.y);
      if (x1 > x0 && y1 > y0) cuts += " M" + x0 + " " + y0 + " H" + x1 + " V" + y1 + " H" + x0 + " Z";
    }
    return cuts ? "path(evenodd, 'M0 0 H" + rect.w + " V" + rect.h + " H0 Z" + cuts + "')" : "";
  }

  // The largest size with the given aspect (width / height) that fits in the area, in
  // whole pixels, at least 1 x 1.
  function fitAspect(areaW, areaH, aspect) {
    let w = Math.max(1, Math.floor(areaW));
    let h = Math.round(w / aspect);
    if (h > areaH) {
      h = Math.max(1, Math.floor(areaH));
      w = Math.max(1, Math.round(h * aspect));
    }
    return { w: w, h: Math.max(1, h) };
  }

  // ---- layout presets ----

  const SCREEN_ASPECT = 4 / 3;            // a PC screen has this shape in every mode
  const LAYOUT_PRESETS = {
    emulation: ["screen", "machine", "panels", "media", "telemetry"],
    work: ["screen", "machine", "panels", "media", "feed", "library", "snapshots"],
    storage: ["screen", "machine", "panels", "media", "library", "harddisks", "remote"],
  };
  const PRESET_NAMES = Object.keys(LAYOUT_PRESETS);

  function isPreset(name) {
    return Object.prototype.hasOwnProperty.call(LAYOUT_PRESETS, name);
  }

  // The smallest canvas of the deck page. It holds every panel of every preset at its
  // minimum size: in height the side column of EMULATION (MACHINE 200, MEDIA 250 and
  // TELEMETRY 340 px), in width the low row of STORAGE (library 320 and hard disks 290 px).
  // In a smaller window the page scrolls.
  const MIN_CANVAS = { w: 1140, h: 850 };

  // Every panel of the deck with its rectangle for the preset, computed from the size of
  // the browser window. visible tells if the preset shows it.
  //
  // Three columns: the left one (Neon Deck tools, PANELS, SNAPSHOTS), the middle one (the
  // screen and the low row under it) and the side one (MACHINE, MEDIA and one panel under
  // them). The panels of a column never overlap and never go below the canvas.
  function defaultPanels(preset, viewW, viewH) {
    const name = isPreset(preset) ? preset : "work";
    const cw = Math.max(MIN_CANVAS.w, viewW - 44);
    const ch = Math.max(MIN_CANVAS.h, viewH - 44);
    // The screen follows the window (at least 700 px), not the canvas: in a short window
    // it stays in view and the page scrolls to the panels under it.
    const windowH = Math.max(700, viewH - 44);
    const gap = 10;
    const left = 160;
    const sideW = 330;
    const sideX = cw - sideW - 18;
    const screenW = sideX - gap - left;
    // The screen panel has a 24 px title bar and an 18 px footer around the display.
    const fitH = Math.round((screenW - 12) / SCREEN_ASPECT + 42);
    const screenH = Math.min(fitH, name === "emulation" ? windowH - 40 : Math.round(windowH * 0.62));
    // The low row, at least as high as its tallest minimum (the hard disks). In EMULATION
    // the screen takes the whole height: the low-row panels (hidden there, opened from
    // PANELS) go up over the bottom of the screen to stay inside the canvas.
    const lowH = Math.max(220, ch - (28 + screenH + gap) - 12);
    const lowY = Math.min(28 + screenH + gap, ch - 12 - lowH);
    // The side column: MACHINE, MEDIA, then the panel under them (DATA FEED, TELEMETRY,
    // REMOTE SYNC) to the bottom of the canvas. MEDIA ends with the screen when it can, at
    // most 260 px, and gets shorter (to its 250 px) to leave TELEMETRY its 340 px. Outside
    // EMULATION the other panels under MEDIA start with the low row.
    const machineH = 200;
    const mediaY = 28 + machineH + gap;
    const mediaH = Math.max(250, Math.min(screenH - machineH - gap, 260, ch - 12 - 340 - gap - mediaY));
    const underMediaY = mediaY + mediaH + gap;
    const telemetryH = ch - 12 - underMediaY;
    const sideLowY = name === "emulation" ? underMediaY : Math.max(lowY, underMediaY);
    const sideLowH = ch - 12 - sideLowY;
    // The left column: the Neon Deck tools (they end at y = 288), PANELS, SNAPSHOTS.
    const panelsY = 298;
    const panelsH = 300;
    const snapY = panelsY + panelsH + gap;
    const snapH = Math.min(220, ch - snapY - 12);
    // STORAGE: the hard disks on the right of the low row, the library on the left.
    const rightW = Math.max(290, Math.round(screenW * 0.4));
    const leftW = screenW - rightW - gap;
    const rightX = left + leftW + gap;
    // WORK gives the low row to the library; STORAGE shares it with the hard disks.
    const libraryW = name === "storage" ? leftW : screenW;
    const panels = [
      { key: "screen", x: left, y: 28, w: screenW, h: screenH, label: "PC", accent: "line", minSize: { w: 520, h: 240 } },
      { key: "machine", x: sideX, y: 28, w: sideW, h: machineH, label: "MACHINE", accent: "amber", minSize: { w: 260, h: 190 } },
      { key: "panels", x: 18, y: panelsY, w: 132, h: panelsH, label: "PANELS", accent: "amber", minSize: { w: 120, h: 290 } },
      { key: "media", x: sideX, y: 28 + machineH + gap, w: sideW, h: mediaH, label: "MEDIA", accent: "pink", minSize: { w: 260, h: 250 } },
      { key: "keyboard", x: left, y: lowY, w: screenW, h: lowH, label: "KEYBOARD", accent: "line", minSize: { w: 480, h: 150 } },
      { key: "library", x: left, y: lowY, w: libraryW, h: lowH, label: "FLOPPY LIBRARY", accent: "amber", minSize: { w: 320, h: 200 } },
      { key: "harddisks", x: rightX, y: lowY, w: rightW, h: lowH, label: "HARD DISKS", accent: "pink", minSize: { w: 280, h: 220 } },
      { key: "snapshots", x: 18, y: snapY, w: 132, h: snapH, label: "SNAPSHOTS", accent: "amber", minSize: { w: 120, h: 160 } },
      { key: "feed", x: sideX, y: sideLowY, w: sideW, h: sideLowH, label: "DATA FEED", accent: "line", minSize: { w: 220, h: 120 } },
      // EMULATION shows TELEMETRY in place of the DATA FEED.
      { key: "telemetry", x: sideX, y: underMediaY, w: sideW, h: telemetryH, label: "TELEMETRY", accent: "line", minSize: { w: 300, h: 340 } },
      { key: "remote", x: sideX, y: sideLowY, w: sideW, h: sideLowH, label: "REMOTE SYNC (WEBDAV)", accent: "pink", minSize: { w: 320, h: 230 } },
    ];
    const visible = new Set(LAYOUT_PRESETS[name]);
    for (const panel of panels) panel.visible = visible.has(panel.key);
    return panels;
  }

  // The key of the topmost panel that contains the point (the last one in drawing order),
  // or null. Panels are { key, x, y, w, h }.
  function topPanelAt(panels, x, y) {
    for (let i = panels.length - 1; i >= 0; i--) {
      const p = panels[i];
      if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) return p.key;
    }
    return null;
  }

  // A copy of the list with the items of the key moved to the end, in the same order.
  // The deck draws panels in list order, so the last one is on top. keyOf reads the key
  // of an item.
  function moveToEnd(list, key, keyOf) {
    const rest = list.filter(function (item) { return keyOf(item) !== key; });
    const moved = list.filter(function (item) { return keyOf(item) === key; });
    return rest.concat(moved);
  }

  // ---- the on-screen keyboard ----

  // Rectangles of the keys of a grid layout (pcKeyboardLayout: c = first column, s =
  // column span, r = row, rs = row span, all from 1) in the box x, y, w, h. The cells
  // keep their proportion: a column is half a key wide and a row is one key high.
  function keyRects(layout, columns, rows, x, y, w, h) {
    const col = Math.min(w / columns, h / rows / 2);
    const row = col * 2;
    const gap = Math.max(1, col * 0.12);
    return layout.map(function (k) {
      return {
        key: k,
        x: x + (k.c - 1) * col + gap / 2,
        y: y + (k.r - 1) * row + gap / 2,
        w: k.s * col - gap,
        h: (k.rs || 1) * row - gap,
      };
    });
  }

  // A tap on a modifier key (Shift, Ctrl, Alt): the first tap holds it for the next
  // key ("latched"), a second tap within lockMs locks it, any other tap lets it go. state
  // is "off" | "latched" | "locked"; at is the time of the tap that latched it.
  function tapModifier(state, at, now, lockMs) {
    if (state === "off") return { state: "latched", at: now };
    if (state === "latched" && now - at < lockMs) return { state: "locked", at: at };
    return { state: "off", at: 0 };
  }

  // The on-screen PC keyboard: the 101-key layout in a grid of half-key columns (the
  // main block in columns 1-30, the cursor block in 32-37, the numeric keypad in 39-46)
  // and 6 rows. Each key is { code (KeyboardEvent.code, see js/core/keymap.js), c, s, r,
  // rs, type ("light" for characters, "dark" for the others), main, top, icon,
  // modifier }. The keys that the keymap does not know (Print Screen, Pause) are not here.
  const KEYBOARD_COLUMNS = 46;
  const KEYBOARD_ROWS = 6;

  function pcKeyboardLayout() {
    const keys = [];
    function add(code, c, r, s, type, legend, extra) {
      keys.push(Object.assign({ code: code, c: c, r: r, s: s, rs: 1, type: type }, legend, extra || {}));
    }
    function row(r, c, list) {
      list.forEach(function (entry, i) { add(entry[0], c + i * 2, r, 2, "light", entry[1]); });
    }

    // Row 1: Esc, F1-F12 in groups of four, Scroll Lock.
    add("Escape", 1, 1, 2, "dark", { main: "Esc" });
    for (let i = 0; i < 12; i++) add("F" + (i + 1), 4 + i * 2 + Math.floor(i / 4), 1, 2, "dark", { main: "F" + (i + 1) });
    add("ScrollLock", 32, 1, 2, "dark", { main: "Scroll" });

    // Row 2: the digits.
    add("Backquote", 1, 2, 2, "light", { main: "`", top: "~" });
    row(2, 3, [["Digit1", { main: "1", top: "!" }], ["Digit2", { main: "2", top: "@" }], ["Digit3", { main: "3", top: "#" }],
      ["Digit4", { main: "4", top: "$" }], ["Digit5", { main: "5", top: "%" }], ["Digit6", { main: "6", top: "^" }],
      ["Digit7", { main: "7", top: "&" }], ["Digit8", { main: "8", top: "*" }], ["Digit9", { main: "9", top: "(" }],
      ["Digit0", { main: "0", top: ")" }], ["Minus", { main: "-", top: "_" }], ["Equal", { main: "=", top: "+" }]]);
    add("Backspace", 27, 2, 4, "dark", { main: "Backspace" });

    // Row 3: Tab and QWERTY.
    add("Tab", 1, 3, 3, "dark", { main: "Tab" });
    row(3, 4, "QWERTYUIOP".split("").map(function (ch) { return ["Key" + ch, { main: ch }]; })
      .concat([["BracketLeft", { main: "[", top: "{" }], ["BracketRight", { main: "]", top: "}" }]]));
    add("Backslash", 28, 3, 3, "light", { main: "\\", top: "|" });

    // Row 4: Caps Lock, the home row, Enter.
    add("CapsLock", 1, 4, 4, "dark", { main: "Caps Lock" });
    row(4, 5, "ASDFGHJKL".split("").map(function (ch) { return ["Key" + ch, { main: ch }]; })
      .concat([["Semicolon", { main: ";", top: ":" }], ["Quote", { main: "'", top: "\"" }]]));
    add("Enter", 27, 4, 4, "dark", { main: "Enter" });

    // Row 5: the Shift keys.
    add("ShiftLeft", 1, 5, 5, "dark", { main: "Shift", modifier: true });
    row(5, 6, "ZXCVBNM".split("").map(function (ch) { return ["Key" + ch, { main: ch }]; })
      .concat([["Comma", { main: ",", top: "<" }], ["Period", { main: ".", top: ">" }], ["Slash", { main: "/", top: "?" }]]));
    add("ShiftRight", 26, 5, 5, "dark", { main: "Shift", modifier: true });

    // Row 6: Ctrl, Alt, Space.
    add("ControlLeft", 1, 6, 4, "dark", { main: "Ctrl", modifier: true });
    add("AltLeft", 5, 6, 4, "dark", { main: "Alt", modifier: true });
    add("Space", 9, 6, 14, "light", { main: "" });
    add("AltRight", 23, 6, 4, "dark", { main: "Alt", modifier: true });
    add("ControlRight", 27, 6, 4, "dark", { main: "Ctrl", modifier: true });

    // The cursor block.
    add("Insert", 32, 2, 2, "dark", { main: "Ins" });
    add("Home", 34, 2, 2, "dark", { main: "Home" });
    add("PageUp", 36, 2, 2, "dark", { main: "PgUp" });
    add("Delete", 32, 3, 2, "dark", { main: "Del" });
    add("End", 34, 3, 2, "dark", { main: "End" });
    add("PageDown", 36, 3, 2, "dark", { main: "PgDn" });
    add("ArrowUp", 34, 5, 2, "dark", { icon: "arrow-up" });
    add("ArrowLeft", 32, 6, 2, "dark", { icon: "arrow-left" });
    add("ArrowDown", 34, 6, 2, "dark", { icon: "arrow-down" });
    add("ArrowRight", 36, 6, 2, "dark", { icon: "arrow-right" });

    // The numeric keypad.
    const pad = { pad: true };
    add("NumLock", 39, 2, 2, "dark", { main: "Num" }, pad);
    add("NumpadDivide", 41, 2, 2, "dark", { main: "/" }, pad);
    add("NumpadMultiply", 43, 2, 2, "dark", { main: "*" }, pad);
    add("NumpadSubtract", 45, 2, 2, "dark", { main: "-" }, pad);
    [["7", 3], ["8", 3], ["9", 3], ["4", 4], ["5", 4], ["6", 4], ["1", 5], ["2", 5], ["3", 5]].forEach(function (entry, i) {
      add("Numpad" + entry[0], 39 + (i % 3) * 2, entry[1], 2, "light", { main: entry[0] }, pad);
    });
    add("NumpadAdd", 45, 3, 2, "dark", { main: "+" }, { pad: true, rs: 2 });
    add("Numpad0", 39, 6, 4, "light", { main: "0" }, pad);
    add("NumpadDecimal", 43, 6, 2, "light", { main: "." }, pad);
    add("NumpadEnter", 45, 5, 2, "dark", { main: "Ent" }, { pad: true, rs: 2 });
    return keys;
  }

  // ---- telemetry ----

  // The BIOS data area (segment 0x40), read from READ_START. The PC is little-endian.
  const BIOS_DATA = {
    equipment: 0x410,      // word: bit 0 = floppy drives present, bits 6-7 = their count - 1
    baseMemoryKB: 0x413,   // word: conventional memory in KB
    keyboardFlags: 0x417,  // byte: the shift and lock keys
    videoMode: 0x449,      // byte: the video mode
    columns: 0x44a,        // word: text columns
    timerTicks: 0x46c,     // long: +1 at each timer interrupt (18.2 a second)
    hardDisks: 0x475,      // byte: the number of hard disks the BIOS found
    rows: 0x484,           // byte: text rows - 1 (EGA and VGA)
  };
  const READ_START = 0x400;
  const READ_LENGTH = 0x100;
  const KEYBOARD_FLAGS = ["RSHIFT", "LSHIFT", "CTRL", "ALT", "SCROLL", "NUM", "CAPS", "INS"];

  function u8(bytes, addr) {
    return bytes[addr - READ_START];
  }

  function u16(bytes, addr) {
    const o = addr - READ_START;
    return bytes[o] | (bytes[o + 1] << 8);
  }

  function u32(bytes, addr) {
    const o = addr - READ_START;
    return (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
  }

  // The values of the BIOS data area from the bytes read at READ_START (READ_LENGTH of
  // them). valid is false until the BIOS has set them up: the conventional memory must be
  // 1-640 KB and the text columns more than 0. flags lists the names of the shift and lock
  // keys that are on (KEYBOARD_FLAGS).
  function readBiosData(bytes) {
    const equipment = u16(bytes, BIOS_DATA.equipment);
    const keyboard = u8(bytes, BIOS_DATA.keyboardFlags);
    const v = {
      equipment: equipment,
      floppyDrives: equipment & 1 ? ((equipment >> 6) & 3) + 1 : 0,
      baseMemoryKB: u16(bytes, BIOS_DATA.baseMemoryKB),
      keyboardFlags: keyboard,
      flags: KEYBOARD_FLAGS.filter(function (name, bit) { return keyboard & (1 << bit); }),
      videoMode: u8(bytes, BIOS_DATA.videoMode),
      columns: u16(bytes, BIOS_DATA.columns),
      rows: (u8(bytes, BIOS_DATA.rows) || 24) + 1,
      timerTicks: u32(bytes, BIOS_DATA.timerTicks),
      hardDisks: u8(bytes, BIOS_DATA.hardDisks),
    };
    v.valid = v.baseMemoryKB > 0 && v.baseMemoryKB <= 640 && v.columns > 0;
    return v;
  }

  // A short name of a video mode: the text modes of the BIOS, the CGA, EGA and VGA
  // graphics modes, and "MODE 6AH" for the others.
  function videoModeName(mode) {
    if ([0, 1, 2, 3, 7].indexOf(mode) >= 0) return "TEXT";
    if (mode >= 4 && mode <= 6) return "CGA";
    if (mode >= 0x0d && mode <= 0x10) return "EGA";
    if (mode >= 0x11 && mode <= 0x13) return "VGA";
    return "MODE " + (mode >>> 0).toString(16).toUpperCase().padStart(2, "0") + "H";
  }

  // Rates between two samples { t (real ms), timeMs (the PC's time in ms), instructions,
  // frames, interrupts (timer interrupts) }. null when the real time did not move or a
  // counter moved back (a new start or a snapshot load).
  function rateStep(previous, sample) {
    if (!previous) return null;
    const dt = (sample.t - previous.t) / 1000;
    const pcSeconds = (sample.timeMs - previous.timeMs) / 1000;
    const instructions = sample.instructions - previous.instructions;
    const frames = sample.frames - previous.frames;
    const interrupts = sample.interrupts - previous.interrupts;
    if (!(dt > 0) || pcSeconds < 0 || instructions < 0 || frames < 0 || interrupts < 0) return null;
    return {
      dt: dt,
      speedPct: (pcSeconds / dt) * 100,
      mips: instructions / dt / 1e6,
      fps: frames / dt,
      timerHz: interrupts / dt,
    };
  }

  // "1.5 MB", "12.0 KB", "512 B". No "| 0": sizes can pass 2 GB (the host heap).
  function formatSize(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
    if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
    return Math.round(n) + " B";
  }

  const api = {
    clipPathFor: clipPathFor,
    fitAspect: fitAspect,
    SCREEN_ASPECT: SCREEN_ASPECT,
    LAYOUT_PRESETS: LAYOUT_PRESETS,
    MIN_CANVAS: MIN_CANVAS,
    PRESET_NAMES: PRESET_NAMES,
    isPreset: isPreset,
    defaultPanels: defaultPanels,
    topPanelAt: topPanelAt,
    moveToEnd: moveToEnd,
    keyRects: keyRects,
    tapModifier: tapModifier,
    KEYBOARD_COLUMNS: KEYBOARD_COLUMNS,
    KEYBOARD_ROWS: KEYBOARD_ROWS,
    pcKeyboardLayout: pcKeyboardLayout,
    BIOS_DATA: BIOS_DATA,
    KEYBOARD_FLAGS: KEYBOARD_FLAGS,
    READ_START: READ_START,
    READ_LENGTH: READ_LENGTH,
    readBiosData: readBiosData,
    videoModeName: videoModeName,
    rateStep: rateStep,
    formatSize: formatSize,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.V86_PCDeckLogic = api;
})(typeof window !== "undefined" ? window : this);
