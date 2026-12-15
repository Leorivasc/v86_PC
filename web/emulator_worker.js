// Runs the machine off the page's thread. The page sends {id, command, args}; the
// worker answers {id, result} or {id, error}, and sends these events: "frame" (a
// picture), "sound" (stereo samples), "floppyChanged" (the guest wrote a floppy), "activity" (disk LEDs).
// The floppies and the CD come from the page. The worker reads the hard disks from their
// library and saves what the PC writes on them.
/* global importScripts, V86_PCCoreFactory, V86_PCMachine, V86_PCHardDiskLibrary, V86_PCRunLoop */
"use strict";

importScripts("../build/out/v86_pc_core.js", "js/core/text_screen.js", "js/core/audio_mix.js", "js/core/adlib.js",
  "js/core/pc_machine.js",
  "js/core/hd_library.js", "js/core/run_loop.js");

// How often the writes of the PC go to the libraries.
const SAVE_EVERY_MS = 2000;
const HARD_DISKS = ["hardDisk", "hardDisk2"];
const FLOPPIES = ["floppyA", "floppyB"];

let machine = null;
let library = null;
let paused = false;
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

const openLibrary = (database) =>
  V86_PCHardDiskLibrary.create({ store: V86_PCHardDiskLibrary.indexedStore(database) });
// The bytes through a CompressionStream or a DecompressionStream.
const gzip = async (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();
let settings = null; // of the running PC: { mips, memoryMB }

// Makes the machine. prepare() runs when this tab holds the hard disks, before they
// are read.
async function boot({ mips, memoryMB, database, floppies, cd, disks }, prepare) {
  library = openLibrary(database);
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
    }
    if (prepare) await prepare();
    for (const unit of [0, 1]) {
      if (disks[unit]) options[HARD_DISKS[unit]] = await library.read(disks[unit].id);
    }
    machine = await V86_PCMachine.create(options);
    settings = { mips, memoryMB };
  } catch (error) {
    await stop();
    throw error;
  }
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

function sendSoundAndActivity() {
  const sound = machine.takeAudio();
  if (sound) self.postMessage({ event: "sound", ...sound }, [sound.left.buffer, sound.right.buffer]);
  postPicture(machine);
  const activity = machine.takeActivity();
  if (activity.length) self.postMessage({ event: "activity", activity });
}

// setTimeout(fn, 0) waits 4 ms or more in a browser. A message to ourselves does not.
const yields = new MessageChannel();
let yielded = null;
yields.port1.onmessage = () => yielded();

const runLoop = V86_PCRunLoop.create({
  framesPerSecond: V86_PCMachine.FRAMES_PER_SECOND,
  now: () => performance.now(),
  later: (fn, ms) => setTimeout(fn, ms),
  soon: (fn) => { yielded = fn; yields.port2.postMessage(null); },
  step: (draw) => machine.stepFrame({ draw }),
  show: sendSoundAndActivity,
  failed: (error) => self.postMessage({ event: "stopped", error: String(error.message || error) }),
});

async function stop() {
  runLoop.stop();
  const old = machine;
  machine = null;
  release(0);
  release(1);
  if (old) await old.destroy();
}

const commands = {
  // floppies: [A:, B:] as bytes or null; cd: bytes or null; disks: [C:, D:] as
  // { id, name } of the hard-disk library, or null.
  async start(args) {
    await save();
    await stop();
    await boot(args);
    paused = false;
    runLoop.start();
  },
  // Keeps the PC as it is now: its state, and a copy of its hard disks. floppies: what the
  // page knows about the drives; cd: { name, size } or null.
  async saveSnapshot({ database, floppies, cd }) {
    runLoop.stop(); // the PC must not change while it is copied
    try {
      await save();
      const snapshot = await machine.saveState({ disks: false });
      snapshot.state = await gzip(snapshot.state, new CompressionStream("gzip"));
      // The machine's part has its own object: it and the library both use "disks".
      const record = {
        machine: snapshot, floppies, cd, created: Date.now(), mips: settings.mips, memoryMB: settings.memoryMB,
      };
      await library.saveSnapshot(record, [0, 1].map((unit) => (held[unit] ? held[unit].id : null)));
    } finally {
      if (!paused) runLoop.start();
    }
  },
  // Starts the PC of the snapshot: args as for start. The hard disks go back first.
  async loadSnapshot(args) {
    await save();
    await stop();
    const disks = openLibrary(args.database);
    const record = await disks.getSnapshot();
    if (!record) throw new Error("There is no snapshot.");
    const names = record.disks.map((disk) => disk && { id: disk.id, name: disk.name });
    const state = await gzip(record.machine.state, new DecompressionStream("gzip"));
    // The disks of the library change only when this tab holds them.
    await boot(Object.assign({}, args, { disks: names, mips: record.mips, memoryMB: record.memoryMB }),
      () => disks.restoreSnapshot());
    try {
      await machine.loadState(Object.assign({}, record.machine, { state }));
    } catch (error) {
      await stop();
      throw error;
    }
    paused = false;
    runLoop.start();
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
    if (!paused && machine) runLoop.start(); else runLoop.stop();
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
  inspect() { return machine.inspect(); },
  registers() { return machine.registers(); },
  readMemory([address, length]) { return machine.readMemory(address, length); },
};

// One command at a time: a start must end before the next command.
let queue = Promise.resolve();
self.onmessage = (event) => {
  const { id, command, args } = event.data;
  queue = queue.then(async () => {
    try {
      if (!machine && !["start", "save", "loadSnapshot"].includes(command)) throw new Error("The machine is off.");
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
