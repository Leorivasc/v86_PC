// Hard disks (C: and D:) for the Neon Deck page, without DOM. The same rules as the
// hard-disk panel of classic.html (js/app/harddisk_ui.js), whose logic is repeated here
// because that module builds its own HTML:
//   - the library remembers the disk of each unit; the PC gets them when it starts;
//   - the PC only sees its hard disks when it starts, so a mount or an unmount on a
//     running PC waits for a restart, and the deck offers to restart now;
//   - D: needs a disk in C:; the library (js/core/hd_library.js, setMount) refuses the
//     other cases;
//   - the worker writes the PC's changes into the library itself; a download asks it to
//     save first;
//   - a new disk is empty: fdisk and format make it usable in the PC.
// Not here: the server copies (harddisks/ folder of remote sync). classic.html has them.
// The HARD DISKS panel (deck_panels.js) reads getView() and calls the actions.
(function () {
  "use strict";

  const LED_HOLD_MS = 900;
  const UNIT_LETTERS = ["C", "D"];
  const SIZES_MB = [64, 256, 512, 1024];
  const DEFAULT_MB = 512;

  let host = null;                // the machine (see attach)
  let library = null;
  let log = function () {};
  let confirmFn = function () { return Promise.resolve(false); };

  let disks = [];                 // library list
  let mounts = [null, null];      // what the library remembers for each unit
  let busy = "";
  let status = "";
  const activity = [null, null];  // { write, until } per unit

  function unitName(unit) {
    return UNIT_LETTERS[unit] + ":";
  }

  function errorText(err) {
    return err && err.message ? err.message : String(err);
  }

  function setStatus(text, level) {
    status = text || "";
    if (text) log("HARD DISK", text, level);
  }

  function nameOf(id) {
    const disk = disks.find(function (d) { return d.id === id; });
    return disk ? disk.name : "";
  }

  async function reload() {
    disks = await library.list();
    mounts = await library.getMounts();
  }

  function task(label, work) {
    if (busy || !library) return Promise.resolve();
    busy = label;
    status = label + "...";
    return Promise.resolve().then(work).catch(function (err) {
      setStatus(errorText(err), "error");
    }).finally(function () {
      busy = "";
      return reload().catch(function () { /* the list stays as it was */ });
    });
  }

  async function askRestart(text) {
    const ok = await Promise.resolve(confirmFn("RESTART", text + " The PC sees its hard disks when it starts. Restart now?"));
    if (!ok) {
      setStatus("The change waits for the next start of the PC.");
      return;
    }
    await host.restart();
    setStatus("The PC restarted with the new hard disks.");
  }

  // ---- actions ----

  async function change(unit, id) {
    await library.setMount(unit, id);
    await reload();
    const name = id ? nameOf(id) : "";
    if (host.isRunning()) {
      setStatus(name ? name + " goes into " + unitName(unit) + " at the next start." : unitName(unit) + " will be empty after the next start.");
      await askRestart(name ? name + " will be in " + unitName(unit) + " when the PC starts again." : unitName(unit) + " will be empty when the PC starts again.");
    } else {
      setStatus(name ? name + " is in " + unitName(unit) + "." : unitName(unit) + " is empty.");
    }
  }

  function mount(unit, id) {
    return task("MOUNTING", function () { return change(unit, id); });
  }

  function unmount(unit) {
    return task("UNMOUNTING", function () { return change(unit, null); });
  }

  function create(name, sizeMB) {
    return task("CREATING", async function () {
      const size = SIZES_MB.indexOf(Number(sizeMB)) >= 0 ? Number(sizeMB) : DEFAULT_MB;
      const added = await library.createBlank(String(name || "").trim() || "Hard disk.img", size * 1024 * 1024);
      setStatus("Created " + added.name + " (" + size + " MB, empty: use fdisk and format in the PC).");
    });
  }

  // source: a Uint8Array or a File (a Blob: a large image is not read in one piece).
  function addImage(name, source) {
    return task("ADDING", async function () {
      const added = await library.add(name, source);
      setStatus("Added " + added.name + ".");
    });
  }

  async function upload() {
    const files = await host.pickFiles("", false);
    if (!files.length) return;
    await addImage(files[0].name, files[0]);
  }

  function download(id) {
    return task("DOWNLOADING", async function () {
      if (host.isRunning()) await host.save();
      host.downloadBytes(await library.blob(id), nameOf(id));
      setStatus("Downloaded " + nameOf(id) + ".");
    });
  }

  function remove(id) {
    return task("DELETING", async function () {
      const name = nameOf(id);
      await library.remove(id);
      setStatus("Deleted " + (name || "the disk") + ".");
    });
  }

  // ---- the view for the panel ----

  function getActivity(unit) {
    const a = activity[unit];
    if (!a || a.until < performance.now()) return null;
    return a.write ? "write" : "read";
  }

  // { disks: [{ id, name, size, unit }], units: [{ letter, name, size, remembered, pending }],
  //   busy, status }. name is the disk the PC holds (the remembered one while the PC is
  // off); pending tells what the next start changes.
  function getView() {
    const loaded = host && host.isRunning() ? host.loaded() : null;
    return {
      disks: disks.map(function (d) {
        return { id: d.id, name: d.name, size: d.size, unit: mounts.indexOf(d.id) };
      }),
      units: [0, 1].map(function (u) {
        const inPC = loaded ? loaded[u] : mounts[u];
        const disk = disks.find(function (d) { return d.id === inPC; });
        const next = !!loaded && mounts[u] !== loaded[u];
        return {
          letter: UNIT_LETTERS[u],
          name: disk ? disk.name : "",
          size: disk ? disk.size : 0,
          remembered: !!mounts[u],
          pending: next ? (mounts[u] ? "mount " + nameOf(mounts[u]) : "unmount") : "",
        };
      }),
      busy: busy,
      status: status,
    };
  }

  // options: { library, log, confirm, pickFiles, downloadBytes, isRunning(), loaded()
  //   ([idInC, idInD] that the running PC holds), save(), restart(), onActivity(fn) }
  function attach(options) {
    host = options;
    library = options.library;
    log = options.log || log;
    confirmFn = options.confirm || confirmFn;
    options.onActivity(function (event) {
      const unit = event && event.unit;
      if (unit !== 0 && unit !== 1) return;
      activity[unit] = { write: event.operation === "write", until: performance.now() + LED_HOLD_MS };
    });
    reload().catch(function (err) { setStatus("The hard-disk library is unavailable: " + errorText(err), "error"); });
  }

  window.V86_PCDeckHardDisks = {
    UNIT_LETTERS: UNIT_LETTERS.slice(),
    SIZES_MB: SIZES_MB.slice(),
    DEFAULT_MB: DEFAULT_MB,
    attach: attach,
    reload: reload,
    getView: getView,
    getActivity: getActivity,
    mount: mount,
    unmount: unmount,
    create: create,
    addImage: addImage,
    upload: upload,
    download: download,
    remove: remove,
  };
})();
