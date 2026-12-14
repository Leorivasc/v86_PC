"use strict";
// The actions of the automation, on a PC: the page that is open in Chrome (page.js, real
// time) or a PC in Node (headless.js, emulated time).

const fs = require("fs");
const path = require("path");

const MAX_WAIT_MS = 60000;
const MAX_READ = 65536;
const MOST_FLOPPY_BYTES = 2949120;

// US layout: the characters that need no table are letters and digits.
const PUNCTUATION = {
  " ": ["Space"], "\n": ["Enter"], "\t": ["Tab"], "-": ["Minus"], "=": ["Equal"],
  "[": ["BracketLeft"], "]": ["BracketRight"], ";": ["Semicolon"], "'": ["Quote"], "\\": ["Backslash"],
  ",": ["Comma"], ".": ["Period"], "/": ["Slash"], "`": ["Backquote"],
  "_": ["Minus", true], "+": ["Equal", true], "{": ["BracketLeft", true], "}": ["BracketRight", true],
  ":": ["Semicolon", true], "\"": ["Quote", true], "|": ["Backslash", true], "<": ["Comma", true],
  ">": ["Period", true], "?": ["Slash", true], "~": ["Backquote", true],
  "!": ["Digit1", true], "@": ["Digit2", true], "#": ["Digit3", true], "$": ["Digit4", true],
  "%": ["Digit5", true], "^": ["Digit6", true], "&": ["Digit7", true], "*": ["Digit8", true],
  "(": ["Digit9", true], ")": ["Digit0", true],
};
const ALIASES = { Ctrl: "ControlLeft", Alt: "AltLeft", Shift: "ShiftLeft", Esc: "Escape" };
const BUTTONS = { left: 1, right: 2, middle: 4 };

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function number(value, name, least, most, fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Number.isInteger(value) || value < least || value > most) {
    throw fail("bad_arguments", name + " must be a whole number from " + least + " to " + most + ".");
  }
  return value;
}

function keyOf(character) {
  if (/^[a-z]$/.test(character)) return ["Key" + character.toUpperCase()];
  if (/^[A-Z]$/.test(character)) return ["Key" + character, true];
  if (/^[0-9]$/.test(character)) return ["Digit" + character];
  if (Object.prototype.hasOwnProperty.call(PUNCTUATION, character)) return PUNCTUATION[character];
  throw fail("bad_arguments", "This character cannot be typed: " + JSON.stringify(character));
}

