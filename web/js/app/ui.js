// The page: files and buttons, keyboard and mouse to the worker, pictures from it.
/* global V86_PCKeymap */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const canvas = $("screen");
  const context = canvas.getContext("2d");
  const worker = new Worker("emulator_worker.js");
  const waiting = new Map();
  let nextId = 1;
  let running = false;
  let paused = false;
  let buttons = 0;
  const held = new Set();

  function call(command, args, transfer) {
    const id = nextId++;
    worker.postMessage({ id, command, args }, transfer || []);
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
  }

  const status = (text) => { $("status").textContent = text; };
  const report = (error) => status(error.message);

  worker.onmessage = (event) => {
    const message = event.data;
    if (message.event === "frame") {
      const { width, height, rgba } = message;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      context.putImageData(new ImageData(rgba, width, height), 0, 0);
      window.V86_PCPage.frames++;
      return;
    }
    if (message.event === "stopped") { status("The machine stopped: " + message.error); return; }
    const request = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) request.reject(new Error(message.error)); else request.resolve(message.result);
  };

  async function fileBytes(input) {
    const file = input.files[0];
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  }

  function enable() {
    for (const id of ["pause", "eject", "savefloppy", "savedisk"]) $(id).disabled = !running;
    $("pause").textContent = paused ? "Resume" : "Pause";
  }

  async function start() {
    const options = { mips: Number($("mips").value), memoryMB: Number($("memory").value) };
    const floppyA = await fileBytes($("floppy"));
    const cdrom = await fileBytes($("cdrom"));
    let hardDisk = await fileBytes($("harddisk"));
    const blank = Number($("blank").value);
    if (!hardDisk && blank) hardDisk = new Uint8Array(blank * 1024 * 1024);
    if (floppyA) options.floppyA = floppyA;
    if (cdrom) options.cdrom = cdrom;
    if (hardDisk) options.hardDisk = hardDisk;
    status("Starting...");
    await call("start", options);
    running = true;
    paused = false;
    enable();
    status("Running.");
    canvas.focus();
  }

  function download(bytes, name) {
    if (!bytes) { status("There is no disk to download."); return; }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes]));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  $("start").addEventListener("click", () => start().catch(report));
  $("pause").addEventListener("click", () => {
    paused = !paused;
    enable();
    status(paused ? "Paused." : "Running.");
    call("pause", paused).catch(report);
  });
  $("eject").addEventListener("click", () => call("ejectFloppy", 0).then(() => {
    $("floppy").value = "";
    status("Drive A is empty.");
  }).catch(report));
  // While the machine runs, a new file goes into drive A at once.
  $("floppy").addEventListener("change", async () => {
    if (!running) return;
    try {
      const bytes = await fileBytes($("floppy"));
      if (!bytes) return;
      await call("insertFloppy", [0, bytes]);
      status("Floppy inserted.");
    } catch (error) { report(error); }
  });
  $("savefloppy").addEventListener("click", () => call("readFloppy", 0).then((b) => download(b, "floppy.img")).catch(report));
  $("savedisk").addEventListener("click", () => call("readHardDisk").then((b) => download(b, "harddisk.img")).catch(report));

  function key(event, down) {
    const codes = V86_PCKeymap.scancodes(event.code, down);
    if (!running || !codes.length) return;
    event.preventDefault();
    if (down) held.add(event.code); else if (!held.delete(event.code)) return;
    call("key", codes).catch(report);
  }
  canvas.addEventListener("keydown", (event) => key(event, true));
  canvas.addEventListener("keyup", (event) => key(event, false));
  // A key that is down when the screen loses the keyboard would stay down in the PC.
  canvas.addEventListener("blur", () => {
    for (const code of held) call("key", V86_PCKeymap.scancodes(code, false)).catch(report);
    held.clear();
  });

  const captured = () => document.pointerLockElement === canvas;
  const mouse = (dx, dy) => call("mouse", [dx, dy, buttons]).catch(report);
  canvas.addEventListener("mousedown", (event) => {
    canvas.focus();
    if (!running) return;
    if (!captured()) { canvas.requestPointerLock(); return; }
    buttons |= [1, 4, 2][event.button] || 0;
    mouse(0, 0);
  });
  window.addEventListener("mouseup", (event) => {
    const bit = [1, 4, 2][event.button] || 0;
    if (!(buttons & bit)) return;
    buttons &= ~bit;
    mouse(0, 0);
  });
  canvas.addEventListener("mousemove", (event) => {
    if (running && captured()) mouse(event.movementX, event.movementY);
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  window.V86_PCPage = { frames: 0, call };
})();
