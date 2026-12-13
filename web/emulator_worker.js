// Runs the machine off the page's thread. The page sends {id, command, args}; the
// worker answers {id, result} or {id, error}, and sends {event: "frame"} with pictures.
// The worker reads the disks from the library and saves what the PC writes on them.
/* global importScripts, V86_PCCoreFactory, V86_PCMachine, V86_PCDiskLibrary */
"use strict";

importScripts("../build/out/v86_pc_core.js", "js/core/text_screen.js", "js/core/pc_machine.js",
  "js/core/disk_library.js");

// How often the writes of the PC go to the library.
const SAVE_EVERY_MS = 2000;
// The drive of the library, and the machine's name for its disk.
const WRITABLE = [["floppy", "floppyA"], ["hdd", "hardDisk"]];

let machine = null;
let library = null;
let owed = 0;
let last = 0;
let paused = false;
let timer = 0;
// The entries that the machine holds, the chunks of them that are not yet saved, and the
// locks that stop another tab from using the same disk.
const held = {};
const unsaved = {};
const locks = {};

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Cannot load " + url + ". Build the core first.");
  return new Uint8Array(await response.arrayBuffer());
}

// Takes the disk for this tab until release().
function take(drive, disk) {
  if (!self.navigator.locks) return Promise.resolve();
  return new Promise((resolve, reject) => {
    self.navigator.locks.request("v86_pc_disk_" + disk.id, { ifAvailable: true }, (lock) => {
      if (!lock) { reject(new Error(disk.name + " is in use in another tab.")); return undefined; }
      return new Promise((release) => { locks[drive] = release; resolve(); });
    }).catch(reject);
  });
}

function release(drive) {
  if (locks[drive]) locks[drive]();
  delete locks[drive];
  delete held[drive];
  delete unsaved[drive];
}

async function load(drive, disk) {
  if (drive !== "cdrom") await take(drive, disk); // a CD is only read
  held[drive] = disk;
  return library.read(disk.id);
}

async function save() {
  if (!machine) return;
  for (const [drive, name] of WRITABLE) {
    const changes = held[drive] && machine.takeChanges(name);
    const waiting = unsaved[drive] || (unsaved[drive] = { bytes: null, chunks: new Set() });
    if (changes) {
      waiting.bytes = changes.bytes;
      for (const chunk of changes.chunks) waiting.chunks.add(chunk);
    }
    if (!held[drive] || !waiting.chunks.size) continue;
    // What fails stays in "unsaved" for the next time.
    await library.writeChunks(held[drive].id, waiting.bytes, Array.from(waiting.chunks));
    waiting.chunks.clear();
  }
}

function postPicture(current) {
  const { width, height, rgba } = current.display();
  const copy = rgba.slice();
  self.postMessage({ event: "frame", width, height, rgba: copy }, [copy.buffer]);
}

// Runs the frames that real time asks for. A host that is too slow drops them.
async function loop(current) {
  if (current !== machine || paused) return;
  const now = performance.now();
  owed = Math.min(4, owed + (now - last) * V86_PCMachine.FRAMES_PER_SECOND / 1000);
  last = now;
  let stepped = false;
  try {
    while (owed >= 1 && performance.now() - now < 30) {
      await current.stepFrame();
      owed--;
      stepped = true;
    }
    if (stepped && current === machine) postPicture(current);
  } catch (error) {
    self.postMessage({ event: "stopped", error: String(error.message || error) });
    return;
  }
  timer = setTimeout(loop, owed >= 1 ? 0 : 8, current);
}

function run() {
  clearTimeout(timer);
  owed = 0;
  last = performance.now();
  loop(machine);
}

async function stop() {
  clearTimeout(timer);
  const old = machine;
  machine = null;
  for (const drive of V86_PCDiskLibrary.KINDS) release(drive);
  if (old) await old.destroy();
}

const commands = {
  // media: { floppy, hdd, cdrom }, each an entry of the library or null.
  async start({ mips, memoryMB, database, media }) {
    await save();
    await stop();
    library = V86_PCDiskLibrary.create({ store: V86_PCDiskLibrary.indexedStore(database) });
    const [wasm, bios, vgaBios] = await Promise.all([
      fetchBytes("../build/out/v86_pc_core.wasm"),
      fetchBytes("../build/out/seabios.bin"),
      fetchBytes("../build/out/vgabios.bin"),
    ]);
    // The PC clock shows local time, as DOS expects.
    const time = Date.now() - new Date().getTimezoneOffset() * 60000;
    const options = { coreFactory: V86_PCCoreFactory, wasm, bios, vgaBios, time, mips, memoryMB, adoptBuffers: true };
    try {
      if (media.floppy) options.floppyA = await load("floppy", media.floppy);
      if (media.hdd) options.hardDisk = await load("hdd", media.hdd);
      if (media.cdrom) options.cdrom = await load("cdrom", media.cdrom);
      machine = await V86_PCMachine.create(options);
    } catch (error) {
      await stop();
      throw error;
    }
    paused = false;
    run();
  },
  reset() {
    machine.reset();
  },
  async powerOff() {
    await save();
    await stop();
  },
  save,
  pause(value) {
    paused = !!value;
    if (!paused && machine) run(); else clearTimeout(timer);
  },
  key(codes) { machine.sendScancodes(codes); },
  mouse([dx, dy, buttons]) { machine.mouse(dx, dy, buttons); },
  async insertFloppy(disk) {
    await commands.ejectFloppy();
    try {
      machine.insertFloppy(0, new Uint8Array(await load("floppy", disk)));
    } catch (error) {
      release("floppy");
      throw error;
    }
  },
  async ejectFloppy() {
    await save();
    machine.ejectFloppy(0);
    release("floppy");
  },
  async insertCdrom(disk) {
    machine.ejectCdrom();
    machine.insertCdrom(new Uint8Array(await load("cdrom", disk)));
  },
  ejectCdrom() {
    machine.ejectCdrom();
    release("cdrom");
  },
  readFloppy(drive) { return machine.readFloppy(drive); },
  readHardDisk() { return machine.readHardDisk(); },
  screenText() { return machine.screenText(); },
};

// One command at a time: a start must end before the next command.
let queue = Promise.resolve();
self.onmessage = (event) => {
  const { id, command, args } = event.data;
  queue = queue.then(async () => {
    try {
      if (!machine && command !== "start" && command !== "save") throw new Error("The machine is off.");
      self.postMessage({ id, result: await commands[command](args) });
    } catch (error) {
      self.postMessage({ id, error: String(error.message || error) });
    }
  });
};

setInterval(() => {
  queue = queue.then(save).catch((error) => {
    self.postMessage({ event: "saveFailed", error: String(error.message || error) });
  });
}, SAVE_EVERY_MS);