// options: page (createPage or createHeadlessPage), cwd, confinePaths.
function createActions({ page, cwd, confinePaths }) {
  const root = fs.realpathSync(cwd);
  // The page's PC runs by itself. A headless one runs only while we wait for it.
  const pause = page.sleep ? (ms) => page.sleep(ms) : sleep;
  const headlessOnly = () => {
    if (!page.headless) throw fail("headless_only", "Only a headless PC has this action.");
  };

  // The full path of a file argument. Links are followed before the check.
  function resolve(file) {
    if (typeof file !== "string" || !file) throw fail("bad_arguments", "A path is needed.");
    const full = path.resolve(root, file);
    const real = fs.existsSync(full) ? fs.realpathSync(full)
      : path.join(fs.realpathSync(path.dirname(full)), path.basename(full));
    if (confinePaths && real !== root && !real.startsWith(root + path.sep)) {
      throw fail("path_denied", "The path is outside " + root + ": " + file);
    }
    return real;
  }

  async function tap(code, shift, hold) {
    if (shift) await page.control("key", "ShiftLeft", true);
    await page.control("key", code, true);
    await pause(hold);
    await page.control("key", code, false);
    if (shift) await page.control("key", "ShiftLeft", false);
    await pause(hold);
  }

  function confirmed(args, what) {
    if (args.confirm !== true) {
      throw fail("needs_confirm", what + " loses what the PC has not saved. Give confirm: true.");
    }
  }

  const drive = (args) => number(args.drive, "drive", 0, 1, 0);
  const running = async () => (await page.control("state")).running;

  const system = {
    async getState() { return page.control("state"); },
    async power(args) {
      if (typeof args.on !== "boolean") throw fail("bad_arguments", "on must be true or false.");
      if (await running()) confirmed(args, args.on ? "A restart" : "Power off");
      await page.control("power", { on: args.on, mips: args.mips, memoryMB: args.memoryMB });
      return page.control("state");
    },
    async reset(args) {
      confirmed(args, "A reset");
      await page.control("reset");
      return {};
    },
    async pause() { await page.control("pause", true); return {}; },
    async resume() { await page.control("pause", false); return {}; },
    async wait(args) {
      await pause(number(args.ms, "ms", 0, MAX_WAIT_MS));
      return {};
    },
    // The speed over `ms` of real time.
    async measure(args) {
      const ms = number(args.ms, "ms", 200, MAX_WAIT_MS, 3000);
      const before = await page.control("state");
      if (!before.running) throw fail("page_error", "The machine is off.");
      const start = Date.now();
      await pause(ms);
      const after = await page.control("state");
      const wall = Math.max(1, Date.now() - start);
      const a = before.machine, b = after.machine;
      const interrupts = (b.timerInterrupts - a.timerInterrupts) / wall * 1000;
      const round = (value) => Math.round(value * 10) / 10;
      return {
        screen: b.width + "x" + b.height, ms: wall,
        pcTimePercent: Math.round((b.timeMs - a.timeMs) / wall * 100),
        mips: round((b.instructions - a.instructions) / wall / 1000),
        clockMips: round(b.clockMips),
        picturesPerSecond: round((after.pictures - before.pictures) / wall * 1000),
        timerAskedHz: b.timerHz, timerInterruptsPerSecond: Math.round(interrupts),
      };
    },
  };

  const media = {
    async listDisks() { return page.control("listDisks"); },
    // A disk of the floppy library ({ id }), or a file of this computer ({ path }).
    async mountFloppy(args) {
      if (args.id !== undefined) {
        await page.control("mountFloppy", drive(args), String(args.id));
        return {};
      }
      const file = resolve(args.path);
      if (!fs.existsSync(file)) throw fail("not_found", "File not found: " + args.path);
      if (fs.statSync(file).size > MOST_FLOPPY_BYTES) throw fail("bad_arguments", "Too large for a floppy.");
      const name = await page.control("insertFloppy", drive(args), path.basename(file), fs.readFileSync(file).toString("base64"));
      return { name };
    },
    async ejectFloppy(args) { await page.control("ejectFloppy", drive(args)); return {}; },
    async mountHardDisk(args) {
      const unit = number(args.unit, "unit", 0, 1, 0);
      if (args.path !== undefined) {
        headlessOnly();
        const file = resolve(args.path);
        if (!fs.existsSync(file)) throw fail("not_found", "File not found: " + args.path);
        await page.control("insertHardDisk", unit, file);
      } else {
        await page.control("mountHardDisk", unit, args.id === null ? null : String(args.id));
      }
      return { pending: await running() };
    },
    async saveDisk(args) {
      headlessOnly();
      return page.control("saveDisk", args.disk, resolve(args.out));
    },
  };

  const input = {
    // { key: "KeyA" | "Enter" | "Esc" | ..., action: "tap" | "press" | "release", modifiers }
    async key(args) {
      const code = ALIASES[args.key] || args.key;
      const action = args.action || "tap";
      if (!["tap", "press", "release"].includes(action)) throw fail("bad_arguments", "Unknown action: " + action);
      const modifiers = (args.modifiers || []).map((name) => ALIASES[name] || name);
      const hold = number(args.hold, "hold", 10, 10000, 60);
      if (action !== "release") {
        for (const name of modifiers) await page.control("key", name, true);
        await page.control("key", code, true);
      }
      if (action === "tap") await pause(hold);
      if (action !== "press") {
        await page.control("key", code, false);
        for (const name of modifiers) await page.control("key", name, false);
      }
      return {};
    },
    async typeText(args) {
      if (typeof args.text !== "string" || args.text.length > 2000) throw fail("bad_arguments", "text: up to 2000 characters.");
      const keys = Array.from(args.text.replace(/\r\n?/g, "\n"), keyOf); // all or nothing
      const hold = number(args.hold, "hold", 10, 1000, 30);
      for (const [code, shift] of keys) await tap(code, shift, hold);
      return { typed: keys.length };
    },
    // Relative movement: down is positive.
    async mouse(args) {
      const limit = 4096;
      await page.control("mouse", number(args.dx, "dx", -limit, limit, 0), number(args.dy, "dy", -limit, limit, 0),
        (args.buttons || []).reduce((mask, name) => {
          if (!BUTTONS[name]) throw fail("bad_arguments", "Unknown button: " + name);
          return mask | BUTTONS[name];
        }, 0));
      return {};
    },
    async click(args) {
      const mask = BUTTONS[args.button || "left"];
      if (!mask) throw fail("bad_arguments", "Unknown button: " + args.button);
      for (let i = 0; i < (args.double ? 2 : 1); i++) {
        await page.control("mouse", 0, 0, mask);
        await pause(80);
        await page.control("mouse", 0, 0, 0);
        await pause(80);
      }
      return {};
    },
    async releaseAll() {
      await page.control("releaseKeys");
      if (await running()) await page.control("mouse", 0, 0, 0);
      return {};
    },
  };

  const debug = {
    async screenText() { return { rows: await page.control("screenText") }; },
    async getRegisters() { return page.control("registers"); },
    async getStateHash() {
      headlessOnly();
      return { hash: await page.control("stateHash") };
    },
    async readMemory(args) {
      const bytes = await page.control("readMemory", number(args.address, "address", 0, 0xffffffff),
        number(args.length, "length", 1, MAX_READ));
      return { address: args.address, hex: Buffer.from(bytes).toString("hex") };
    },
  };

  const artifacts = {
    async captureScreenshot(args) {
      const shot = await page.control("screenshot");
      const png = Buffer.from(shot.png, "base64");
      if (args.out !== undefined) fs.writeFileSync(resolve(args.out), png);
      return { width: shot.width, height: shot.height, png: shot.png };
    },
  };

  return { system, media, input, debug, artifacts };
}

module.exports = { createActions };
