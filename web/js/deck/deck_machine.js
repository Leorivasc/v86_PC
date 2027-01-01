// Emulator bridge of the Neon Deck page (index.html).
//
// This file owns every DOM part of the deck page: the PC screen (a 2D canvas and the CRT
// canvas over it, laid over the p5 canvas), the physical keyboard, the mouse (Pointer
// Lock), file pickers, downloads, and the emulator worker (emulator_worker.js). The Neon
// Deck panels (deck_panels.js) call the actions of window.V86_PCDeckMachine and read its
// state on every frame; they never talk to the worker for an action.
//
// The deck is a second page: it uses the same worker, floppy library, hard-disk library,
// snapshot slot and preference keys as classic.html, so a setting made on one page applies
// on the other. classic.html keeps its logic in js/app/ui.js and its DOM panels; the parts
// of that logic the deck needs are repeated here without DOM, and those modules are not
// changed. The same rules as ui.js:
//   - the PC does not start by itself: START turns it on with the mounted disks;
//   - a floppy goes through the library; the PC's writes become a revision of the
//     library entry FLOPPY_SAVE_MS after the last write;
//   - a CD is not kept: it stays in the drive until the PC is turned off;
//   - the hard disks are read and written by the worker in the hard-disk library;
//   - one snapshot slot, in the hard-disk library.
(function () {
  "use strict";

  const Logic = window.V86_PCDeckLogic;
  // The size of the canvas before the first picture (a text mode is 720 x 400).
  const NATIVE_W = 720;
  const NATIVE_H = 400;
  const DRIVE_COUNT = 2;
  // The same sizes as pc_machine.js and ui.js.
  const FLOPPY_SIZES = [163840, 184320, 327680, 368640, 737280, 1228800, 1474560, 2949120];
  const FLOPPY_SAVE_MS = 1000;
  const FLOPPY_ACCEPT = ".img,.ima,.flp,.vfd,application/octet-stream";
  const CD_ACCEPT = ".iso";
  const PACKAGE_EXTENSION = ".v86pc";
  const DISK_LED_MS = 120;
  // The same preference keys as js/app/ui.js.
  const KEYS = Object.freeze({ crt: "v86_pc_crt_enabled", audio: "v86_pc_audio_enabled" });
  // The same choices as the Memory and Speed selects of classic.html. classic.html does not
  // keep them; the deck does not either: each page starts with the defaults.
  const MEMORY_OPTIONS = [
    { label: "4 MB", value: 4 },
    { label: "16 MB", value: 16 },
    { label: "32 MB", value: 32 },
    { label: "64 MB", value: 64 },
  ];
  const MIPS_OPTIONS = [
    { label: "286 (4 MIPS)", value: 4 },
    { label: "386 (10 MIPS)", value: 10 },
    { label: "486 (25 MIPS)", value: 25 },
    { label: "FAST (50 MIPS)", value: 50 },
    { label: "FASTEST (150)", value: 150 },
  ];
  const DEFAULT_MEMORY_MB = 32;
  const DEFAULT_MIPS = 50;

  const state = {
    booted: false,
    bootError: "",
    canvas: null,
    crtCanvas: null,
    frame: null,
    host: null,
    crtEnabled: true,
    crtReady: false,
    audioEnabled: true,
    memoryMB: DEFAULT_MEMORY_MB,
    mips: DEFAULT_MIPS,
    running: false,
    paused: false,
    busy: "",                 // "start", "off", "reset": an action of the MACHINE panel runs
    status: "Choose a floppy, a hard disk or a CD-ROM, then press START.",
    statusError: false,
    frames: 0,
    width: 0,
    height: 0,
    diskActivity: [{ at: 0, write: false }, { at: 0, write: false }],
    physicalKeys: new Set(),
    virtualKeys: new Set(),
    mouseButtons: 0,
    snapshot: null,           // the record of the snapshot slot, or null
    snapshotBusy: "",
    screenRect: null,
  };

  // Tests give each page its own libraries ("?library=name"), as on classic.html.
  const suffix = readUrlParam("library");
  const named = function (name) { return name + (suffix ? "_" + suffix : ""); };
  const HD_DATABASE = named("v86_pc_hd_library");

  let worker = null;
  const waiting = new Map();
  let nextId = 1;
  let library = null;
  let hardDisks = null;
  let sound = null;
  let crt = null;
  let picture = null;               // the last picture of the PC (ImageData)
  let libraryReady = Promise.resolve();
  const drives = [null, null];      // { bytes, name } in A: and B:
  const mountedIds = [null, null];  // the library entry in each drive
  let cd = null;                    // { bytes, name }
  let loadedDisks = [null, null];   // the hard disks (library ids) that the running PC holds
  const floppyTimers = [0, 0];
  const hardDiskActivityListeners = [];
  let logSink = null;
  let confirmFn = function () { return Promise.resolve(false); };
  const logQueue = [];

  // ---------------------------------------------------------------------
  // Log: entries wait in a queue until the deck installs its DATA FEED.

  function log(source, message, level) {
    const entry = { source: source, message: String(message), level: level || "info" };
    if (logSink) logSink(entry);
    else logQueue.push(entry);
  }

  function setLogSink(fn) {
    logSink = typeof fn === "function" ? fn : null;
    while (logSink && logQueue.length) logSink(logQueue.shift());
  }

  // The panels give the Neon Deck confirmation popup: fn(title, message) -> Promise<boolean>.
  function setConfirm(fn) {
    if (typeof fn === "function") confirmFn = fn;
  }

  function confirmAction(title, message) {
    return Promise.resolve(confirmFn(title, message)).then(function (ok) { return !!ok; });
  }

  function errorText(err, fallback) {
    return err && err.message ? err.message : String(err || fallback);
  }

  // The status line of the screen footer and a DATA FEED entry.
  function report(source, message, level) {
    state.status = String(message);
    state.statusError = level === "error";
    log(source, message, level);
  }

  // ---------------------------------------------------------------------
  // Preferences shared with classic.html.

  function readPref(key) {
    try { return window.localStorage ? window.localStorage.getItem(key) : null; } catch (e) { return null; }
  }

  function writePref(key, value) {
    try { if (window.localStorage) window.localStorage.setItem(key, String(value)); } catch (e) { /* keep working without storage */ }
  }

  function readUrlParam(name) {
    try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
  }

  // ---------------------------------------------------------------------
  // Files: pickers and downloads.

  function pickFiles(accept, multiple) {
    return new Promise(function (resolve) {
      const input = document.createElement("input");
      input.type = "file";
      if (accept) input.accept = accept;
      input.multiple = !!multiple;
      input.style.display = "none";
      document.body.appendChild(input);
      input.addEventListener("change", function () {
        const files = Array.from(input.files || []);
        input.remove();
        resolve(files);
      });
      input.addEventListener("cancel", function () {
        input.remove();
        resolve([]);
      });
      input.click();
    });
  }

  function readFileBytes(file) {
    return file.arrayBuffer().then(function (buffer) { return new Uint8Array(buffer); });
  }

  function downloadBytes(bytes, name) {
    const url = URL.createObjectURL(bytes instanceof Blob ? bytes : new Blob([bytes], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  // ---------------------------------------------------------------------
  // The worker.

  function call(command, args, transfer) {
    const id = nextId++;
    worker.postMessage({ id: id, command: command, args: args }, transfer || []);
    return new Promise(function (resolve, reject) { waiting.set(id, { resolve: resolve, reject: reject }); });
  }

  function onWorkerMessage(event) {
    const message = event.data;
    if (message.event === "sound") {
      sound.play(message.left, message.right);
      return;
    }
    if (message.event === "frame") {
      showPicture(message.width, message.height, message.rgba);
      return;
    }
    if (message.event === "floppyChanged") {
      const slot = message.slot;
      if (!floppyTimers[slot]) {
        floppyTimers[slot] = setTimeout(function () { floppyTimers[slot] = 0; keepFloppy(slot); }, FLOPPY_SAVE_MS);
      }
      return;
    }
    if (message.event === "activity") {
      for (const item of message.activity) {
        if (item.kind === "floppy") {
          if (item.unit === 0 || item.unit === 1) state.diskActivity[item.unit] = { at: performance.now(), write: item.operation === "write" };
        } else {
          hardDiskActivityListeners.forEach(function (fn) { fn({ unit: item.unit, operation: item.operation }); });
        }
      }
      return;
    }
    if (message.event === "stopped") {
      report("MACHINE", "The machine stopped: " + message.error, "error");
      return;
    }
    if (message.event === "saveFailed") {
      report("HARD DISK", "The disks could not be saved: " + message.error, "error");
      return;
    }
    const request = waiting.get(message.id);
    if (!request) return;
    waiting.delete(message.id);
    if (message.error) request.reject(new Error(message.error));
    else request.resolve(message.result);
  }

  // One action at a time, in the order of the clicks (as act() in ui.js). The errors go
  // to the DATA FEED and the status line.
  let actions = Promise.resolve();
  function act(source, action) {
    const next = actions.then(action).catch(function (err) { report(source, errorText(err, "failed"), "error"); });
    actions = next;
    return next;
  }

  // For the tests and automation: the action in turn, with its error for the caller.
  function inTurn(action) {
    return new Promise(function (resolve, reject) {
      actions = actions.then(action).then(resolve, reject);
    });
  }

  // ---------------------------------------------------------------------
  // Screen: a DOM frame laid over the Neon Deck p5 canvas. It holds the picture of the PC
  // (canvas#screen, 2D) and the CRT filter over it (canvas#crt, WebGL2), as classic.html.

  function createScreen() {
    const container = document.getElementById("cnv");
    const host = document.createElement("div");
    host.id = "deckScreenHost";
    const frame = document.createElement("div");
    frame.id = "deckScreenFrame";
    const canvas = document.createElement("canvas");
    canvas.id = "screen";
    canvas.width = NATIVE_W;
    canvas.height = NATIVE_H;
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "PC display");
    const crtCanvas = document.createElement("canvas");
    crtCanvas.id = "crt";
    crtCanvas.setAttribute("aria-hidden", "true");
    crtCanvas.hidden = true;
    frame.appendChild(canvas);
    frame.appendChild(crtCanvas);
    host.appendChild(frame);
    container.appendChild(host);
    state.host = host;
    state.frame = frame;
    state.canvas = canvas;
    state.crtCanvas = crtCanvas;
  }

  function showPicture(width, height, rgba) {
    const canvas = state.canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    state.width = width;
    state.height = height;
    picture = new ImageData(rgba, width, height);
    canvas.getContext("2d").putImageData(picture, 0, 0);
    paintCrt();
    state.frames++;
  }

  function clearPicture() {
    const canvas = state.canvas;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    picture = context.getImageData(0, 0, canvas.width, canvas.height);
    paintCrt();
  }

  function paintCrt() {
    if (crt && state.crtEnabled && picture) crt.paint(picture);
  }

  // The CRT canvas has the pixels of the display.
  function fitCrt() {
    const crtCanvas = state.crtCanvas;
    if (!crtCanvas || crtCanvas.hidden) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(state.frame.offsetWidth * dpr));
    const height = Math.max(1, Math.round(state.frame.offsetHeight * dpr));
    if (crtCanvas.width !== width || crtCanvas.height !== height) {
      crtCanvas.width = width;
      crtCanvas.height = height;
    }
    paintCrt();      // a new size clears the canvas
  }

  function showCrt() {
    const on = !!crt && state.crtEnabled;
    state.crtCanvas.hidden = !on;
    state.canvas.classList.toggle("underCrt", on);
    fitCrt();
  }

  function isScreenFullscreen() {
    return !!state.host && document.fullscreenElement === state.host;
  }

  // Called by the deck on every frame with the display area in p5 canvas coordinates and
  // the deck rectangles drawn above it. null hides the screen. Styles change only when
  // the rectangle or the clip changes.
  function layoutScreen(rect, holes) {
    const host = state.host;
    if (!host) return;
    if (!rect && !isScreenFullscreen()) {
      if (host.style.display !== "none") host.style.display = "none";
      state.screenRect = null;
      return;
    }
    if (host.style.display === "none") host.style.display = "";

    let areaW;
    let areaH;
    if (isScreenFullscreen()) {
      if (state.screenRect !== "fullscreen") {
        state.screenRect = "fullscreen";
        host.style.left = "";
        host.style.top = "";
        host.style.width = "";
        host.style.height = "";
        host.style.clipPath = "";
      }
      areaW = window.innerWidth;
      areaH = window.innerHeight;
    } else {
      const clip = Logic.clipPathFor(rect, holes);
      const key = rect.x + ":" + rect.y + ":" + rect.w + ":" + rect.h + ":" + clip;
      if (state.screenRect !== key) {
        state.screenRect = key;
        host.style.left = rect.x + "px";
        host.style.top = rect.y + "px";
        host.style.width = rect.w + "px";
        host.style.height = rect.h + "px";
        host.style.clipPath = clip;
      }
      areaW = rect.w;
      areaH = rect.h;
    }

    // A PC screen has the shape 4:3 in every mode (as SHAPE in ui.js).
    const size = Logic.fitAspect(areaW, areaH, Logic.SCREEN_ASPECT);
    const nextW = size.w + "px";
    const nextH = size.h + "px";
    if (state.frame.style.width === nextW && state.frame.style.height === nextH) return;
    state.frame.style.width = nextW;
    state.frame.style.height = nextH;
    fitCrt();
  }

  function focusScreen() {
    // Deferred so that a p5 mousedown default action cannot take the focus back.
    setTimeout(function () {
      if (state.canvas) state.canvas.focus({ preventScroll: true });
    }, 0);
  }

  function toggleScreenFullscreen() {
    if (!state.host) return;
    if (isScreenFullscreen()) {
      document.exitFullscreen().catch(function () { /* already out */ });
      return;
    }
    state.host.requestFullscreen().then(focusScreen).catch(function (err) {
      log("SCREEN", "Fullscreen refused: " + errorText(err, "unknown"), "warning");
    });
  }

  // ---------------------------------------------------------------------
  // Keyboard: KeyboardEvent.code values become PS/2 scan codes (js/core/keymap.js), as
  // in ui.js. F11 and the other keys of the browser go to the PC while the screen has the
  // keyboard; FULLSCREEN is in the MACHINE panel.

  function sendKey(code, down) {
    const codes = window.V86_PCKeymap.scancodes(code, down);
    if (!state.running || !codes.length) return false;
    call("key", codes).catch(function (err) { log("KEYBOARD", errorText(err, "failed"), "error"); });
    return true;
  }

  function onScreenKeyDown(e) {
    // Keep the p5 and Neon Deck text-field listeners away from the PC's keys.
    e.stopPropagation();
    if (!window.V86_PCKeymap.scancodes(e.code, true).length || !state.running) return;
    e.preventDefault();
    // A held key repeats, as on a PC keyboard (typematic).
    state.physicalKeys.add(e.code);
    sendKey(e.code, true);
  }

  function onScreenKeyUp(e) {
    e.stopPropagation();
    if (!state.physicalKeys.has(e.code)) return;
    e.preventDefault();
    state.physicalKeys.delete(e.code);
    sendKey(e.code, false);
  }

  // A key that is down when the screen loses the keyboard would stay down in the PC. Keys
  // of the deck keyboard, pressed with the mouse, take the focus away from the screen and
  // must stay down: they are not in physicalKeys.
  function releasePhysicalInput() {
    state.physicalKeys.forEach(function (code) { sendKey(code, false); });
    state.physicalKeys.clear();
    if (state.mouseButtons) {
      state.mouseButtons = 0;
      if (state.running) call("mouse", [0, 0, 0]).catch(function () { /* the PC is off */ });
    }
  }

  // The deck keyboard and the function keys of the screen panel: code is a
  // KeyboardEvent.code value.
  function virtualKey(isDown, code) {
    if (!code) return;
    if (isDown) state.virtualKeys.add(code);
    else if (!state.virtualKeys.delete(code)) return;
    sendKey(code, isDown);
  }

  // ---------------------------------------------------------------------
  // Mouse: Pointer Lock (relative movement); buttons left 1, right 2, middle 4.

  const BUTTON_BITS = [1, 4, 2];

  function pointerLocked() {
    return !!state.canvas && document.pointerLockElement === state.canvas;
  }

  function requestMouseCapture() {
    if (!state.running || pointerLocked()) return;
    const p = state.canvas.requestPointerLock();
    if (p && p.catch) p.catch(function () { /* the browser refused: a click tries again */ });
  }

  function toggleMouseCapture() {
    if (pointerLocked()) {
      document.exitPointerLock();
      return;
    }
    if (state.canvas) state.canvas.focus({ preventScroll: true });
    requestMouseCapture();
  }

  function mouse(dx, dy) {
    call("mouse", [dx, dy, state.mouseButtons]).catch(function (err) { log("MOUSE", errorText(err, "failed"), "error"); });
  }

  function installMouseEvents(canvas) {
    // The screen handles its own mouse input: p5 listens on window and must not see these
    // events as clicks on the deck.
    ["mousedown", "mouseup", "click", "dblclick", "wheel", "contextmenu", "touchstart", "touchmove", "touchend"].forEach(function (name) {
      canvas.addEventListener(name, function (e) { e.stopPropagation(); }, { passive: name.indexOf("touch") < 0 && name !== "contextmenu" && name !== "wheel" });
    });
    canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    canvas.addEventListener("mousedown", function (e) {
      canvas.focus({ preventScroll: true });
      if (!state.running) return;
      if (!pointerLocked()) {
        requestMouseCapture();
        return;
      }
      const bit = BUTTON_BITS[e.button] || 0;
      if (!bit) return;
      e.preventDefault();
      state.mouseButtons |= bit;
      mouse(0, 0);
    });
    // A button can be let go outside the screen. The capture phase of the window sees the
    // event first: the screen stops the event before it can bubble up to p5.
    window.addEventListener("mouseup", function (e) {
      const bit = BUTTON_BITS[e.button] || 0;
      if (!(state.mouseButtons & bit)) return;
      state.mouseButtons &= ~bit;
      if (state.running) mouse(0, 0);
    }, true);
    canvas.addEventListener("mousemove", function (e) {
      if (!state.running || !pointerLocked()) return;
      e.stopPropagation();
      mouse(e.movementX, e.movementY);
    });
    document.addEventListener("pointerlockchange", function () {
      if (pointerLocked() || !state.mouseButtons) return;
      state.mouseButtons = 0;
      if (state.running) mouse(0, 0);
    });
  }

  // ---------------------------------------------------------------------
  // Run control and toggles.

  // What the worker needs to make the PC.
  function startArgs(disks) {
    return {
      mips: state.mips,
      memoryMB: state.memoryMB,
      database: HD_DATABASE,
      floppies: drives.map(function (d) { return d ? d.bytes : null; }),
      cd: cd && cd.bytes,
      disks: disks,
    };
  }

  function nowRunning(disks, text) {
    loadedDisks = disks.map(function (d) { return d && d.id; });
    state.running = true;
    state.paused = false;
    report("MACHINE", text);
    focusScreen();
  }

  async function mountedDisks() {
    const mounts = await hardDisks.getMounts();
    const list = await hardDisks.list();
    return mounts.map(function (id) {
      const entry = list.find(function (e) { return e.id === id; });
      return entry ? { id: entry.id, name: entry.name } : null;
    });
  }

  async function startNow() {
    state.status = "Starting...";
    const disks = await mountedDisks();
    await call("start", startArgs(disks));
    const names = disks.filter(Boolean).map(function (d) { return d.name; });
    nowRunning(disks, "Running (" + state.memoryMB + " MB, " + state.mips + " MIPS" + (names.length ? ", " + names.join(", ") : "") + ").");
  }

  async function powerOffNow() {
    for (const slot of [0, 1]) {
      clearTimeout(floppyTimers[slot]);
      floppyTimers[slot] = 0;
      if (drives[slot]) await keepFloppy(slot);
    }
    await call("powerOff");
    state.running = state.paused = false;
    loadedDisks = [null, null];
    cd = null;               // used once
    state.physicalKeys.clear();
    state.virtualKeys.clear();
    state.mouseButtons = 0;
    if (document.pointerLockElement) document.exitPointerLock();
    clearPicture();
    report("MACHINE", "The PC is off.");
  }

  // A restart for new hard disks or a snapshot does not lose the CD: the PC still uses it.
  async function powerOffKeepingCd() {
    const kept = cd;
    await powerOffNow();
    cd = kept;
  }

  function machineTask(label, work) {
    if (state.busy) return Promise.resolve();
    state.busy = label;
    return act("MACHINE", work).finally(function () { state.busy = ""; });
  }

  function start() {
    if (state.running) return Promise.resolve();
    if (sound) sound.resume();
    return machineTask("start", startNow);
  }

  function powerOff() {
    if (!state.running) return Promise.resolve();
    return machineTask("off", powerOffNow);
  }

  // START or POWER OFF.
  function power() {
    return state.running ? powerOff() : start();
  }

  function setPausedNow(value) {
    state.paused = !!value;
    report("MACHINE", state.paused ? "Paused." : "Running.");
    return call("pause", state.paused);
  }

  function togglePause() {
    if (!state.running || state.busy) return Promise.resolve();
    return setPausedNow(!state.paused).catch(function (err) { report("MACHINE", errorText(err, "failed"), "error"); });
  }

  // Restart: the reset button of the PC. The disks stay in.
  function reset() {
    if (!state.running) return Promise.resolve();
    return machineTask("reset", async function () {
      await call("reset");
      await setPausedNow(false);
      report("MACHINE", "Restarted.");
      focusScreen();
    });
  }

  // Memory and speed are for the next start, as on classic.html.
  function setMemoryMB(value) {
    const mb = Number(value);
    if (!MEMORY_OPTIONS.some(function (o) { return o.value === mb; }) || mb === state.memoryMB) return;
    state.memoryMB = mb;
    log("MACHINE", "Memory " + mb + " MB" + (state.running ? " at the next start" : ""));
  }

  function setMips(value) {
    const mips = Number(value);
    if (!MIPS_OPTIONS.some(function (o) { return o.value === mips; }) || mips === state.mips) return;
    state.mips = mips;
    log("MACHINE", "Speed " + mips + " MIPS" + (state.running ? " at the next start" : ""));
  }

  function setAudioEnabled(on) {
    state.audioEnabled = !!on;
    writePref(KEYS.audio, state.audioEnabled);
    if (sound) sound.setEnabled(state.audioEnabled);
  }

  function setCrtEnabled(on) {
    state.crtEnabled = !!on;
    writePref(KEYS.crt, state.crtEnabled);
    showCrt();
  }

  // A short line for the screen footer.
  function statusText() {
    if (state.bootError) return "ERROR: " + state.bootError;
    if (!state.booted) return "STARTING";
    return state.status;
  }

  // ---------------------------------------------------------------------
  // Floppies and the floppy library. The same rules as ui.js: the image index of a floppy
  // in a drive is the drive number (0 = A:, 1 = B:).

  function driveName(slot) {
    return slot === 1 ? "B:" : "A:";
  }

  function keepFloppy(slot) {
    return library.onDiskMediaChanged(slot).catch(function (err) {
      report("LIBRARY", "Could not save the floppy: " + errorText(err, "unknown"), "error");
    });
  }

  function createLibrary() {
    library = window.V86_PCDiskLibrary.createApi().create({
      dbName: named("v86_pc_floppy_library"),
      mountDisk: async function (bytes, name, slot, details) {
        if (FLOPPY_SIZES.indexOf(bytes.byteLength) < 0) throw new Error("Not a floppy image: " + bytes.byteLength + " bytes.");
        if (state.running) await call("insertFloppy", [slot, new Uint8Array(bytes)]);
        drives[slot] = { bytes: new Uint8Array(bytes), name: name };
        mountedIds[slot] = (details && details.diskLibraryId) || null;
        return { imageIndex: slot, deviceSlot: slot };
      },
      unmountDisk: async function (slot) {
        if (state.running) await call("ejectFloppy", slot);
        drives[slot] = null;
        mountedIds[slot] = null;
      },
      getMountedDiskForDeviceSlot: function (slot) {
        return mountedIds[slot] ? { libraryId: mountedIds[slot], imageIndex: slot } : null;
      },
      // The contents as the PC has them now.
      getDiskImageBytes: async function (slot) {
        if (state.running && drives[slot]) drives[slot].bytes = await call("readFloppy", slot) || drives[slot].bytes;
        return drives[slot] ? drives[slot].bytes.slice() : null;
      },
    });
    window.V86_PC_LIBRARY = library;
    // The floppies of the last session go back into their drives.
    libraryReady = library.init().then(function () { return library.restoreMounts(); }).catch(function (err) {
      log("LIBRARY", "The floppy library is unavailable: " + errorText(err, "unknown"), "error");
    });
    window.addEventListener("pagehide", function () {
      [0, 1].forEach(function (slot) { if (drives[slot]) keepFloppy(slot); });   // best effort
    });
    return library;
  }

  // "read", "write" or "" for a drive light: lit for a moment after an access.
  function driveActivity(slot) {
    const a = state.diskActivity[slot];
    return a && performance.now() - a.at < DISK_LED_MS ? (a.write ? "write" : "read") : "";
  }

  // { name, modified } of the floppy in the drive, or null. modified: the PC wrote on it
  // and the library has not got the change yet.
  function floppyInfo(slot) {
    const drive = drives[slot];
    return drive ? { name: drive.name, modified: !!floppyTimers[slot] } : null;
  }

  // Adds the floppy to the library's top folder (a new revision when an entry with the same
  // name is there) and inserts it. slot: a drive, or -1 for the first empty drive (A: when
  // both have a floppy).
  async function insertFloppyBytes(name, bytes, slot) {
    const converted = window.V86_PCFloppyImage.toLibraryFile(name, bytes);
    if (FLOPPY_SIZES.indexOf(converted.bytes.length) < 0) throw new Error("Not a floppy image: " + converted.bytes.length + " bytes.");
    await libraryReady;
    let drive = slot;
    if (drive < 0) drive = !drives[0] ? 0 : !drives[1] ? 1 : 0;
    let info;
    try {
      info = await library.addFile(converted.name, converted.bytes, "root");
    } catch (err) {
      if (!err || err.code !== "disk_library_duplicate") throw err;
      const same = library.listFiles("root").filter(function (f) { return f.name.toUpperCase() === converted.name.toUpperCase(); })[0];
      info = await library.replaceFile(same.id, converted.name, converted.bytes);
    }
    await library.mountFile(info.id, drive);
    report("MEDIA", info.name + " is in drive " + driveName(drive));
    return info.name;
  }

  async function openFloppy(slot) {
    const files = await pickFiles(FLOPPY_ACCEPT, false);
    if (!files.length) return;
    const bytes = await readFileBytes(files[0]);
    await act("MEDIA", function () { return insertFloppyBytes(files[0].name, bytes, slot); });
    focusScreen();
  }

  // Downloads the floppy in the drive with the PC's changes.
  function saveFloppy(slot) {
    return act("MEDIA", async function () {
      const drive = drives[slot];
      if (!drive) {
        log("MEDIA", "Drive " + driveName(slot) + " is empty", "warning");
        return;
      }
      downloadBytes(state.running ? await call("readFloppy", slot) : drive.bytes, drive.name);
      log("MEDIA", "Saved " + drive.name);
    });
  }

  function canSaveFloppy(slot) {
    return !!drives[slot];
  }

  // Takes the floppy out of the drive (it stays in the library).
  function ejectFloppy(slot) {
    return act("MEDIA", async function () {
      if (!mountedIds[slot]) return;
      await library.unmountFile(mountedIds[slot]);
      report("MEDIA", "Drive " + driveName(slot) + " is empty.");
    });
  }

  // ---- the CD-ROM: not kept; it stays in the drive until the PC is turned off ----

  function cdName() {
    return cd ? cd.name : "";
  }

  async function insertCdBytes(name, bytes) {
    cd = { bytes: bytes, name: name };
    if (state.running) await call("insertCdrom", cd.bytes);
    report("MEDIA", state.running ? "CD " + name + " inserted." : name + " is in the CD-ROM drive.");
  }

  async function openCd() {
    const files = await pickFiles(CD_ACCEPT, false);
    if (!files.length) return;
    log("MEDIA", "Reading " + files[0].name + "...");
    const bytes = await readFileBytes(files[0]);
    await act("MEDIA", function () { return insertCdBytes(files[0].name, bytes); });
    focusScreen();
  }

  // ---- library actions for the FLOPPY LIBRARY panel ----

  function getLibrary() {
    return library;
  }

  function libraryCall(method) {
    const args = Array.prototype.slice.call(arguments, 1);
    if (!library || typeof library[method] !== "function" || !library.isReady()) return null;
    return library[method].apply(library, args);
  }

  function libraryAction(promise, success) {
    if (promise === null) {
      log("LIBRARY", "The library is not ready", "error");
      return Promise.resolve();
    }
    return Promise.resolve(promise).then(function () {
      if (success) log("LIBRARY", success);
    }).catch(function (err) {
      log("LIBRARY", errorText(err, "Library operation failed"), "error");
    });
  }

  function listLibraryFiles(folderId) {
    return libraryCall("listFiles", folderId || "root") || [];
  }

  function listLibraryFolders(parentId) {
    return libraryCall("listFolders", parentId || "root") || [];
  }

  function getLibraryFolderPath(id) {
    return libraryCall("getFolderPath", id || "root") || [{ id: "root", name: "Library" }];
  }

  function getLibraryFolder(id) {
    return libraryCall("getFolder", id || "root");
  }

  // Adds a floppy image to a folder (.ima, .flp and .vfd become .img). A file whose name
  // is in the folder already replaces it after a confirmation.
  async function addLibraryBytes(name, bytes, folderId) {
    if (!library) return;
    const converted = window.V86_PCFloppyImage.toLibraryFile(name, bytes);
    if (FLOPPY_SIZES.indexOf(converted.bytes.length) < 0) throw new Error(name + " is not a floppy image (" + converted.bytes.length + " bytes).");
    const folder = folderId || "root";
    const existing = library.listFiles(folder).find(function (f) { return f.name.toUpperCase() === converted.name.toUpperCase(); });
    if (existing) {
      if (!(await confirmAction("REPLACE", "Replace " + existing.name + " in this folder?"))) return;
      await library.replaceFile(existing.id, converted.name, converted.bytes);
      log("LIBRARY", "Replaced " + converted.name);
      return;
    }
    await library.addFile(converted.name, converted.bytes, folder);
    log("LIBRARY", "Added " + converted.name);
  }

  async function addLibraryFiles(folderId) {
    const files = await pickFiles(FLOPPY_ACCEPT, true);
    for (const file of files) {
      try {
        await addLibraryBytes(file.name, await readFileBytes(file), folderId);
      } catch (err) {
        log("LIBRARY", "Could not add " + file.name + ": " + errorText(err, "unknown"), "error");
      }
    }
  }

  function createBlankFloppy(name, folderId) {
    return libraryAction(libraryCall("createBlankFloppy", name || "", folderId || "root"),
      "Created a blank, formatted floppy (1.44 MB)");
  }

  function mountLibraryFile(info, slot) {
    if (!info) return Promise.resolve();
    return libraryAction(libraryCall("mountFile", info.id, slot), "Inserted " + info.name + " in " + driveName(slot));
  }

  function unmountLibraryFile(info) {
    if (!info) return Promise.resolve();
    return libraryAction(libraryCall("unmountFile", info.id), "Took out " + info.name);
  }

  function deleteLibraryFile(info) {
    if (!info) return Promise.resolve();
    return libraryAction(libraryCall("deleteFile", info.id), "Moved " + info.name + " to the trash");
  }

  function readLibraryBytes(info) {
    const pending = info ? libraryCall("downloadFile", info.id) : null;
    if (!pending) return Promise.resolve(new Uint8Array(0));
    return Promise.resolve(pending).then(function (result) {
      return new Uint8Array(result.buffer || result.bytes || 0);
    });
  }

  function downloadLibraryFile(info) {
    if (!info) return Promise.resolve();
    return readLibraryBytes(info).then(function (bytes) {
      downloadBytes(bytes, info.name);
    }).catch(function (err) {
      log("LIBRARY", "Download failed: " + errorText(err, "unknown"), "error");
    });
  }

  function createLibraryFolder(name, parentId) {
    return libraryAction(libraryCall("createFolder", name, parentId || "root"), "Created folder " + name);
  }

  function renameLibraryFolder(folder, name) {
    return libraryAction(libraryCall("renameFolder", folder.id, name), "Renamed folder to " + name);
  }

  // The library can add the extension, so the message uses the name it gives back.
  function renameLibraryFile(info, name) {
    const pending = libraryCall("renameFile", info.id, name);
    if (pending === null) return libraryAction(null);
    return libraryAction(Promise.resolve(pending).then(function (result) {
      log("LIBRARY", "Renamed " + info.name + " to " + (result && result.name ? result.name : String(name).trim()));
    }));
  }

  function deleteLibraryFolder(folder) {
    return libraryAction(libraryCall("deleteFolder", folder.id), "Deleted folder " + folder.name);
  }

  function moveLibraryFile(info, folderId) {
    return libraryAction(libraryCall("moveFile", info.id, folderId || "root"), "Moved " + info.name);
  }

  function listLibraryTrash() {
    return libraryCall("listTrash") || [];
  }

  function restoreLibraryTrash(entry) {
    return libraryAction(libraryCall("restoreTrash", entry.id), "Restored " + entry.name);
  }

  function purgeLibraryTrash(entry) {
    return libraryAction(libraryCall("purgeTrash", entry.id), "Purged " + entry.name);
  }

  // The package of an export: the worker proxy gives it as bytes (Uint8Array), the
  // library on the main thread as an ArrayBuffer (buffer). Without this a main-thread
  // export downloaded the text "undefined".
  function packageBytes(result) {
    if (result && result.bytes) return result.bytes;
    if (result && result.buffer) return new Uint8Array(result.buffer);
    throw new Error("the library export gave no data");
  }

  // Package export and import use the same .v86pc format as classic.html.
  function exportLibrary(workspaceOnly) {
    const method = workspaceOnly ? "exportWorkspacePackage" : "exportPackage";
    const fileName = (workspaceOnly ? "workspace" : "library") + PACKAGE_EXTENSION;
    const pending = libraryCall(method, { fileName: fileName });
    if (!pending) {
      log("LIBRARY", "Package export is unavailable", "error");
      return Promise.resolve();
    }
    log("LIBRARY", "Exporting " + fileName + "...");
    return Promise.resolve(pending).then(function (result) {
      downloadBytes(packageBytes(result), result.fileName || fileName);
      log("LIBRARY", "Exported " + (result.fileName || fileName));
    }).catch(function (err) {
      log("LIBRARY", "Export failed: " + errorText(err, "unknown"), "error");
    });
  }

  async function importLibrary() {
    if (!library || typeof library.importPackage !== "function") {
      log("LIBRARY", "Package import is unavailable", "error");
      return;
    }
    const files = await pickFiles(PACKAGE_EXTENSION + ",application/zip,application/octet-stream", false);
    if (!files.length) return;
    try {
      const bytes = await readFileBytes(files[0]);
      const preview = await library.previewImport(new Uint8Array(bytes).buffer, {});
      const sum = (preview && preview.summary) || {};
      const message = "Add " + (sum.added || 0) + " entries, skip " + (sum.duplicates || 0) +
        " duplicates, keep " + (sum.conflicts || 0) + " conflict(s). Folders " +
        (sum.foldersAdded || 0) + ", drives " + (sum.mounts || 0) + "." +
        (preview && preview.warning ? " " + preview.warning : "");
      if (!(await confirmAction("IMPORT", message))) {
        log("LIBRARY", "Import canceled");
        return;
      }
      const result = await library.importPackage(new Uint8Array(bytes).buffer, {});
      log("LIBRARY", "Imported " + ((result && result.summary && result.summary.added) || 0) + " entries");
    } catch (err) {
      log("LIBRARY", "Import failed: " + errorText(err, "unknown"), "error");
    }
  }

  // ---------------------------------------------------------------------
  // The snapshot: one slot in the hard-disk library, the same as on classic.html. It keeps
  // the machine, the hard disks as they were and the names of the floppies and the CD.

  function refreshSnapshot() {
    return hardDisks.getSnapshot().then(function (record) {
      state.snapshot = record || null;
    }).catch(function () {
      state.snapshot = null;
    });
  }

  function snapshotTask(label, work) {
    if (state.snapshotBusy) return Promise.resolve();
    state.snapshotBusy = label;
    return act("SNAPSHOT", work).finally(function () {
      state.snapshotBusy = "";
    });
  }

  function saveSnapshot() {
    if (!state.running) return Promise.resolve();
    return snapshotTask("SAVING", async function () {
      for (const slot of [0, 1]) if (drives[slot]) await keepFloppy(slot);
      await call("saveSnapshot", {
        database: HD_DATABASE,
        floppies: drives.map(function (d, slot) { return d && { id: mountedIds[slot], name: d.name }; }),
        cd: cd && { name: cd.name, size: cd.bytes.length },
      });
      await refreshSnapshot();
      report("SNAPSHOT", "Snapshot saved.");
      focusScreen();
    });
  }

  // The floppies of the snapshot go back into their drives. Their contents come with the
  // state: the library gets them when the PC writes on them.
  async function mountSnapshotFloppies(record) {
    for (const slot of [0, 1]) {
      const wanted = record.floppies[slot];
      if (wanted && library.listAllFiles().some(function (f) { return f.id === wanted.id; })) await library.mountFile(wanted.id, slot);
      else if (mountedIds[slot]) await library.unmountFile(mountedIds[slot]);
    }
  }

  function snapshotWhen(record) {
    return new Date(record.created).toLocaleString();
  }

  function loadSnapshot() {
    if (sound) sound.resume();
    return snapshotTask("LOADING", async function () {
      const record = await hardDisks.getSnapshot();
      if (!record) throw new Error("There is no snapshot.");
      if (record.cd && !(cd && cd.name === record.cd.name && cd.bytes.length === record.cd.size)) {
        throw new Error("Put the CD " + record.cd.name + " in the drive first.");
      }
      const names = record.disks.filter(Boolean).map(function (disk) { return disk.name; });
      if (names.length && !(await confirmAction("LOAD SNAPSHOT", "Load the snapshot of " + snapshotWhen(record) + "? " +
        "The hard disk goes back to that moment (" + names.join(", ") + "). What was written on it after that is lost."))) return;
      report("SNAPSHOT", "Loading the snapshot...");
      if (state.running) await powerOffKeepingCd();
      if (!record.cd) cd = null;
      await mountSnapshotFloppies(record);
      state.mips = record.mips;
      state.memoryMB = record.memoryMB;
      const disks = record.disks.map(function (disk) { return disk && { id: disk.id, name: disk.name }; });
      await call("loadSnapshot", startArgs(disks));
      // A floppy that left the library is still in the drive of the PC.
      for (const slot of [0, 1]) {
        const wanted = record.floppies[slot];
        if (wanted && !drives[slot]) drives[slot] = { bytes: await call("readFloppy", slot), name: wanted.name };
      }
      nowRunning(disks, "Snapshot loaded.");
      window.V86_PCDeckHardDisks.reload().catch(function () { /* the panel follows the next change */ });
    });
  }

  // ---------------------------------------------------------------------
  // File drops. The panels set a resolver that maps a client point to
  // { kind: "screen" | "library" | "harddisks", folderId }, or null to ignore the drop.

  let dropResolver = null;

  function setDropResolver(resolver) {
    dropResolver = resolver;
  }

  function resolveDropTarget(clientX, clientY) {
    if (document.fullscreenElement) return { kind: "screen" };
    return dropResolver ? dropResolver(clientX, clientY) : { kind: "screen" };
  }

  // On the screen: an .iso file is a CD, a file of a floppy size a floppy for a free
  // drive. On the library: floppies for its open folder. On the hard disks: images for
  // their library.
  async function dropFiles(files, clientX, clientY) {
    const target = resolveDropTarget(clientX, clientY);
    if (!target || !files.length) return;
    try {
      if (target.kind === "library") {
        for (const file of files) await addLibraryBytes(file.name, await readFileBytes(file), target.folderId);
        return;
      }
      if (target.kind === "harddisks") {
        for (const file of files) await window.V86_PCDeckHardDisks.addImage(file.name, file);
        return;
      }
      const file = files[0];
      const bytes = await readFileBytes(file);
      if (/\.iso$/i.test(file.name)) await act("MEDIA", function () { return insertCdBytes(file.name, bytes); });
      else await act("MEDIA", function () { return insertFloppyBytes(file.name, bytes, -1); });
      focusScreen();
    } catch (err) {
      log("MEDIA", "Drop failed: " + errorText(err, "unknown"), "error");
    }
  }

  // ---------------------------------------------------------------------
  // Boot.

  function installScreenEvents() {
    const canvas = state.canvas;
    canvas.addEventListener("keydown", onScreenKeyDown);
    canvas.addEventListener("keyup", onScreenKeyUp);
    canvas.addEventListener("keypress", function (e) { e.stopPropagation(); });
    canvas.addEventListener("blur", releasePhysicalInput);
    window.addEventListener("blur", releasePhysicalInput);
    installMouseEvents(canvas);
    // Drops land on the deck canvas, so the target comes from the panel under the
    // pointer (see setDropResolver), not from DOM drop zones.
    document.addEventListener("dragover", function (e) {
      e.preventDefault();
      const target = resolveDropTarget(e.clientX, e.clientY);
      state.host.classList.toggle("dragOver", !!target && target.kind === "screen");
    });
    document.addEventListener("dragleave", function (e) {
      if (!e.relatedTarget) state.host.classList.remove("dragOver");
    });
    document.addEventListener("drop", function (e) {
      e.preventDefault();
      state.host.classList.remove("dragOver");
      dropFiles(Array.from(e.dataTransfer ? e.dataTransfer.files : []), e.clientX, e.clientY);
    });
    document.addEventListener("fullscreenchange", function () {
      state.screenRect = null;
      state.frame.style.width = "";
    });
    // A running PC is lost when the page closes: the browser asks first.
    window.addEventListener("beforeunload", function (e) {
      if (state.running) e.preventDefault();
    });
  }

  function boot() {
    // "?crt=0" or "?crt=1" overrides the stored choice for this session.
    const urlCrt = readUrlParam("crt");
    state.crtEnabled = urlCrt === "0" ? false : urlCrt === "1" ? true : readPref(KEYS.crt) !== "false";
    state.audioEnabled = readPref(KEYS.audio) !== "false";
    createScreen();
    installScreenEvents();
    try {
      worker = new Worker("emulator_worker.js");
      worker.onmessage = onWorkerMessage;
      worker.onerror = function (e) { report("MACHINE", "The emulator failed: " + (e.message || "unknown error"), "error"); };
      sound = window.V86_PCSound.create(48000);
      sound.setEnabled(state.audioEnabled);
      hardDisks = window.V86_PCHardDiskLibrary.create({ store: window.V86_PCHardDiskLibrary.indexedStore(HD_DATABASE) });
      window.V86_PC_HD_LIBRARY = hardDisks;
      createLibrary();
    } catch (err) {
      state.bootError = errorText(err, "The emulator could not start");
      log("MACHINE", state.bootError, "error");
      return;
    }
    window.V86_PCDeckHardDisks.attach({
      library: hardDisks,
      log: log,
      confirm: confirmAction,
      pickFiles: pickFiles,
      downloadBytes: downloadBytes,
      isRunning: function () { return state.running; },
      loaded: function () { return loadedDisks; },
      save: function () { return call("save"); },
      restart: function () {
        return machineTask("start", async function () {
          await powerOffKeepingCd();
          await startNow();
        });
      },
      onActivity: function (fn) { hardDiskActivityListeners.push(fn); },
    });
    showCrt();
    window.V86_PCCrt.loadShaders().then(function (sources) {
      crt = window.V86_PCCrt.create(state.crtCanvas, sources);
    }).catch(function (err) {
      log("SCREEN", "No CRT filter: " + errorText(err, "unknown"), "warning");
    }).then(function () {
      state.crtReady = !!crt;
      showCrt();
    });
    state.booted = true;
    log("MACHINE", "Emulator ready (worker). Insert a floppy, mount a hard disk or a CD, then press START.");
    refreshSnapshot();
  }

  // For the tests: one pixel of the CRT picture; x and y are parts of its size.
  function crtPixel(x, y) {
    paintCrt();
    return crt.readPixel(Math.floor(x * state.crtCanvas.width), Math.floor(y * state.crtCanvas.height));
  }

  window.V86_PCDeckMachine = {
    NATIVE_W: NATIVE_W,
    NATIVE_H: NATIVE_H,
    DRIVE_COUNT: DRIVE_COUNT,
    MEMORY_OPTIONS: MEMORY_OPTIONS,
    MIPS_OPTIONS: MIPS_OPTIONS,
    state: state,
    log: log,
    setLogSink: setLogSink,
    setConfirm: setConfirm,
    downloadBytes: downloadBytes,
    setDropResolver: setDropResolver,
    dropFiles: dropFiles,
    statusText: statusText,
    // The worker: telemetry reads the machine with it (inspect, readMemory).
    call: call,
    inTurn: inTurn,
    crtPixel: crtPixel,
    // Screen and input
    layoutScreen: layoutScreen,
    focusScreen: focusScreen,
    toggleScreenFullscreen: toggleScreenFullscreen,
    isScreenFullscreen: isScreenFullscreen,
    virtualKey: virtualKey,
    toggleMouseCapture: toggleMouseCapture,
    isMouseCaptured: pointerLocked,
    // Machine
    isRunning: function () { return state.running; },
    isPaused: function () { return state.paused; },
    start: start,
    powerOff: powerOff,
    power: power,
    togglePause: togglePause,
    reset: reset,
    setMemoryMB: setMemoryMB,
    setMips: setMips,
    setAudioEnabled: setAudioEnabled,
    setCrtEnabled: setCrtEnabled,
    // Floppies and the CD
    driveName: driveName,
    floppyInfo: floppyInfo,
    driveActivity: driveActivity,
    openFloppy: openFloppy,
    insertFloppyBytes: function (name, bytes, slot) { return inTurn(function () { return insertFloppyBytes(name, bytes, slot); }); },
    saveFloppy: saveFloppy,
    canSaveFloppy: canSaveFloppy,
    ejectFloppy: ejectFloppy,
    cdName: cdName,
    openCd: openCd,
    // Floppy library
    getLibrary: getLibrary,
    listLibraryFiles: listLibraryFiles,
    listLibraryFolders: listLibraryFolders,
    getLibraryFolderPath: getLibraryFolderPath,
    getLibraryFolder: getLibraryFolder,
    addLibraryFiles: addLibraryFiles,
    createBlankFloppy: createBlankFloppy,
    mountLibraryFile: mountLibraryFile,
    unmountLibraryFile: unmountLibraryFile,
    deleteLibraryFile: deleteLibraryFile,
    downloadLibraryFile: downloadLibraryFile,
    readLibraryBytes: readLibraryBytes,
    createLibraryFolder: createLibraryFolder,
    renameLibraryFolder: renameLibraryFolder,
    renameLibraryFile: renameLibraryFile,
    deleteLibraryFolder: deleteLibraryFolder,
    moveLibraryFile: moveLibraryFile,
    listLibraryTrash: listLibraryTrash,
    restoreLibraryTrash: restoreLibraryTrash,
    purgeLibraryTrash: purgeLibraryTrash,
    exportLibrary: exportLibrary,
    importLibrary: importLibrary,
    // The snapshot
    saveSnapshot: saveSnapshot,
    loadSnapshot: loadSnapshot,
    refreshSnapshot: refreshSnapshot,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
