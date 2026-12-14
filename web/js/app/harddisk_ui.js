// Hard-disk panel: the disks in the hard-disk library (js/core/hd_library.js), the two
// units (C: and D:), new empty disks, uploads and downloads.
//   - The PC only looks for hard disks when it boots, so mounting or unmounting while it
//     runs waits for a restart, and a dialog offers to restart now.
//   - The worker saves what the PC writes into the library.
//   - While remote sync is connected, a disk can be uploaded to the server's harddisks/
//     folder and brought back from it, by hand only (js/app/hd_remote.js).
(function () {
  "use strict";

  function formatSize(bytes) {
    return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) ? 1 : 0) + " MB" : Math.round(bytes / 1024) + " KB";
  }

  function download(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function formatDate(ms) { return ms ? new Date(ms).toLocaleString() : "date unknown"; }

  // options: { app: { isRunning(), loaded() ([idInC, idInD] that the PC holds), save(),
  //                   restart(), onChange(fn), onActivity(fn) }, library, panel,
  //            remote (optional: { getClient(), onChange(fn) } from V86_PCRemoteSyncUI) }
  function init(options) {
    const app = options.app, library = options.library, panel = options.panel;
    const remote = options.remote || null;
    const q = function (sel) { return panel.querySelector(sel); };
    const statusEl = q(".hd-status");
    const listEl = q(".hd-list");
    const sizeSelect = q(".hd-size");
    const nameInput = q(".hd-new-name");
    const uploadInput = q(".hd-upload-input");
    const dialog = q(".hd-restart-dialog");
    const dialogText = q(".hd-restart-text");
    const fromServerBtn = q(".hd-from-server");
    const serverDialog = q(".hd-server-dialog");
    const serverList = q(".hd-server-list");
    const NOT_CONNECTED = "Connect remote sync in the floppy library first.";
    function client() { return remote ? remote.getClient() : null; }
    const units = [0, 1].map(function (u) {
      const card = q('.hd-unit[data-unit="' + u + '"]');
      return { name: card.querySelector(".hd-unit-name"), meta: card.querySelector(".hd-unit-meta"), unmount: card.querySelector(".hd-unmount") };
    });

    let disks = [];                 // library list
    let mounts = [null, null];      // what the library remembers for each unit
    let busy = false;

    function setStatus(text, kind) {
      statusEl.textContent = text;
      statusEl.className = "hd-status snapshot-status" + (kind ? " " + kind : "");
    }

    function nameOf(id) {
      const d = disks.find(function (x) { return x.id === id; });
      return d ? d.name : null;
    }

    function render() {
      const connected = !!client();
      fromServerBtn.disabled = busy || !connected;
      fromServerBtn.title = connected ? "Bring a hard disk back from the server (folder harddisks/)." : NOT_CONNECTED;
      const loaded = app.isRunning() ? app.loaded() : null;
      [0, 1].forEach(function (u) {
        const inPC = loaded ? loaded[u] : mounts[u];
        const disk = disks.find(function (d) { return d.id === inPC; });
        const next = loaded && mounts[u] !== loaded[u];
        const parts = [];
        if (disk) parts.push(formatSize(disk.size));
        if (next) parts.push(mounts[u] ? (disk ? "replaced by " : "") + nameOf(mounts[u]) + " after a restart" : "removed after a restart");
        units[u].name.textContent = disk ? disk.name : next ? "Empty (for now)" : "Empty";
        units[u].name.classList.toggle("is-empty", !disk);
        units[u].meta.textContent = parts.length ? parts.join("; ") : u === 1 && !mounts[0] ? "Mount a disk in C: first." : "No disk.";
        units[u].unmount.disabled = busy || !mounts[u] || (u === 0 && !!mounts[1]);
        units[u].unmount.title = u === 0 && mounts[1] ? "Unmount D: first." : "Unmount the disk in " + "CD"[u] + ":";
      });

      listEl.textContent = "";
      if (!disks.length) {
        const empty = document.createElement("li");
        empty.className = "hd-list-empty";
        empty.textContent = "No hard disks yet. Create a blank one or upload an image.";
        listEl.appendChild(empty);
      }
      disks.forEach(function (d) {
        const unit = mounts.indexOf(d.id);
        const li = document.createElement("li");
        li.className = "hd-item";
        li.dataset.id = d.id;
        const label = document.createElement("span");
        label.className = "hd-item-name";
        label.textContent = d.name;
        const meta = document.createElement("span");
        meta.className = "hd-item-meta";
        meta.textContent = formatSize(d.size) + (unit >= 0 ? "  |  in " + "CD"[unit] + ":" : "");
        li.appendChild(label);
        li.appendChild(meta);
        const actions = document.createElement("span");
        actions.className = "hd-item-actions";
        function button(cls, text, title, disabled, handler) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "snapshot-btn " + cls;
          b.textContent = text;
          b.title = title;
          b.disabled = busy || disabled;
          b.addEventListener("click", handler);
          actions.appendChild(b);
        }
        button("hd-mount-c", "C:", "Mount in C:", unit >= 0, function () { mount(0, d.id); });
        button("hd-mount-d", "D:", mounts[0] ? "Mount in D:" : "Mount a disk in C: first", unit >= 0 || !mounts[0], function () { mount(1, d.id); });
        button("hd-download", "Download", "Download the image", false, function () { downloadDisk(d.id); });
        button("hd-to-server", "To server", connected ? "Upload this disk to the server (folder harddisks/)" : NOT_CONNECTED,
          !connected, function () { toServer(d.id); });
        button("hd-delete", "Delete", unit >= 0 ? "Unmount it first" : "Delete this hard disk", unit >= 0, function () { removeDisk(d.id); });
        li.appendChild(actions);
        listEl.appendChild(li);
      });
    }

    async function reload() {
      disks = await library.list();
      mounts = await library.getMounts();
      render();
    }

    function guarded(label, work) {
      if (busy) return Promise.resolve();
      busy = true;
      setStatus(label, "busy");
      render();
      return Promise.resolve().then(work).catch(function (err) {
        setStatus(err && err.message ? err.message : String(err), "error");
      }).finally(function () { busy = false; reload().catch(function () { render(); }); });
    }

    // ---- restart dialog ----

    function askRestart(text) {
      dialogText.textContent = text + " Hard disks are only seen when the PC starts.";
      if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    function closeDialog() { if (typeof dialog.close === "function") dialog.close(); else dialog.removeAttribute("open"); }
    q(".hd-restart-now").addEventListener("click", function () {
      closeDialog();
      guarded("Restarting the PC...", async function () {
        await app.restart();
        setStatus("The PC restarted with the new hard disks.", "success");
      });
    });
    q(".hd-restart-later").addEventListener("click", function () {
      closeDialog();
      setStatus("The change waits until you turn the PC off and on.", "");
    });

    // ---- activity LEDs ----
    // Each event lights the unit's LED (green = read, red = write); it blinks until the last
    // event is LED_HOLD_MS old. Only the LED's class changes: it lives in the static markup,
    // so render() never rebuilds it and the blink animation is not restarted (finding 29).
    const LED_HOLD_MS = 900;
    const leds = [0, 1].map(function (u) { return q('.hd-led[data-unit="' + u + '"]'); });
    const ledState = [null, null], ledTimers = [null, null];
    function paintLed(unit) {
      const s = ledState[unit], led = leds[unit];
      if (!led) return;
      led.className = "disklib-mounted-activity hd-led" + (s ? " active disklib-activity-" + s : "");
      led.title = s === "write" ? "Writing" : s === "read" ? "Reading" : "No activity";
      led.setAttribute("aria-label", led.title);
    }
    if (typeof app.onActivity === "function") {
      app.onActivity(function (activity) {
        const unit = activity && activity.unit;
        if (unit !== 0 && unit !== 1) return;
        const next = activity.operation === "write" ? "write" : "read";
        const changed = ledState[unit] !== next;
        ledState[unit] = next;
        clearTimeout(ledTimers[unit]);
        ledTimers[unit] = setTimeout(function () { ledState[unit] = null; paintLed(unit); }, LED_HOLD_MS);
        if (changed) paintLed(unit);
      });
    }

    app.onChange(function () { render(); });

    // ---- actions ----

    async function change(unit, id) {
      await library.setMount(unit, id);
      const name = id ? nameOf(id) : null;
      const drive = "CD"[unit] + ":";
      if (app.isRunning()) {
        setStatus(name ? name + " goes into " + drive + " at the next start." : drive + " will be empty after the next start.", "");
        askRestart(name ? name + " will be in " + drive + " when the PC starts again." : drive + " will be empty when the PC starts again.");
      } else {
        setStatus(name ? name + " is in " + drive + "." : drive + " is empty.", "success");
      }
    }

    function mount(unit, id) { return guarded("Mounting...", function () { return change(unit, id); }); }
    function unmount(unit) { return guarded("Unmounting...", function () { return change(unit, null); }); }

    function downloadDisk(id) {
      return guarded("Preparing the download...", async function () {
        await app.save();
        download(await library.blob(id), nameOf(id));
        setStatus("Downloaded " + nameOf(id) + ".", "success");
      });
    }

    // ---- the server (by hand only) ----

    function toServer(id) {
      return guarded("Uploading to the server...", async function () {
        const remoteClient = client();
        if (!remoteClient) throw new Error(NOT_CONNECTED);
        await app.save();
        const rec = { name: nameOf(id), bytes: new Uint8Array(await library.read(id)) };
        const result = await V86_PCHardDiskRemote.upload(remoteClient, rec.name, rec.bytes, {
          confirmOverwrite: function (info) {
            return window.confirm("The server already has " + info.name + " (" + formatSize(info.size) + ", " +
              formatDate(info.lastModified) + ").\n\nReplace it with the disk in this library?");
          },
        });
        if (result.status === "canceled") setStatus("Not uploaded: the server keeps its " + rec.name + ".", "");
        else setStatus((result.status === "replaced" ? "Replaced " : "Uploaded ") + rec.name + " on the server.", "success");
      });
    }

    function closeServerDialog() {
      if (typeof serverDialog.close === "function") serverDialog.close(); else serverDialog.removeAttribute("open");
    }

    function showServerList(entries) {
      serverList.textContent = "";
      if (!entries.length) {
        const empty = document.createElement("li");
        empty.className = "hd-list-empty";
        empty.textContent = "No hard disks on the server yet. Upload one with To server.";
        serverList.appendChild(empty);
      }
      entries.forEach(function (entry) {
        const li = document.createElement("li");
        li.className = "hd-server-item";
        const label = document.createElement("span");
        label.className = "hd-item-name";
        label.textContent = entry.name;
        const meta = document.createElement("span");
        meta.className = "hd-item-meta";
        meta.textContent = formatSize(entry.size) + "  |  " + formatDate(entry.lastModified);
        const add = document.createElement("button");
        add.type = "button";
        add.className = "snapshot-btn hd-server-add";
        add.textContent = "Add to library";
        add.title = "Copy " + entry.name + " into the hard-disk library";
        add.addEventListener("click", function () { closeServerDialog(); fromServer(entry.name); });
        const actions = document.createElement("span");
        actions.className = "hd-item-actions";
        actions.appendChild(add);
        li.appendChild(label);
        li.appendChild(meta);
        li.appendChild(actions);
        serverList.appendChild(li);
      });
      if (typeof serverDialog.showModal === "function" && !serverDialog.open) serverDialog.showModal();
      else serverDialog.setAttribute("open", "");
    }

    function openServer() {
      return guarded("Listing the server...", async function () {
        const remoteClient = client();
        if (!remoteClient) throw new Error(NOT_CONNECTED);
        const entries = await V86_PCHardDiskRemote.list(remoteClient);
        showServerList(entries);
        setStatus(entries.length + " hard disk(s) on the server.", "");
      });
    }

    function fromServer(name) {
      return guarded("Downloading " + name + " from the server...", async function () {
        const remoteClient = client();
        if (!remoteClient) throw new Error(NOT_CONNECTED);
        const bytes = await V86_PCHardDiskRemote.download(remoteClient, name);
        const added = await library.add(name, bytes);
        setStatus("Added " + added.name + " from the server.", "success");
      });
    }

    fromServerBtn.addEventListener("click", openServer);
    q(".hd-server-close").addEventListener("click", closeServerDialog);
    if (remote) remote.onChange(render);

    function removeDisk(id) {
      return guarded("Deleting...", async function () {
        const name = nameOf(id);
        await library.remove(id);
        setStatus("Deleted " + name + ".", "success");
      });
    }

    units.forEach(function (unit, u) { unit.unmount.addEventListener("click", function () { unmount(u); }); });

    q(".hd-create").addEventListener("click", function () {
      guarded("Creating a blank disk...", async function () {
        const sizeMB = Number(sizeSelect.value);
        const name = (nameInput.value || "").trim() || "Hard disk.img";
        const added = await library.createBlank(name, sizeMB * 1024 * 1024);
        setStatus("Created " + added.name + " (" + sizeMB + " MB, empty: use fdisk and format in the PC).", "success");
      });
    });
    q(".hd-upload").addEventListener("click", function () { uploadInput.click(); });
    uploadInput.addEventListener("change", function () {
      const file = uploadInput.files && uploadInput.files[0];
      uploadInput.value = "";
      if (!file) return;
      guarded("Adding " + file.name + "...", async function () {
        const added = await library.add(file.name, file);
        setStatus("Added " + added.name + ".", "success");
      });
    });

    reload().catch(function (err) { setStatus("The hard-disk library is unavailable: " + err.message, "error"); });
    return { refresh: reload, mount: mount, unmount: unmount };
  }

  window.V86_PCHardDiskUI = { init: init };
})();
