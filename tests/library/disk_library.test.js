"use strict";
// The disk library with its memory store (the page uses IndexedDB: see the browser tests).

const assert = require("node:assert/strict");
const Library = require("../../web/js/core/disk_library.js");

const tests = [];
const test = (name, run) => tests.push({ name, run });
const C = Library.CHUNK_BYTES;
const pattern = (size) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + 3) & 0xff);
const create = () => Library.create({ store: Library.memoryStore(), now: () => 1000 });
const read = async (library, id) => new Uint8Array(await library.read(id));

test("an added image is read back byte for byte", async () => {
  const library = create(), bytes = pattern(C * 2 + 100);
  const entry = await library.add("hdd", "c.img", bytes);
  assert.deepEqual([entry.name, entry.kind, entry.size, entry.savedAt], ["c.img", "hdd", C * 2 + 100, 1000]);
  assert.deepEqual(await read(library, entry.id), bytes);
  assert.deepEqual(new Uint8Array(await (await library.blob(entry.id)).arrayBuffer()), bytes);
});

test("a Blob, such as a chosen file, can be added", async () => {
  const library = create(), bytes = pattern(C + 1);
  const entry = await library.add("cdrom", "a.iso", new Blob([bytes]));
  assert.deepEqual(await read(library, entry.id), bytes);
});

test("a blank disk reads as zeros and stores no chunks", async () => {
  const store = Library.memoryStore(), library = Library.create({ store });
  const entry = await library.createBlank("new.img", 4 * C);
  assert.equal(entry.kind, "hdd");
  assert.equal(store.chunkCount(), 0);
  assert.deepEqual(await read(library, entry.id), new Uint8Array(4 * C));
  assert.equal((await library.blob(entry.id)).size, 4 * C);
});

test("only the changed chunks are written", async () => {
  const store = Library.memoryStore(), library = Library.create({ store });
  const entry = await library.createBlank("d.img", 3 * C + 512);
  const disk = new Uint8Array(3 * C + 512);
  disk[C] = 1;
  disk[3 * C + 511] = 2;
  await library.writeChunks(entry.id, disk, [1, 3]);
  assert.equal(store.chunkCount(), 2);
  assert.deepEqual(await read(library, entry.id), disk);
});

test("a taken name gets a number", async () => {
  const library = create();
  await library.add("floppy", "boot.img", pattern(10));
  assert.equal((await library.add("floppy", "boot.img", pattern(10))).name, "boot (2).img");
  assert.equal((await library.add("floppy", "boot.img", pattern(10))).name, "boot (3).img");
});

test("a duplicate keeps its own contents", async () => {
  const library = create();
  const entry = await library.add("hdd", "w.img", pattern(C + 10));
  const copy = await library.duplicate(entry.id);
  assert.equal(copy.name, "w (2).img");
  await library.writeChunks(entry.id, new Uint8Array(C + 10), [0, 1]);
  assert.deepEqual(await read(library, copy.id), pattern(C + 10));
});

test("rename needs a name and keeps names unique", async () => {
  const library = create();
  const a = await library.add("hdd", "a.img", pattern(1)), b = await library.add("hdd", "b.img", pattern(1));
  assert.equal((await library.rename(b.id, " a.img ")).name, "a (2).img");
  assert.equal((await library.rename(a.id, "a.img")).name, "a.img");
  await assert.rejects(library.rename(a.id, "  "), /needs a name/);
});

test("the drives remember their disks, and a disk in a drive is not deleted", async () => {
  const store = Library.memoryStore(), library = Library.create({ store });
  const disk = await library.add("hdd", "a.img", pattern(C));
  await library.mount("hdd", disk.id);
  assert.deepEqual(await Library.create({ store }).mounts(), { floppy: null, hdd: disk.id, cdrom: null });
  await assert.rejects(library.remove(disk.id), /out of the drive/);
  await library.mount("hdd", null);
  await library.remove(disk.id);
  assert.deepEqual(await library.list(), []);
  assert.equal(store.chunkCount(), 0);
});

test("a disk goes only into its own kind of drive", async () => {
  const library = create();
  const floppy = await library.add("floppy", "f.img", pattern(1));
  await assert.rejects(library.mount("hdd", floppy.id), /is not a hdd disk/);
  await assert.rejects(library.mount("tape", floppy.id), /Unknown drive/);
  await assert.rejects(library.mount("floppy", "nothing"), /No such disk/);
});

test("empty images, unknown kinds and blank disks above 1 GB are refused", async () => {
  const library = create();
  await assert.rejects(library.add("floppy", "e.img", new Uint8Array(0)), /empty/);
  await assert.rejects(library.add("tape", "t", pattern(1)), /Unknown kind/);
  await assert.rejects(library.createBlank("x.img", Library.MAX_BLANK_BYTES + 512), /at most 1 GB/);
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
