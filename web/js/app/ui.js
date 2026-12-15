// The page: toolbar and panels, the floppy and hard-disk libraries, keyboard and mouse to
// the worker, pictures from it.
/* global V86_PCKeymap, V86_PCDiskLibrary, V86_PCDiskLibraryUI, V86_PCHardDiskLibrary,
   V86_PCHardDiskUI, V86_PCRemoteSyncUI, V86_PCFloppyImage, V86_PCFunctionKeys, V86_PCCrt, V86_PCSound */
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
  const FLOPPY_SIZES = [163840, 184320, 327680, 368640, 737280, 1228800, 1474560, 2949120]; // as in pc_machine.js
  // How long after a write of the guest the floppy becomes a revision of the library.
  const FLOPPY_SAVE_MS = 1000;

  // Tests give each page its own libraries.
  const suffix = new URLSearchParams(location.search).get("library");
  const named = (name) => name + (suffix ? "_" + suffix : "");

  function call(command, args, transfer) {
    const id = nextId++;
    worker.postMessage({ id, command, args }, transfer || []);
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
  }

  const status = (text) => { $("status").textContent = text; };
  const report = (error) => status(error.message || String(error));

  // ---- floppies: the library mounts them into these two drives ----

  const drives = [null, null]; // { bytes, name } in A: and B:
  const mountedIds = [null, null]; // the library entry in each drive
  let cd = null; // { bytes, name }: not kept, gone when the PC is turned off
  const diskActivityListeners = [], hardDiskActivityListeners = [], stateListeners = [];
  const floppyTimers = [0, 0];

  const floppies = V86_PCDiskLibrary.createApi().create({
    dbName: named("v86_pc_floppy_library"),
    async mountDisk(bytes, name, slot, details) {
      if (!FLOPPY_SIZES.includes(bytes.byteLength)) {
        const error = new Error("Not a floppy image: " + bytes.byteLength + " bytes.");
        status(error.message);
        throw error;
      }
      if (running) await call("insertFloppy", [slot, new Uint8Array(bytes)]);
      drives[slot] = { bytes: new Uint8Array(bytes), name };
      mountedIds[slot] = (details && details.diskLibraryId) || null;
      showNames();
      return { imageIndex: slot, deviceSlot: slot };
    },
    async unmountDisk(slot) {
      if (running) await call("ejectFloppy", slot);
      drives[slot] = null;
      mountedIds[slot] = null;
      showNames();
    },
    getMountedDiskForDeviceSlot: (slot) => (mountedIds[slot] ? { libraryId: mountedIds[slot], imageIndex: slot } : null),
    // The contents as the PC has them now.
    async getDiskImageBytes(slot) {
      if (running && drives[slot]) drives[slot].bytes = await call("readFloppy", slot) || drives[slot].bytes;
      return drives[slot] ? drives[slot].bytes.slice() : null;
    },
  });

  const keepFloppy = (slot) => floppies.onDiskMediaChanged(slot)
    .catch((error) => status("Could not save the floppy: " + error.message));

  const sound = V86_PCSound.create(48000);

  worker.onmessage = (event) => {
    const message = event.data;
    if (message.event === "sound") { sound.play(message.left, message.right); return; }
    if (message.event === "frame") {
      const { width, height, rgba } = message;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      picture = new ImageData(rgba, width, height);
      context.putImageData(picture, 0, 0);
      paintCrt();
      window.V86_PCPage.frames++;
      return;
    }
    if (message.event === "floppyChanged") {
      const slot = message.slot;
      if (!floppyTimers[slot]) {
        floppyTimers[slot] = setTimeout(() => { floppyTimers[slot] = 0; keepFloppy(slot); }, FLOPPY_SAVE_MS);
      }
      return;
    }
    if (message.event === "activity") {
      for (const { kind, unit, operation } of message.activity) {
        if (kind === "floppy") diskActivityListeners.forEach((fn) => fn({ deviceSlot: unit, operation }));
        else hardDiskActivityListeners.forEach((fn) => fn({ unit, operation }));
      }
      return;
    }
    if (message.event === "stopped") { status("The machine stopped: " + message.error); return; }
    if (message.event === "saveFailed") { status("The disks could not be saved: " + message.error); return; }
    const request = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) request.reject(new Error(message.error)); else request.resolve(message.result);
  };

  // ---- hard disks ----

  const hardDisks = V86_PCHardDiskLibrary.create({ store: V86_PCHardDiskLibrary.indexedStore(named("v86_pc_hd_library")) });
  let loadedDisks = [null, null]; // the hard disks that the running PC holds
  let snapshot = null;

  // ---- running ----

  // One action at a time, in the order of the clicks. Panels start their own actions.
  let actions = Promise.resolve();
  function act(action) {
    actions = actions.then(action).catch(report);
    return actions;
  }

  const icon = (name) => '<i class="fa-solid fa-' + name + '" aria-hidden="true"></i>';

  function showName(id, name) {
    const label = $(id);
    label.textContent = name || label.dataset.empty;
  }
  function showNames() {
    showName("floppyName", drives[0] && drives[0].name);
    showName("cdName", cd && cd.name);
    enable();
  }

  function enable() {
    for (const id of ["pause", "reset", "power", "btnMouse"]) $(id).disabled = !running;
    $("eject").disabled = !drives[0];
    $("savefloppy").disabled = !drives[0];
    $("start").hidden = running;
    $("btnSnapshotSave").disabled = !running;
    $("btnSnapshotLoad").disabled = !snapshot;
    $("pause").hidden = !running;
    $("pause").innerHTML = icon(paused ? "play" : "pause");
    $("pause").title = paused ? "Continue the emulation." : "Pause the emulation.";
    $("pause").setAttribute("aria-label", $("pause").title);
    stateListeners.forEach((fn) => fn());
  }

  // What the worker needs to make the PC.
  const startArgs = (disks) => ({
    mips: Number($("mips").value), memoryMB: Number($("memory").value), database: named("v86_pc_hd_library"),
    floppies: drives.map((d) => (d ? d.bytes : null)), cd: cd && cd.bytes, disks,
  });

  function nowRunning(disks, text) {
    loadedDisks = disks.map((d) => d && d.id);
    running = true;
    paused = false;
    enable();
    status(text);
    canvas.focus();
  }

  async function start() {
    status("Starting...");
    const mounts = await hardDisks.getMounts(), list = await hardDisks.list();
    const disks = mounts.map((id) => {
      const entry = list.find((e) => e.id === id);
      return entry ? { id: entry.id, name: entry.name } : null;
    });
    await call("start", startArgs(disks));
    nowRunning(disks, "Running.");
  }

  async function powerOff() {
    for (const slot of [0, 1]) {
      clearTimeout(floppyTimers[slot]);
      floppyTimers[slot] = 0;
      if (drives[slot]) await keepFloppy(slot);
    }
    await call("powerOff");
    running = paused = false;
    loadedDisks = [null, null];
    cd = null; // used once
    $("cdrom").value = "";
    held.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    context.clearRect(0, 0, canvas.width, canvas.height);
    picture = context.getImageData(0, 0, canvas.width, canvas.height);
    paintCrt();
    showNames();
    status("The PC is off.");
  }

  $("start").addEventListener("click", () => { sound.resume(); act(start); });
  function setPaused(value) {
    paused = value;
    enable();
    status(paused ? "Paused." : "Running.");
    return call("pause", paused);
  }
  async function reset() {
    await call("reset");
    await setPaused(false);
    canvas.focus();
  }
  $("pause").addEventListener("click", () => setPaused(!paused).catch(report));
  $("reset").addEventListener("click", () => act(reset));
  $("power").addEventListener("click", () => act(powerOff));

  // ---- the snapshot ----

  function showSlot(record) {
    snapshot = record || null;
    const state = $("snapshotState");
    state.textContent = snapshot ? "Saved" : "Empty";
    state.classList.toggle("is-ready", !!snapshot);
    state.classList.toggle("is-empty", !snapshot);
    $("snapshotMeta").textContent = snapshot
      ? [new Date(snapshot.created).toLocaleString(), ...snapshot.disks.filter(Boolean).map((disk) => disk.name)].join(", ")
      : "No browser snapshot saved yet.";
    enable();
  }

  async function saveSnapshot() {
    if (!running) return;
    status("Saving the snapshot...");
    for (const slot of [0, 1]) if (drives[slot]) await keepFloppy(slot);
    await call("saveSnapshot", {
      database: named("v86_pc_hd_library"),
      floppies: drives.map((d, slot) => d && { id: mountedIds[slot], name: d.name }),
      cd: cd && { name: cd.name, size: cd.bytes.length },
    });
    showSlot(await hardDisks.getSnapshot());
    status("Snapshot saved.");
    canvas.focus();
  }

  // The floppies of the snapshot go back into their drives. Their contents come with the
  // state: the library gets them when the PC writes on them.
  async function mountSnapshotFloppies(record) {
    for (const slot of [0, 1]) {
      const wanted = record.floppies[slot];
      if (wanted && floppies.listAllFiles().some((f) => f.id === wanted.id)) await floppies.mountFile(wanted.id, slot);
      else if (mountedIds[slot]) await floppies.unmountFile(mountedIds[slot]);
    }
  }

  async function loadSnapshot() {
    const record = await hardDisks.getSnapshot();
    if (!record) return;
    if (record.cd && !(cd && cd.name === record.cd.name && cd.bytes.length === record.cd.size)) {
      throw new Error("Put the CD " + record.cd.name + " in the drive first.");
    }
    const names = record.disks.filter(Boolean).map((disk) => disk.name);
    if (names.length && !window.confirm("Load the snapshot of " + new Date(record.created).toLocaleString() + "?\n\n" +
      "The hard disk goes back to that moment (" + names.join(", ") + "). What was written on it after that is lost.")) return;
    status("Loading the snapshot...");
    if (running) await powerOffKeepingCd();
    if (!record.cd) cd = null;
    await mountSnapshotFloppies(record);
    $("mips").value = String(record.mips);
    $("memory").value = String(record.memoryMB);
    const disks = record.disks.map((disk) => disk && { id: disk.id, name: disk.name });
    await call("loadSnapshot", startArgs(disks));
    // A floppy that left the library is still in the drive of the PC.
    for (const slot of [0, 1]) {
      const wanted = record.floppies[slot];
      if (wanted && !drives[slot]) drives[slot] = { bytes: await call("readFloppy", slot), name: wanted.name };
    }
    showNames();
    nowRunning(disks, "Snapshot loaded.");
    hardDiskUI.refresh();
  }

  $("btnSnapshotSave").addEventListener("click", () => act(saveSnapshot));
  $("btnSnapshotLoad").addEventListener("click", () => { sound.resume(); act(loadSnapshot); });

  // ---- sound ----

  let soundWanted = readSoundPref();
  function readSoundPref() {
    try { return localStorage.getItem("v86_pc_audio_enabled") !== "false"; } catch (e) { return true; }
  }
  function showSound() {
    sound.setEnabled(soundWanted);
    const button = $("btnAudio");
    button.classList.toggle("active", soundWanted);
    button.setAttribute("aria-pressed", String(soundWanted));
    button.title = soundWanted ? "Sound on: click to mute." : "Sound off: click to turn it on.";
  }
  $("btnAudio").addEventListener("click", () => {
    soundWanted = !soundWanted;
    writePref("audio_enabled", soundWanted);
    showSound();
  });

  // ---- the toolbar floppy and CD buttons ----

  $("floppy").addEventListener("change", () => {
    const file = $("floppy").files[0];
    if (!file) return;
    showName("floppyName", file.name);
    act(async () => {
      $("floppy").value = ""; // the same file can be chosen again
      await insertFloppyFile(file.name, new Uint8Array(await file.arrayBuffer()), 0);
    });
  });
  async function insertFloppyFile(name, bytes, slot) {
    const converted = V86_PCFloppyImage.toLibraryFile(name, bytes);
    if (!FLOPPY_SIZES.includes(converted.bytes.length)) {
      status("Not a floppy image: " + converted.bytes.length + " bytes.");
      showNames();
      return null;
    }
    // The floppy goes through the library: a new entry, or a new revision of the entry
    // with the same name. Then it goes into the drive.
    let info;
    try {
      info = await floppies.addFile(converted.name, converted.bytes, "root");
    } catch (error) {
      if (error.code !== "disk_library_duplicate") throw error;
      const same = floppies.listFiles("root").find((f) => f.name.toUpperCase() === converted.name.toUpperCase());
      info = await floppies.replaceFile(same.id, converted.name, converted.bytes);
    }
    await floppies.mountFile(info.id, slot);
    status(running ? "Floppy inserted." : info.name + " is in drive " + "AB"[slot] + ".");
    return info.name;
  }
  $("eject").addEventListener("click", () => act(async () => {
    if (mountedIds[0]) await floppies.unmountFile(mountedIds[0]);
    status("Drive A is empty.");
  }));
  $("savefloppy").addEventListener("click", () => act(async () => {
    if (!drives[0]) return;
    download(running ? await call("readFloppy", 0) : drives[0].bytes, drives[0].name);
  }));

  $("cdrom").addEventListener("change", () => {
    const file = $("cdrom").files[0];
    if (!file) return;
    showName("cdName", file.name);
    act(async () => {
      status("Reading " + file.name + "...");
      cd = { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
      if (running) await call("insertCdrom", cd.bytes);
      $("cdrom").value = "";
      showNames();
      status(running ? "CD inserted." : file.name + " is in the CD-ROM drive.");
    });
  });

  function download(bytes, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes]));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // ---- keyboard and mouse ----

  // `event` is the event of the real keyboard; the function keys on the screen have none.
  function key(code, down, event) {
    const codes = V86_PCKeymap.scancodes(code, down);
    if (!running || !codes.length) return;
    if (event) event.preventDefault();
    if (down) held.add(code); else if (!held.delete(code)) return;
    call("key", codes).catch(report);
  }
  canvas.addEventListener("keydown", (event) => key(event.code, true, event));
  canvas.addEventListener("keyup", (event) => key(event.code, false, event));
  // A key that is down when the screen loses the keyboard would stay down in the PC.
  canvas.addEventListener("blur", () => {
    for (const code of held) call("key", V86_PCKeymap.scancodes(code, false)).catch(report);
    held.clear();
  });

  V86_PCFunctionKeys.init({
    zone: $("functionKeys"),
    keyDown: (code) => key(code, true),
    keyUp: (code) => key(code, false),
    focusScreen: () => canvas.focus(),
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

  // A running PC is lost when the page closes: the browser asks first.
  window.addEventListener("beforeunload", (event) => {
    if (running) event.preventDefault();
  });
  window.addEventListener("pagehide", () => {
    [0, 1].forEach((slot) => { if (drives[slot]) keepFloppy(slot); }); // best effort
  });

  // ---- layout: Emulation (the screen alone) and Work (the library beside it) ----

  const viewport = document.querySelector(".screenViewport");
  const layout = document.querySelector(".layout");
  const splitter = $("layoutSplitter");
  const libraryPanel = $("diskLibraryPanel"), hardDiskPanel = $("hardDiskPanel"), snapshotPanel = $("snapshotPanel");
  const SHAPE = 4 / 3; // a PC screen has this shape in every mode

  const readPref = (name) => { try { return localStorage.getItem("v86_pc_" + name); } catch (e) { return null; } };
  const writePref = (name, value) => { try { localStorage.setItem("v86_pc_" + name, String(value)); } catch (e) { /* no storage */ } };

  // ---- the CRT filter ----

  const crtCanvas = $("crt");
  let crt = null; // null while the shaders load, and in a browser without WebGL2
  let crtWanted = readPref("crt_enabled") !== "false";
  let picture = null; // the last picture of the PC

  const paintCrt = () => { if (crt && crtWanted && picture) crt.paint(picture); };

  // The CRT canvas lies over the screen and has the pixels of the display.
  function fitCrt() {
    if (crtCanvas.hidden) return;
    crtCanvas.style.left = canvas.offsetLeft + "px";
    crtCanvas.style.top = canvas.offsetTop + "px";
    crtCanvas.style.width = canvas.offsetWidth + "px";
    crtCanvas.style.height = canvas.offsetHeight + "px";
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvas.offsetWidth * dpr), height = Math.round(canvas.offsetHeight * dpr);
    if (crtCanvas.width !== width || crtCanvas.height !== height) {
      crtCanvas.width = width;
      crtCanvas.height = height;
    }
    paintCrt(); // a new size clears the canvas
  }

  function showCrt() {
    const on = !!crt && crtWanted;
    crtCanvas.hidden = !on;
    canvas.classList.toggle("underCrt", on);
    const button = $("btnCrt");
    button.disabled = !crt;
    button.classList.toggle("active", crtWanted);
    button.setAttribute("aria-pressed", String(crtWanted));
    button.title = crtWanted ? "CRT on: click for a clean image." : "CRT off: click to enable the CRT filter.";
    fitCrt();
  }
  $("btnCrt").addEventListener("click", () => {
    crtWanted = !crtWanted;
    writePref("crt_enabled", crtWanted);
    showCrt();
  });

  function fitScreen() {
    const rect = viewport.getBoundingClientRect();
    const full = document.fullscreenElement === viewport;
    const height = full ? window.innerHeight
      : layout.clientHeight - (rect.top - layout.getBoundingClientRect().top) - 28;
    const width = Math.max(1, Math.floor(Math.min(rect.width, height * SHAPE)));
    canvas.style.width = width + "px";
    canvas.style.height = Math.round(width / SHAPE) + "px";
    fitCrt();
  }
  new ResizeObserver(fitScreen).observe(layout);
  new ResizeObserver(fitScreen).observe(viewport);

  function setPanel(panel, button, what, visible) {
    panel.hidden = !visible;
    button.classList.toggle("active", visible);
    button.setAttribute("aria-pressed", String(visible));
    button.title = (visible ? "Hide " : "Show ") + what + ".";
    button.setAttribute("aria-label", button.title);
  }

  let ratio = Number(readPref("layout_column_ratio"));
  if (!(ratio >= 0.2 && ratio <= 0.6)) ratio = 0.34;
  function setRatio(value) {
    const width = Math.max(1, layout.clientWidth - 28);
    const min = Math.min(0.6, 240 / width), max = Math.max(min, Math.min(0.6, (width - 330) / width));
    ratio = Math.min(max, Math.max(min, value));
    layout.style.setProperty("--tools-column-width", (ratio * 100).toFixed(3) + "%");
    splitter.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  }
  layout.style.setProperty("--tools-column-width", (ratio * 100).toFixed(3) + "%");
  splitter.addEventListener("pointerdown", () => {
    document.body.classList.add("layout-column-resizing");
    const move = (event) => setRatio((event.clientX - layout.getBoundingClientRect().left - 14) / Math.max(1, layout.clientWidth - 28));
    const end = () => {
      document.body.classList.remove("layout-column-resizing");
      writePref("layout_column_ratio", ratio);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  });
  splitter.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setRatio(ratio + (event.key === "ArrowLeft" ? -0.02 : 0.02));
    writePref("layout_column_ratio", ratio);
  });

  const SCHEMES = ["emulation", "work"];
  function applyScheme(scheme, keep) {
    if (keep) writePref("layout_scheme", scheme);
    layout.dataset.layoutScheme = scheme;
    for (const id of ["btnLayoutEmulation", "btnLayoutWork"]) {
      const active = $(id).dataset.layoutScheme === scheme;
      $(id).classList.toggle("active", active);
      $(id).setAttribute("aria-pressed", String(active));
    }
    setPanel(libraryPanel, $("btnDiskLibrary"), "the floppy library", scheme === "work");
  }
  for (const id of ["btnLayoutEmulation", "btnLayoutWork"]) {
    $(id).addEventListener("click", () => applyScheme($(id).dataset.layoutScheme, true));
  }

  $("btnControlsCollapse").addEventListener("click", () => {
    const open = $("secondaryControls").hidden;
    $("secondaryControls").hidden = !open;
    const button = $("btnControlsCollapse");
    button.innerHTML = icon(open ? "chevron-up" : "chevron-down");
    button.title = open ? "Hide the settings." : "Show more settings.";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-expanded", String(open));
  });

  function fullscreen(element) {
    const done = document.fullscreenElement ? document.exitFullscreen() : element.requestFullscreen();
    done.then(() => canvas.focus(), () => status("The browser refused fullscreen."));
  }
  $("btnFullscreen").addEventListener("click", () => fullscreen(viewport));
  $("btnAppFullscreen").addEventListener("click", () => fullscreen(document.documentElement));
  $("btnMouse").addEventListener("click", () => {
    if (captured()) { document.exitPointerLock(); return; }
    canvas.focus();
    canvas.requestPointerLock();
  });
  document.addEventListener("pointerlockchange", () => {
    $("btnMouse").classList.toggle("active", captured());
    $("btnMouse").setAttribute("aria-pressed", String(captured()));
  });

  // ---- panels ----

  V86_PCDiskLibraryUI.init({
    app: { getDiskLibrary: () => floppies, onDiskActivity: (fn) => diskActivityListeners.push(fn) },
    panel: libraryPanel,
    button: $("btnDiskLibrary"),
  });
  // The panel's own handler toggles it; this one follows the result.
  $("btnDiskLibrary").addEventListener("click", () => {
    const visible = !libraryPanel.hidden;
    if (visible && layout.dataset.layoutScheme !== "work") applyScheme("work", true);
    else setPanel(libraryPanel, $("btnDiskLibrary"), "the floppy library", visible);
  });
  const remote = V86_PCRemoteSyncUI.init({
    app: { getDiskLibrary: () => floppies }, panel: libraryPanel, buttons: [$("btnDiskLibrary")],
  });
  const hardDiskUI = V86_PCHardDiskUI.init({
    app: {
      isRunning: () => running,
      loaded: () => loadedDisks,
      save: () => call("save"),
      restart: () => act(async () => { await powerOffKeepingCd(); await start(); }),
      onChange: (fn) => stateListeners.push(fn),
      onActivity: (fn) => hardDiskActivityListeners.push(fn),
    },
    library: hardDisks, panel: hardDiskPanel, remote: remote || null,
  });
  // A restart for new hard disks does not lose the CD: the PC still uses it.
  async function powerOffKeepingCd() {
    const kept = cd;
    await powerOff();
    cd = kept;
    showNames();
  }
  // The hard-disk panel is in the column of the tools: it needs the Work layout.
  function showHardDisks(visible) {
    if (visible && layout.dataset.layoutScheme !== "work") applyScheme("work", true);
    setPanel(hardDiskPanel, $("btnHardDisks"), "the hard disks", visible);
    if (visible) hardDiskUI.refresh();
  }
  $("btnHardDisks").addEventListener("click", () => showHardDisks(hardDiskPanel.hidden));
  function showSnapshots(visible) {
    if (visible && layout.dataset.layoutScheme !== "work") applyScheme("work", true);
    setPanel(snapshotPanel, $("btnSnapshots"), "the snapshot controls", visible);
  }
  $("btnSnapshots").addEventListener("click", () => showSnapshots(snapshotPanel.hidden));

  showSound();
  showCrt();
  const crtReady = V86_PCCrt.loadShaders()
    .then((sources) => { crt = V86_PCCrt.create(crtCanvas, sources); })
    .catch((error) => status("No CRT filter: " + error.message))
    .then(showCrt);

  applyScheme(SCHEMES.includes(readPref("layout_scheme")) ? readPref("layout_scheme") : "work", false);
  showHardDisks(false);
  showSnapshots(false);
  enable();
  // The floppies of the last session go back into their drives.
  act(() => floppies.init().then(() => floppies.restoreMounts()));
  act(async () => showSlot(await hardDisks.getSnapshot()));

  // For the tests: one pixel of the CRT picture; x and y are parts of its size.
  function crtPixel(x, y) {
    paintCrt();
    return crt.readPixel(Math.floor(x * crtCanvas.width), Math.floor(y * crtCanvas.height));
  }
  // ---- control by a program ----

  // The actions of the toolbar and the panels, for automation/. They wait for the
  // actions of the user, and they give their errors to the caller.
  const inTurn = (action) => new Promise((resolve, reject) => {
    actions = actions.then(action).then(resolve, reject);
  });
  const needRunning = () => { if (!running) throw new Error("The machine is off."); };
  const control = {
    async state() {
      const mounts = await hardDisks.getMounts(), list = await hardDisks.list();
      const nameOf = (id) => { const entry = list.find((e) => e.id === id); return entry ? entry.name : null; };
      return {
        running, paused, status: $("status").textContent,
        floppies: drives.map((d) => (d ? d.name : null)), cd: cd ? cd.name : null,
        hardDisks: mounts.map(nameOf), mips: Number($("mips").value), memoryMB: Number($("memory").value),
        pictures: window.V86_PCPage.frames,
        machine: running ? await call("inspect") : null,
      };
    },
    power: ({ on, mips, memoryMB }) => inTurn(async () => {
      for (const [id, value] of [["mips", mips], ["memory", memoryMB]]) {
        if (value === undefined) continue;
        if (![...$(id).options].some((o) => o.value === String(value))) {
          throw new Error("Unknown " + id + " value: " + value + ". One of: " + [...$(id).options].map((o) => o.value).join(", "));
        }
        $(id).value = String(value);
      }
      if (running) await powerOff();
      if (on) await start();
    }),
    pause: (value) => inTurn(async () => { needRunning(); await setPaused(!!value); }),
    reset: () => inTurn(async () => { needRunning(); await reset(); }),
    key(code, down) {
      needRunning();
      if (!V86_PCKeymap.scancodes(code, down).length) throw new Error("Unknown key: " + code);
      key(code, down);
    },
    releaseKeys() { for (const code of Array.from(held)) key(code, false); },
    async mouse(dx, dy, mask) {
      needRunning();
      await call("mouse", [dx, dy, mask]);
    },
    // The picture of the PC as it is, without the CRT filter.
    screenshot: () => ({ width: canvas.width, height: canvas.height, png: canvas.toDataURL("image/png").split(",")[1] }),
    async screenText() { needRunning(); return call("screenText"); },
    async registers() { needRunning(); return call("registers"); },
    async readMemory(address, length) { needRunning(); return Array.from(await call("readMemory", [address, length])); },
    async listDisks() {
      const list = await hardDisks.list();
      return {
        floppies: floppies.listAllFiles().map((f) => ({ id: f.id, name: f.name })),
        hardDisks: list.map((e) => ({ id: e.id, name: e.name })),
      };
    },
    mountFloppy: (slot, id) => inTurn(() => floppies.mountFile(id, slot).then(() => {})),
    insertFloppy: (slot, name, base64) => inTurn(async () => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const added = await insertFloppyFile(name, bytes, slot);
      if (!added) throw new Error($("status").textContent);
      return added;
    }),
    ejectFloppy: (slot) => inTurn(async () => {
      if (mountedIds[slot]) await floppies.unmountFile(mountedIds[slot]);
    }),
    // Takes effect at the next start of the PC.
    mountHardDisk: (unit, id) => inTurn(async () => {
      await hardDisks.setMount(unit, id);
      await hardDiskUI.refresh();
    }),
  };

  crtReady.then(() => { window.V86_PCPage = { frames: 0, call, floppies, hardDisks, crtPixel, sound, control }; });
})();
