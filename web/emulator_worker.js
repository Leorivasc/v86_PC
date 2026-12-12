// Runs the machine off the page's thread. The page sends {id, command, args}; the
// worker answers {id, result} or {id, error}, and sends {event: "frame"} with pictures.
/* global importScripts, V86_PCCoreFactory, V86_PCMachine */
"use strict";

importScripts("../build/out/v86_pc_core.js", "js/core/text_screen.js", "js/core/pc_machine.js");

let machine = null;
let owed = 0;
let last = 0;
let paused = false;
let timer = 0;

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Cannot load " + url + ". Build the core first.");
  return new Uint8Array(await response.arrayBuffer());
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
  if (old) await old.destroy();
}

const commands = {
  async start(options) {
    await stop();
    const [wasm, bios, vgaBios] = await Promise.all([
      fetchBytes("../build/out/v86_pc_core.wasm"),
      fetchBytes("../build/out/seabios.bin"),
      fetchBytes("../build/out/vgabios.bin"),
    ]);
    // The PC clock shows local time, as DOS expects.
    const time = Date.now() - new Date().getTimezoneOffset() * 60000;
    machine = await V86_PCMachine.create(Object.assign({ coreFactory: V86_PCCoreFactory, wasm, bios, vgaBios, time }, options));
    paused = false;
    run();
  },
  pause(value) {
    paused = !!value;
    if (!paused && machine) run(); else clearTimeout(timer);
  },
  key(codes) { machine.sendScancodes(codes); },
  mouse([dx, dy, buttons]) { machine.mouse(dx, dy, buttons); },
  insertFloppy([drive, bytes]) { machine.insertFloppy(drive, bytes); },
  ejectFloppy(drive) { machine.ejectFloppy(drive); },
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
      if (!machine && command !== "start") throw new Error("The machine is off.");
      self.postMessage({ id, result: await commands[command](args) });
    } catch (error) {
      self.postMessage({ id, error: String(error.message || error) });
    }
  });
};
