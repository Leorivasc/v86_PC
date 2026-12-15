// The user's hard disks, kept in IndexedDB. The page and the worker both use this file.
// Unlike the floppy library there are no revisions, folders or trash: one copy per disk,
// overwritten while the PC runs. It also remembers which disk is in C: (unit 0) and in
// D: (unit 1).
//
// An entry is { id, name, size, savedAt }. The bytes are stored in chunks of CHUNK_BYTES,
// and a chunk that is not stored is all zeros: a running PC saves only what it wrote, and
// a new empty disk takes no space. Disks of up to 1 GB work this way.
(function (root) {
  "use strict";

  const CHUNK_BYTES = 256 * 1024;
  const MAX_BYTES = 1024 * 1024 * 1024;
  const DRIVES = ["C:", "D:"];

  const fail = (code, message) => Object.assign(new Error(message), { code });
  const chunkCountOf = (size) => Math.ceil(size / CHUNK_BYTES);

  // ---- stores ----

  function memoryStore() {
    const entries = new Map(), chunks = new Map(), state = new Map();
    return {
      async all() { return Array.from(entries.values(), (e) => Object.assign({}, e)); },
      async get(id) { return entries.has(id) ? Object.assign({}, entries.get(id)) : null; },
      // Writes the entry and these chunks ([index, bytes]) in one step.
      async put(entry, list) {
        entries.set(entry.id, Object.assign({}, entry));
        if (!chunks.has(entry.id)) chunks.set(entry.id, new Map());
        for (const [index, bytes] of list || []) chunks.get(entry.id).set(index, bytes);
      },
      async remove(id) { entries.delete(id); chunks.delete(id); },
      // In one step: the entry, with the chunks of "from" and no others.
      async copy(from, entry) {
        entries.set(entry.id, Object.assign({}, entry));
        chunks.set(entry.id, new Map(chunks.get(from)));
      },
      async eachChunk(id, visit) { for (const [index, bytes] of chunks.get(id) || []) visit(index, bytes); },
      async getState(key) { return state.get(key); },
      async setState(key, value) { state.set(key, value); },
      chunkCount() { let n = 0; for (const c of chunks.values()) n += c.size; return n; },
    };
  }

  function indexedStore(name) {
    let opened = null;
    const open = () => opened || (opened = new Promise((resolve, reject) => {
      const request = root.indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("entries", { keyPath: "id" });
        request.result.createObjectStore("chunks");
        request.result.createObjectStore("state");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
    // Runs "action" in one transaction and resolves when it is committed.
    async function run(stores, mode, action) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        const request = action(tx);
        tx.oncomplete = () => resolve(request && request.result);
        tx.onabort = tx.onerror = () => reject(tx.error || new Error("The hard-disk library could not be written."));
      });
    }
    const range = (id) => root.IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
    return {
      all: () => run("entries", "readonly", (tx) => tx.objectStore("entries").getAll()),
      get: (id) => run("entries", "readonly", (tx) => tx.objectStore("entries").get(id)).then((e) => e || null),
      put: (entry, list) => run(["entries", "chunks"], "readwrite", (tx) => {
        tx.objectStore("entries").put(entry);
        for (const [index, bytes] of list || []) tx.objectStore("chunks").put(bytes, [entry.id, index]);
      }),
      remove: (id) => run(["entries", "chunks"], "readwrite", (tx) => {
        tx.objectStore("entries").delete(id);
        tx.objectStore("chunks").delete(range(id));
      }),
      copy: (from, entry) => run(["entries", "chunks"], "readwrite", (tx) => {
        const chunks = tx.objectStore("chunks");
        tx.objectStore("entries").put(entry);
        chunks.delete(range(entry.id));
        chunks.openCursor(range(from)).onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor) return;
          chunks.put(cursor.value, [entry.id, cursor.key[1]]);
          cursor.continue();
        };
      }),
      eachChunk: (id, visit) => run("chunks", "readonly", (tx) => {
        tx.objectStore("chunks").openCursor(range(id)).onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor) return;
          visit(cursor.key[1], cursor.value);
          cursor.continue();
        };
      }),
      getState: (key) => run("state", "readonly", (tx) => tx.objectStore("state").get(key)),
      setState: (key, value) => run("state", "readwrite", (tx) => tx.objectStore("state").put(value, key)),
    };
  }

  // ---- library ----

  function create(options) {
    const store = options.store;
    const now = options.now || Date.now;
    let serial = 0;
    const newId = () => "hd-" + now().toString(36) + "-" + (serial++).toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const meta = (e) => ({ id: e.id, name: e.name, size: e.size, savedAt: e.savedAt });

    async function entryOf(id) {
      const entry = await store.get(id);
      if (!entry) throw fail("not_found", "No such hard disk.");
      return entry;
    }

    // Entries that an import left unfinished are not shown, and the copies of the snapshot.
    async function list() {
      const entries = await store.all();
      return entries.filter((e) => !e.incomplete && !e.snapshot).map(meta).sort((a, b) => a.name.localeCompare(b.name));
    }

    // "disk.img" -> "disk (2).img", "disk (3).img", ... until it is free.
    async function freeName(wanted, except) {
      const name = String(wanted || "").trim();
      if (!name) throw fail("bad_name", "A hard disk needs a name.");
      const taken = new Set((await store.all()).filter((e) => e.id !== except && !e.snapshot).map((e) => e.name));
      const dot = name.lastIndexOf(".");
      const base = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : "";
      let candidate = name;
      for (let n = 2; taken.has(candidate); n++) candidate = base + " (" + n + ")" + extension;
      return candidate;
    }

    function checkSize(size) {
      if (!(size > 0) || size % 512 || size > MAX_BYTES) {
        throw fail("bad_image", "A hard-disk image is a multiple of 512 bytes, up to 1 GB.");
      }
    }

    async function newEntry(name, size) {
      checkSize(size);
      return { id: newId(), name: await freeName(name), size, savedAt: now() };
    }

    // The bytes of one chunk of a Uint8Array or a Blob, in a buffer of its own.
    async function piece(source, index) {
      const part = source.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
      return part.arrayBuffer ? new Uint8Array(await part.arrayBuffer()) : part;
    }

    // Adds an image (Uint8Array or Blob).
    async function add(name, source) {
      const size = source.size === undefined ? source.byteLength : source.size;
      const entry = await newEntry(name, size);
      try {
        // A few chunks at a time, so that a large disk is not in memory twice.
        const count = chunkCountOf(size);
        for (let first = 0; first < count; first += 16) {
          const batch = [];
          for (let i = first; i < Math.min(count, first + 16); i++) batch.push([i, await piece(source, i)]);
          await store.put(Object.assign({}, entry, { incomplete: first + 16 < count }), batch);
        }
      } catch (error) {
        await store.remove(entry.id).catch(() => {});
        throw error;
      }
      return meta(entry);
    }

    async function createBlank(name, size) {
      const entry = await newEntry(name, size);
      await store.put(entry, []);
      return meta(entry);
    }

    // Writes chunks of the whole image "bytes" (Uint8Array).
    async function writeChunks(id, bytes, indices) {
      const entry = await entryOf(id);
      const batch = indices.map((i) => [i, bytes.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES)]);
      entry.savedAt = now();
      await store.put(entry, batch);
    }

    async function read(id) {
      const entry = await entryOf(id);
      const buffer = new ArrayBuffer(entry.size), bytes = new Uint8Array(buffer);
      await store.eachChunk(id, (index, chunk) => bytes.set(chunk, index * CHUNK_BYTES));
      return buffer;
    }

    // The image as a Blob, to download it.
    async function blob(id) {
      const entry = await entryOf(id);
      const zeros = new Uint8Array(CHUNK_BYTES);
      const parts = Array.from({ length: chunkCountOf(entry.size) },
        (_, i) => zeros.subarray(0, Math.min(CHUNK_BYTES, entry.size - i * CHUNK_BYTES)));
      await store.eachChunk(id, (index, chunk) => { parts[index] = new Blob([chunk]); });
      return new Blob(parts);
    }

    async function rename(id, name) {
      const entry = await entryOf(id);
      entry.name = await freeName(name, id);
      await store.put(entry, []);
      return meta(entry);
    }

    // [idInC, idInD] (null = empty).
    async function getMounts() {
      return ((await store.getState("mounts")) || [null, null]).slice();
    }

    // Puts a disk in a unit (id) or empties it (null). D: needs a disk in C: (the PC
    // does not attach a second disk without a first one).
    async function setMount(unit, id) {
      if (unit !== 0 && unit !== 1) throw fail("bad_unit", "The unit must be C: (0) or D: (1).");
      const units = await getMounts();
      if (id === null || id === undefined) {
        if (unit === 0 && units[1]) throw fail("needs_c", "Unmount D: first.");
        units[unit] = null;
      } else {
        if (units[1 - unit] === id) throw fail("already_mounted", "This hard disk is already in " + DRIVES[1 - unit]);
        if (unit === 1 && !units[0]) throw fail("needs_c", "Mount a disk in C: first.");
        await entryOf(id);
        units[unit] = id;
      }
      await store.setState("mounts", units);
      return units;
    }

    // A mounted disk cannot be deleted: unmount it first.
    async function remove(id) {
      if ((await getMounts()).includes(id)) throw fail("mounted", "Unmount the hard disk before deleting it.");
      await store.remove(id);
    }

    // ---- the snapshot: one record, with a copy of the hard disks it needs ----

    // The record, or null.
    async function getSnapshot() {
      return (await store.getState("snapshot")) || null;
    }

    // Keeps "record" and the disks [idInC, idInD] (null = none) as they are now. The
    // snapshot that was there stays until the new one is complete.
    async function saveSnapshot(record, ids) {
      const disks = [], made = [];
      try {
        for (const id of ids) {
          if (!id) { disks.push(null); continue; }
          const { name, size } = await entryOf(id);
          const copy = newId();
          made.push(copy);
          await store.copy(id, { id: copy, name, size, savedAt: now(), snapshot: true });
          disks.push({ id, name, size, copy });
        }
        await store.setState("snapshot", Object.assign({}, record, { disks }));
      } catch (error) {
        for (const id of made) await store.remove(id).catch(() => {});
        throw error;
      }
      for (const entry of await store.all()) {
        if (entry.snapshot && !made.includes(entry.id)) await store.remove(entry.id);
      }
    }

    // Puts the disks of the snapshot back as they were, mounts them and gives the record.
    async function restoreSnapshot() {
      const record = await getSnapshot();
      if (!record) throw fail("no_snapshot", "There is no snapshot.");
      for (const disk of record.disks) {
        if (!disk) continue;
        const entry = await store.get(disk.id);
        if (!entry || entry.size !== disk.size) {
          throw fail("not_found", "The hard disk of the snapshot is not in the library: " + disk.name);
        }
      }
      for (const disk of record.disks) {
        if (disk) await store.copy(disk.copy, Object.assign(await store.get(disk.id), { savedAt: now() }));
      }
      await store.setState("mounts", record.disks.map((disk) => (disk ? disk.id : null)));
      return record;
    }

    return {
      list, add, createBlank, writeChunks, read, blob, rename, remove, getMounts, setMount,
      getSnapshot, saveSnapshot, restoreSnapshot,
    };
  }

  const api = { create, memoryStore, indexedStore, CHUNK_BYTES, MAX_BYTES, DRIVES };
  root.V86_PCHardDiskLibrary = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
