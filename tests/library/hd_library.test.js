"use strict";
// The hard-disk library with its memory store (the page uses IndexedDB: see the browser tests).

const assert = require("node:assert/strict");
const Library = require("../../web/js/core/hd_library.js");

const tests = [];
const test = (name, run) => tests.push({ name, run });
const C = Library.CHUNK_BYTES;
const pattern = (size) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + 3) & 0xff);
const create = (store) => Library.create({ store: store || Library.memoryStore(), now: () => 1000 });
const read = async (library, id) => new Uint8Array(await library.read(id));

async function withSnapshot() {
  const store = Library.memoryStore(), library = create(store);
  const disk = await library.add("c.img", pattern(2 * C));
  await library.setMount(0, disk.id);
  await library.saveSnapshot({ note: "one" }, [disk.id, null]);
  return { store, library, disk };
}

test("a snapshot keeps the disk of that moment, and restore brings it back", async () => {
  const { library, disk } = await withSnapshot();
  await library.writeChunks(disk.id, new Uint8Array(2 * C).fill(9), [0, 1]);

  const record = await library.restoreSnapshot();

  assert.equal(record.note, "one");
  assert.deepEqual(record.disks.map((d) => d && [d.id, d.name, d.size]), [[disk.id, "c.img", 2 * C], null]);
  assert.deepEqual(await read(library, disk.id), pattern(2 * C));
});

test("restore also clears what was written where the disk was empty", async () => {
  const library = create();
  const disk = await library.createBlank("new.img", 2 * C);
  await library.saveSnapshot({}, [disk.id, null]);
  await library.writeChunks(disk.id, new Uint8Array(2 * C).fill(1), [1]);
  await library.restoreSnapshot();
  assert.deepEqual(await read(library, disk.id), new Uint8Array(2 * C));
});

test("the copy of a snapshot is not a disk of the user, and the next snapshot replaces it", async () => {
  const { store, library, disk } = await withSnapshot();
  assert.deepEqual((await library.list()).map((e) => e.name), ["c.img"]);
  assert.equal(store.chunkCount(), 4);
  await library.saveSnapshot({ note: "two" }, [disk.id, null]);
  assert.equal(store.chunkCount(), 4);
  assert.equal((await library.getSnapshot()).note, "two");
});

test("restore mounts the disks of the snapshot again", async () => {
  const { library, disk } = await withSnapshot();
  await library.setMount(0, null);
  await library.restoreSnapshot();
  assert.deepEqual(await library.getMounts(), [disk.id, null]);
});

test("restore changes nothing when a disk of the snapshot was deleted, or there is none", async () => {
  await assert.rejects(create().restoreSnapshot(), { code: "no_snapshot" });
  const { library, disk } = await withSnapshot();
  await library.setMount(0, null);
  await library.remove(disk.id);
  await assert.rejects(library.restoreSnapshot(), { code: "not_found" });
  assert.deepEqual(await library.getMounts(), [null, null]);
});

test("an added image, also a Blob, is read back byte for byte", async () => {
  const library = create(), bytes = pattern(C * 2 + 512);
  const a = await library.add("c.img", bytes), b = await library.add("d.img", new Blob([bytes]));
  assert.deepEqual([a.name, a.size, a.savedAt], ["c.img", C * 2 + 512, 1000]);
  assert.deepEqual(await read(library, a.id), bytes);
  assert.deepEqual(await read(library, b.id), bytes);
  assert.deepEqual(new Uint8Array(await (await library.blob(a.id)).arrayBuffer()), bytes);
});

test("a blank disk reads as zeros and stores no chunks", async () => {
  const store = Library.memoryStore(), library = create(store);
  const entry = await library.createBlank("new.img", 4 * C);
  assert.equal(store.chunkCount(), 0);
  assert.deepEqual(await read(library, entry.id), new Uint8Array(4 * C));
});

test("only the changed chunks are written", async () => {
  const store = Library.memoryStore(), library = create(store);
  const entry = await library.createBlank("d.img", 3 * C + 512);
  const disk = new Uint8Array(3 * C + 512);
  disk[C] = 1;
  disk[3 * C + 511] = 2;
  await library.writeChunks(entry.id, disk, [1, 3]);
  assert.equal(store.chunkCount(), 2);
  assert.deepEqual(await read(library, entry.id), disk);
});

test("names stay unique, also after a rename", async () => {
  const library = create();
  const a = await library.add("a.img", pattern(512));
  assert.equal((await library.add("a.img", pattern(512))).name, "a (2).img");
  const b = await library.add("b.img", pattern(512));
  assert.equal((await library.rename(b.id, " a.img ")).name, "a (3).img");
  assert.equal((await library.rename(a.id, "a.img")).name, "a.img");
  await assert.rejects(library.rename(a.id, "  "), { code: "bad_name" });
});

test("sizes that are not sectors, or above 1 GB, are refused", async () => {
  const library = create();
  await assert.rejects(library.add("x.img", new Uint8Array(0)), { code: "bad_image" });
  await assert.rejects(library.add("x.img", new Uint8Array(1000)), { code: "bad_image" });
  await assert.rejects(library.createBlank("x.img", Library.MAX_BYTES + 512), { code: "bad_image" });
});

test("C: and D: are remembered, and D: needs a disk in C:", async () => {
  const store = Library.memoryStore(), library = create(store);
  const a = await library.add("a.img", pattern(512)), b = await library.add("b.img", pattern(512));
  await assert.rejects(library.setMount(1, b.id), { code: "needs_c" });
  await library.setMount(0, a.id);
  await assert.rejects(library.setMount(1, a.id), { code: "already_mounted" });
  await library.setMount(1, b.id);
  assert.deepEqual(await create(store).getMounts(), [a.id, b.id]);
  await assert.rejects(library.setMount(0, null), { code: "needs_c" });
  await assert.rejects(library.remove(a.id), { code: "mounted" });
  await library.setMount(1, null);
  await library.setMount(0, null);
  await library.remove(a.id);
  assert.deepEqual((await library.list()).map((e) => e.name), ["b.img"]);
  assert.equal(store.chunkCount(), 1);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.run(); console.log("ok - " + t.name); }
    catch (error) { failed++; console.log("FAIL - " + t.name + "\n" + (error.stack || error)); }
  }
  console.log("\n" + (tests.length - failed) + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
