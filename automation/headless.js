"use strict";
// A PC in Node, with no browser and no window. It answers the same calls as the page
// (page.js), so actions.js drives both. The time of the PC moves only in sleep(), and its
// clock starts at a fixed date: the same calls give the same state. Disks come from files
// and stay in memory: a file changes only when saveDisk writes a new one.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const PCMachine = require("../web/js/core/pc_machine.js");
const Keymap = require("../web/js/core/keymap.js");

const OUT = path.join(__dirname, "../build/out");
const DISKS = ["floppyA", "floppyB", "hardDisk", "hardDisk2"];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

let files = null;
function coreFiles() {
  if (files) return files;
  const read = (name) => fs.readFileSync(path.join(OUT, name));
  if (!fs.existsSync(path.join(OUT, "v86_pc_core.wasm"))) {
    throw fail("core_missing", "The core is not built. Run scripts/build-core.sh.");
  }
  files = {
    coreFactory: require(path.join(OUT, "v86_pc_core.js")), wasm: read("v86_pc_core.wasm"),
    opl: read("opl3.wasm"), bios: read("seabios.bin"), vgaBios: read("vgabios.bin"),
  };
  return files;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const length = Buffer.alloc(4), sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, sum]);
}

// The picture as PNG. The alpha of the VGA's pixels is not used: a screen is opaque.
function png({ width, height, rgba }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits
  header[9] = 2; // RGB
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let to = 0;
  for (let y = 0; y < height; y++) {
    to++; // no filter
    for (let x = 0, from = y * width * 4; x < width; x++, from += 4) {
      rows[to++] = rgba[from]; rows[to++] = rgba[from + 1]; rows[to++] = rgba[from + 2];
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function createHeadlessPage() {
  let machine = null;
  let paused = false;
  let pictures = 0;
  const settings = { mips: PCMachine.DEFAULT_MIPS, memoryMB: PCMachine.DEFAULT_MEMORY_MB };
  const held = new Set();
  // What is in the drives: { name, bytes } or null. A running PC has its own copy.
  const disks = { floppyA: null, floppyB: null, hardDisk: null, hardDisk2: null };
  let started = {}; // the hard disks that the running PC started with
  const floppy = (slot) => (slot ? "floppyB" : "floppyA");

  // Keeps what the PC wrote, before the PC or a floppy goes away.
  function keepFloppy(slot) {
    const disk = disks[floppy(slot)];
    if (machine && disk) disk.bytes = machine.readFloppy(slot) || disk.bytes;
  }

  async function powerOff() {
    if (!machine) return;
    keepFloppy(0);
    keepFloppy(1);
    ["hardDisk", "hardDisk2"].forEach((name, unit) => {
      if (started[name]) started[name].bytes = machine.readHardDisk(unit) || started[name].bytes;
    });
    const old = machine;
    machine = null;
    started = {};
    held.clear();
    await old.destroy();
  }

  async function powerOn() {
    const options = Object.assign({}, coreFiles(), settings, {
      // Messages of the core must not mix with the protocol on stdout.
      console: new console.Console(process.stderr),
    });
    for (const name of DISKS) if (disks[name]) options[name] = disks[name].bytes;
    machine = await PCMachine.create(options);
    started = { hardDisk: disks.hardDisk, hardDisk2: disks.hardDisk && disks.hardDisk2 };
    paused = false;
    pictures = 0;
  }

  function running() {
    if (!machine) throw fail("page_error", "The machine is off.");
    return machine;
  }

  const range = (value, name, most) => {
    if (value !== undefined && !(Number.isInteger(value) && value >= 1 && value <= most)) {
      throw fail("bad_arguments", name + " must be a whole number from 1 to " + most + ".");
    }
  };

  function key(code, down) {
    const codes = Keymap.scancodes(code, down);
    if (!codes.length) throw fail("page_error", "Unknown key: " + code);
    running().sendScancodes(codes);
    if (down) held.add(code); else held.delete(code);
  }

  const controls = {
    state() {
      const name = (disk) => (disk ? disk.name : null);
      return {
        running: !!machine, paused: !!machine && paused, status: machine ? "Running (headless)." : "Off.",
        floppies: [name(disks.floppyA), name(disks.floppyB)], cd: null,
        hardDisks: [name(disks.hardDisk), name(disks.hardDisk2)], mips: settings.mips, memoryMB: settings.memoryMB,
        pictures, machine: machine ? machine.inspect() : null,
      };
    },
    async power({ on, mips, memoryMB }) {
      range(mips, "mips", 1000);
      range(memoryMB, "memoryMB", 512);
      await powerOff();
      if (mips !== undefined) settings.mips = mips;
      if (memoryMB !== undefined) settings.memoryMB = memoryMB;
      if (on) await powerOn();
    },
    pause(value) { running(); paused = !!value; },
    reset() { running().reset(); held.clear(); paused = false; },
    key,
    releaseKeys() { for (const code of Array.from(held)) key(code, false); },
    mouse(dx, dy, buttons) { running().mouse(dx, dy, buttons); },
    screenshot() {
      const picture = running().display();
      if (!picture.width) throw fail("page_error", "The PC has shown no picture yet.");
      return { width: picture.width, height: picture.height, png: png(picture).toString("base64") };
    },
    screenText() { return running().screenText(); },
    registers() { return running().registers(); },
    readMemory(address, length) { return Array.from(running().readMemory(address, length)); },
    stateHash() { return running().stateHash(); },
    listDisks() { return { floppies: [], hardDisks: [] }; },
    mountFloppy() { throw fail("bad_arguments", "A headless PC has no library: give a path."); },
    insertFloppy(slot, name, base64) {
      const bytes = new Uint8Array(Buffer.from(base64, "base64"));
      if (!PCMachine.FLOPPY_SIZES.includes(bytes.length)) {
        throw fail("bad_arguments", "Not a floppy image: " + bytes.length + " bytes.");
      }
      if (machine) {
        machine.ejectFloppy(slot);
        machine.insertFloppy(slot, bytes);
      }
      disks[floppy(slot)] = { name, bytes };
      return name;
    },
    ejectFloppy(slot) {
      if (machine) machine.ejectFloppy(slot);
      disks[floppy(slot)] = null;
    },
    mountHardDisk(unit, id) {
      if (id !== null) throw fail("bad_arguments", "A headless PC has no library: give a path.");
      disks[unit ? "hardDisk2" : "hardDisk"] = null;
    },
    insertHardDisk(unit, file) {
      // A buffer of its own: a Buffer of Node can be a view of a shared one.
      disks[unit ? "hardDisk2" : "hardDisk"] = { name: path.basename(file), bytes: new Uint8Array(fs.readFileSync(file)) };
    },
    // Writes a disk as it is now to a file that does not exist yet.
    saveDisk(name, file) {
      if (!DISKS.includes(name)) throw fail("bad_arguments", "disk: one of " + DISKS.join(", ") + ".");
      const unit = name.startsWith("hardDisk") ? (name === "hardDisk" ? 0 : 1) : null;
      let bytes;
      if (!machine) bytes = disks[name] && disks[name].bytes;
      else if (unit === null) bytes = machine.readFloppy(name === "floppyA" ? 0 : 1);
      else bytes = machine.readHardDisk(unit);
      if (!bytes) throw fail("not_found", "No disk: " + name);
      if (fs.existsSync(file)) throw fail("path_denied", "The file exists: " + file);
      fs.writeFileSync(file, bytes, { flag: "wx" });
      return { bytes: bytes.length };
    },
  };

  return {
    headless: true,
    async control(name, ...args) { return controls[name](...args); },
    // Runs `ms` of the PC's time, in frames of 1/60 s. A PC that is off or paused stays.
    async sleep(ms) {
      for (let frame = Math.ceil(ms * PCMachine.FRAMES_PER_SECOND / 1000); frame > 0 && machine && !paused; frame--) {
        await machine.stepFrame();
        machine.takeAudio(); // nobody listens: do not let the sound pile up
        pictures++;
      }
    },
    close() { powerOff().catch(() => {}); },
  };
}

module.exports = { createHeadlessPage };
