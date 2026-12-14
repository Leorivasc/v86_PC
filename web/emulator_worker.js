// Runs the machine off the page's thread. The page sends {id, command, args}; the
// worker answers {id, result} or {id, error}, and sends these events: "frame" (a
// picture), "sound" (stereo samples), "floppyChanged" (the guest wrote a floppy), "activity" (disk LEDs).
// The floppies and the CD come from the page. The worker reads the hard disks from their
// library and saves what the PC writes on them.
/* global importScripts, V86_PCCoreFactory, V86_PCMachine, V86_PCHardDiskLibrary */
"use strict";

importScripts("../build/out/v86_pc_core.js", "js/core/text_screen.js", "js/core/audio_mix.js", "js/core/adlib.js",
  "js/core/pc_machine.js",
  "js/core/hd_library.js");

// How often the writes of the PC go to the libraries.
const SAVE_EVERY_MS = 2000;
const HARD_DISKS = ["hardDisk", "hardDisk2"];
const FLOPPIES = ["floppyA", "floppyB"];

let machine = null;
let library = null;
let owed = 0;
let last = 0;
let paused = false;
let timer = 0;
// Per unit (0: C:, 1: D:): the disk that the PC holds, the chunks of it that are not yet
// saved, and the lock that stops another tab from using the same disk.
const held = [null, null];
const unsaved = [null, null];
const locks = [null, null];

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Cannot load " + url + ". Build the core first.");
  return new Uint8Array(await response.arrayBuffer());
}

// Takes the disk for this tab until release().
function take(unit, disk) {
  if (!self.navigator.locks) return Promise.resolve();
  return new Promise((resolve, reject) => {
    self.navigator.locks.request("v86_pc_disk_" + disk.id, { ifAvailable: true }, (lock) => {
      if (!lock) { reject(new Error(disk.name + " is in use in another tab.")); return undefined; }
      return new Promise((release) => { locks[unit] = release; resolve(); });
    }).catch(reject);
  });
}

function release(unit) {
  if (locks[unit]) locks[unit]();
  locks[unit] = held[unit] = unsaved[unit] = null;
}

// Saves what the PC wrote on the hard disks.
async function save() {
  if (!machine) return;
  for (const unit of [0, 1]) {
    if (!held[unit]) continue;
    const changes = machine.takeChanges(HARD_DISKS[unit]);
    const waiting = unsaved[unit] || (unsaved[unit] = { bytes: null, chunks: new Set() });
    if (changes) {
      waiting.bytes = changes.bytes;
      for (const chunk of changes.chunks) waiting.chunks.add(chunk);
    }
    if (!waiting.chunks.size) continue;
    // What fails stays in "unsaved" for the next time.
    await library.writeChunks(held[unit].id, waiting.bytes, Array.from(waiting.chunks));
    waiting.chunks.clear();
  }
}

// Tells the page which floppies the guest wrote: the page keeps them in its library.
function reportFloppies() {
  if (!machine) return;
  FLOPPIES.forEach((name, slot) => {
    if (machine.takeChanges(name)) self.postMessage({ event: "floppyChanged", slot });
  });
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
    const sound = current === machine && current.takeAudio();
    if (sound) self.postMessage({ event: "sound", ...sound }, [sound.left.buffer, sound.right.buffer]);
    if (stepped && current === machine) {
      postPicture(current);
      const activity = current.takeActivity();
      if (activity.length) self.postMessage({ event: "activity", activity });
    }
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
  release(0);
  release(1);
  if (old) await old.destroy();
}

const commands = {
  // floppies: [A:, B:] as bytes or null; cd: bytes or null; disks: [C:, D:] as
  // { id, name } of the hard-disk library, or null.
  async start({ mips, memoryMB, database, floppies, cd, disks }) {
    await save();
    await stop();
    library = V86_PCHardDiskLibrary.create({ store: V86_PCHardDiskLibrary.indexedStore(database) });
    const [wasm, bios, vgaBios, opl] = await Promise.all([
      fetchBytes("../build/out/v86_pc_core.wasm"),
      fetchBytes("../build/out/seabios.bin"),
      fetchBytes("../build/out/vgabios.bin"),
      fetchBytes("../build/out/opl3.wasm"),
    ]);
    // The PC clock shows local time, as DOS expects.
    const time = Date.now() - new Date().getTimezoneOffset() * 60000;
    const options = { coreFactory: V86_PCCoreFactory, wasm, bios, vgaBios, opl, time, mips, memoryMB, adoptBuffers: true,
      hostNow: () => performance.now() };
    if (floppies[0]) options.floppyA = floppies[0];
    if (floppies[1]) options.floppyB = floppies[1];
    if (cd) options.cdrom = cd;
    try {
      for (const unit of [0, 1]) {
        if (!disks[unit]) continue;
        await take(unit, disks[unit]);
        held[unit] = disks[unit];
        options[HARD_DISKS[unit]] = await library.read(disks[unit].id);
      }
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
  insertFloppy([slot, bytes]) {
    machine.ejectFloppy(slot);
    machine.insertFloppy(slot, bytes);
  },
  ejectFloppy(slot) { machine.ejectFloppy(slot); },
  insertCdrom(bytes) {
    machine.ejectCdrom();
    machine.insertCdrom(bytes);
  },
  readFloppy(slot) { return machine.readFloppy(slot); },
  readHardDisk(unit) { return machine.readHardDisk(unit); },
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
  queue = queue.then(reportFloppies).then(save).catch((error) => {
    self.postMessage({ event: "saveFailed", error: String(error.message || error) });
  });
}, SAVE_EVERY_MS);
