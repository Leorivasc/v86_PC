// The page: files and buttons, keyboard and mouse to the worker, pictures from it.
/* global V86_PCKeymap, V86_PCDiskLibrary, V86_PCLibraryUI */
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
    if (message.event === "saveFailed") { status("The disks could not be saved: " + message.error); return; }
    const request = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) request.reject(new Error(message.error)); else request.resolve(message.result);
  };

  // ---- the disk library ----

  // Tests give each page its own library.
  const suffix = new URLSearchParams(location.search).get("library");
  const database = "v86_pc_disk_library" + (suffix ? "_" + suffix : "");
  const library = V86_PCDiskLibrary.create({ store: V86_PCDiskLibrary.indexedStore(database) });
  const DRIVES = ["floppy", "hdd", "cdrom"];
  const NAMES = { floppy: "floppyName", hdd: "diskName", cdrom: "cdName" };
  const INPUTS = { floppy: "floppy", hdd: "harddisk", cdrom: "cdrom" };
  // What the library says is in the drives, and what the running PC holds.
  let mounts = { floppy: null, hdd: null, cdrom: null };
  let loaded = { floppy: null, hdd: null, cdrom: null };
  let entries = [];
  // The names of the chosen files that are not yet in the library, for each drive.
  const adding = {};

  // One action at a time, in the order of the clicks.
  let actions = Promise.resolve();
  function act(action) {
    actions = actions.then(action).catch(report).then(refresh).catch(report);
    return actions;
  }

  const inDrive = (drive) => entries.find((e) => e.id === mounts[drive]) || null;

  function showName(drive, name) {
    const label = $(NAMES[drive]);
    label.textContent = name || label.dataset.empty;
  }

  async function refresh() {
    mounts = await library.mounts();
    entries = await library.list();
    for (const drive of DRIVES) showName(drive, adding[drive] || (inDrive(drive) && inDrive(drive).name));
    V86_PCLibraryUI.render($("libraryList"), entries, mounts);
    const total = entries.reduce((sum, e) => sum + e.size, 0);
    $("libraryUsage").textContent = entries.length ? entries.length + " disks, " + V86_PCLibraryUI.size(total) : "";
  }

  const kindOfFile = (file) => /\.iso$/i.test(file.name) ? "cdrom"
    : FLOPPY_SIZES.includes(file.size) || /\.(ima|flp|vfd)$/i.test(file.name) ? "floppy" : "hdd";

  async function addFile(kind, file) {
    // A CD does not change, so the same file is not kept twice.
    const same = kind === "cdrom" && entries.find((e) => e.kind === kind && e.name === file.name && e.size === file.size);
    if (same) return same;
    status("Adding " + file.name + " to the library...");
    // Ask the browser not to delete the library when it needs space.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const entry = await library.add(kind, file.name, file);
    entries.push(entry);
    status(file.name + " is in the library.");
    return entry;
  }

  // Puts a disk into its drive (entry), or empties the drive (null).
  async function setDrive(drive, entry) {
    await library.mount(drive, entry && entry.id);
    mounts[drive] = entry && entry.id;
    if (!running) return;
    if (drive === "hdd") {
      status("The hard disk goes in when you turn the PC off and on.");
      return;
    }
    const disk = entry && { id: entry.id, name: entry.name };
    loaded[drive] = null;
    if (drive === "floppy") {
      await call(disk ? "insertFloppy" : "ejectFloppy", disk);
      status(disk ? "Floppy inserted." : "Drive A is empty.");
    } else {
      await call(disk ? "insertCdrom" : "ejectCdrom", disk);
      status(disk ? "CD inserted." : "The CD-ROM drive is empty.");
    }
    loaded[drive] = disk && disk.id;
  }

  async function newDisk(megabytes) {
    const entry = await library.createBlank("Disk " + (megabytes >= 1024 ? megabytes / 1024 + " GB" : megabytes + " MB") + ".img",
      megabytes * 1024 * 1024);
    entries.push(entry);
    return entry;
  }

  const icon = (name) => '<i class="fa-solid fa-' + name + '" aria-hidden="true"></i>';

  function enable() {
    for (const id of ["pause", "reset", "power", "eject", "savefloppy", "savedisk", "btnMouse"]) $(id).disabled = !running;
    $("start").hidden = running;
    $("pause").hidden = !running;
    $("pause").innerHTML = icon(paused ? "play" : "pause");
    $("pause").title = paused ? "Continue the emulation." : "Pause the emulation.";
    $("pause").setAttribute("aria-label", $("pause").title);
  }

  async function start() {
    await refresh();
    const blank = Number($("blank").value);
    if (blank && !mounts.hdd) {
      const entry = await newDisk(blank);
      await library.mount("hdd", entry.id);
      mounts.hdd = entry.id;
      $("blank").value = "0";
    }
    const media = {};
    for (const drive of DRIVES) {
      const entry = inDrive(drive);
      media[drive] = entry && { id: entry.id, name: entry.name };
    }
    status("Starting...");
    try {
      await call("start", { mips: Number($("mips").value), memoryMB: Number($("memory").value), database, media });
    } catch (error) {
      // A file that is not a floppy does not stay in the drive.
      if (/Not a floppy image/.test(error.message)) await library.mount("floppy", null);
      throw error;
    }
    for (const drive of DRIVES) loaded[drive] = mounts[drive];
    running = true;
    paused = false;
    enable();
    status("Running.");
    canvas.focus();
  }

  function download(data, name) {
    if (!data) { status("There is no disk to download."); return; }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  $("start").addEventListener("click", () => act(start));
  $("pause").addEventListener("click", () => {
    paused = !paused;
    enable();
    status(paused ? "Paused." : "Running.");
    call("pause", paused).catch(report);
  });
  $("reset").addEventListener("click", () => act(async () => {
    await call("reset");
    paused = false;
    enable();
    await call("pause", false);
    status("Running.");
    canvas.focus();
  }));
  $("power").addEventListener("click", () => act(async () => {
    await call("powerOff");
    running = paused = false;
    loaded = { floppy: null, hdd: null, cdrom: null };
    held.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    context.clearRect(0, 0, canvas.width, canvas.height);
    enable();
    status("The PC is off. Its disks are in the library.");
  }));
  $("eject").addEventListener("click", () => act(() => setDrive("floppy", null)));

  for (const drive of DRIVES) {
    const input = $(INPUTS[drive]);
    input.addEventListener("change", () => {
      const file = input.files[0];
      if (!file) return;
      adding[drive] = file.name;
      showName(drive, file.name);
      act(async () => {
        try {
          await setDrive(drive, await addFile(drive, file));
        } finally {
          delete adding[drive];
          input.value = ""; // the same file can be chosen again
        }
      });
    });
  }
  // A new empty disk replaces the one in the drive at the next start.
  $("blank").addEventListener("change", () => {
    if (Number($("blank").value)) act(() => library.mount("hdd", null));
  });
  $("savefloppy").addEventListener("click", () => call("readFloppy", 0).then((b) => download(b, "floppy.img")).catch(report));
  $("savedisk").addEventListener("click", () => call("readHardDisk").then((b) => download(b, "harddisk.img")).catch(report));

  $("libraryAdd").addEventListener("click", () => $("libraryFiles").click());
  $("libraryFiles").addEventListener("change", () => {
    const files = Array.from($("libraryFiles").files);
    act(async () => {
      for (const file of files) {
        const kind = kindOfFile(file);
        const entry = await addFile(kind, file);
        if (!mounts[kind]) await setDrive(kind, entry);
      }
      $("libraryFiles").value = "";
    });
  });
  $("libraryNew").addEventListener("click", () => act(async () => {
    const entry = await newDisk(Number($("libraryNewSize").value));
    if (!mounts.hdd) await setDrive("hdd", entry);
  }));

  const entryActions = {
    mount: (entry) => setDrive(entry.kind, mounts[entry.kind] === entry.id ? null : entry),
    async download(entry) {
      await call("save");
      download(await library.blob(entry.id), entry.name);
    },
    async duplicate(entry) {
      await call("save");
      await library.duplicate(entry.id);
    },
    async rename(entry) {
      const name = window.prompt("New name", entry.name);
      if (name !== null) await library.rename(entry.id, name);
    },
    async delete(entry) {
      if (!Object.values(mounts).includes(entry.id)) {
        if (Object.values(loaded).includes(entry.id)) throw new Error("The PC still uses this disk. Turn the PC off first.");
        if (!window.confirm("Delete " + entry.name + "?")) return;
      }
      await library.remove(entry.id);
    },
  };
  $("libraryList").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const id = button.closest("li").dataset.id;
    act(async () => {
      const entry = entries.find((e) => e.id === id);
      if (entry) await entryActions[button.dataset.action](entry);
    });
  });

  // A running PC is lost when the page closes: the browser asks first.
  window.addEventListener("beforeunload", (event) => {
    if (running) event.preventDefault();
  });

  const PANEL_KEY = "v86_pc_library_panel";
  function showLibrary(visible) {
    $("libraryPanel").hidden = !visible;
    const button = $("btnLibrary");
    button.classList.toggle("active", visible);
    button.setAttribute("aria-pressed", String(visible));
    button.title = visible ? "Hide the disk library." : "Show the disk library.";
    button.setAttribute("aria-label", button.title);
  }
  showLibrary(localStorage.getItem(PANEL_KEY) !== "hidden");
  $("btnLibrary").addEventListener("click", () => {
    const visible = $("libraryPanel").hidden;
    showLibrary(visible);
    localStorage.setItem(PANEL_KEY, visible ? "shown" : "hidden");
  });

  act(async () => {});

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

  // ---- layout ----

  const viewport = document.querySelector(".screenViewport");
  const layout = document.querySelector(".layout");
  const SHAPE = 4 / 3; // a PC screen has this shape in every mode

  function fitScreen() {
    const rect = viewport.getBoundingClientRect();
    const full = document.fullscreenElement === viewport;
    const height = full ? window.innerHeight
      : layout.clientHeight - (rect.top - layout.getBoundingClientRect().top) - 28;
    const width = Math.max(1, Math.floor(Math.min(rect.width, height * SHAPE)));
    canvas.style.width = width + "px";
    canvas.style.height = Math.round(width / SHAPE) + "px";
  }
  // The size of the layout changes with the window, the toolbar rows and fullscreen.
  new ResizeObserver(fitScreen).observe(layout);
  new ResizeObserver(fitScreen).observe(viewport);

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

  window.V86_PCPage = { frames: 0, call, library };
})();
