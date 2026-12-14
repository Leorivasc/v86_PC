/* global __dirname, console */
const assert = require("node:assert/strict");
const path = require("node:path");
const builder = require(path.join(__dirname, "..", "..", "web", "js", "core", "floppy_image.js"));
// These tests read sectors of a 720 KB floppy. New floppies are 1.44 MB (tested below).
const image = Object.assign({}, builder, { createFloppy: (options) => builder.createFloppy(Object.assign({ kb: 720 }, options)) });

// A blank floppy is a valid 720K FAT12 volume.
const blank = image.createFloppy({ label: "V86_PC" });
assert.equal(blank.length, 720 * 1024);
const blankReport = image.verify(blank);
assert.equal(blankReport.valid, true, blankReport.errors.join("; "));
assert.equal(blankReport.filesystemKnown, true);
assert.equal(blankReport.label, "V86_PC");
assert.equal(blankReport.checkedFiles, 0);

// Files: long ones span several clusters; names become 8.3.
const big = new Uint8Array(5000).map(function (_, i) { return i & 255; });
const withFiles = image.createFloppy({ files: [
  { name: "My Game v2.prg", data: big },
  { name: "readme.txt", data: new Uint8Array([65, 66]) },
  { name: "empty.dat", data: new Uint8Array(0) },
] });
const report = image.verify(withFiles);
assert.equal(report.valid, true, report.errors.join("; "));
assert.deepEqual(report.files.map(function (f) { return f.path + ":" + f.size; }),
  ["MYGAMEV2.PRG:5000", "README.TXT:2", "EMPTY.DAT:0"]);

// Corruption is detected.
const broken = new Uint8Array(withFiles);
broken[512 + 3] = 0x02; broken[512 + 4] = 0x00;        // cluster 2 points to cluster 2
const brokenReport = image.verify(broken);
assert.equal(brokenReport.valid, false);
assert.ok(brokenReport.errors.some(function (e) { return /loops/.test(e); }));

// Not a file system, wrong sizes.
assert.equal(image.verify(new Uint8Array([1, 2, 3])).valid, false);
const zeros = image.verify(new Uint8Array(720 * 1024));
assert.equal(zeros.valid, false);
assert.equal(zeros.filesystemKnown, false);

// Too much data is refused.
assert.throws(function () {
  image.createFloppy({ files: [{ name: "big.bin", data: new Uint8Array(800 * 1024) }] });
}, /do not fit/);
// The reader lists what the builder wrote (and folders, through the FAT chain).
const volume = image.openVolume(withFiles);
assert.equal(volume.list(0).map(function (e) { return e.name + ":" + e.size; }).join(","), "MYGAMEV2.PRG:5000,README.TXT:2,EMPTY.DAT:0");
const entry = volume.list(0)[0];
assert.deepEqual(Array.from(volume.read(entry)), Array.from(big), "a multi-cluster file reads back exactly");
assert.equal(Buffer.from(volume.read(volume.list(0)[1])).toString(), "AB");
assert.equal(volume.read(volume.list(0)[2]).length, 0);
assert.equal(image.openVolume(blank).label, "V86_PC");
assert.equal(image.openVolume(new Uint8Array(1024)), null);

// The names of other floppy image types become .img.
assert.equal(image.toLibraryFile("GAME.IMA", new Uint8Array([1])).name, "GAME.img");
assert.equal(image.toLibraryFile("a.img", new Uint8Array([1])).name, "a.img");
// A new floppy is 1.44 MB, FAT12, with a boot sector that says it cannot boot.
const fresh = builder.createFloppy({ label: "NEW", files: [{ name: "A.TXT", data: new Uint8Array(2000).fill(1) }] });
assert.equal(fresh.length, 1474560);
assert.deepEqual([fresh[21], fresh[24], fresh[510], fresh[511]], [0xf0, 18, 0x55, 0xaa]);
assert.equal(builder.verify(fresh).valid, true);
assert.equal(builder.openVolume(fresh).list(0)[0].size, 2000);
assert.throws(function () { builder.createFloppy({ kb: 360 }); }, /720 or 1440/);
// Folders: "DIR/SUB/FILE" paths build a tree; a folder can span several clusters.
const many = [];
for (let i = 0; i < 40; i++) many.push({ name: "BIG/F" + i + ".TXT", data: new Uint8Array([i]) });
const tree = image.createFloppy({ label: "TREE", files: many.concat([
  { name: "GAME/DATA/LEVEL1.DAT", data: new Uint8Array(3000).fill(7) },
  { name: "GAME/RUN.PRG", data: new Uint8Array([1, 2]) },
  { name: "LONGNAME1.TXT", data: new Uint8Array([1]) },
  { name: "LONGNAME2.TXT", data: new Uint8Array([2]) },
]) });
const treeReport = image.verify(tree);
assert.equal(treeReport.valid, true, treeReport.errors.join("; "));
assert.equal(treeReport.files.length, 40 + 4);
assert.ok(treeReport.files.some(function (f) { return f.path === "GAME/DATA/LEVEL1.DAT" && f.size === 3000; }));
const tv = image.openVolume(tree);
const rootNames = tv.list(0).map(function (e) { return e.name + (e.isDir ? "/" : ""); }).sort();
assert.deepEqual(rootNames, ["BIG/", "GAME/", "LONGNAME.TXT", "LONGNA~2.TXT"]);
const game = tv.list(0).find(function (e) { return e.name === "GAME"; });
const data = tv.list(game.cluster).find(function (e) { return e.name === "DATA"; });
assert.deepEqual(Array.from(tv.read(tv.list(data.cluster)[0])), Array.from(new Uint8Array(3000).fill(7)));
assert.equal(tv.list(tv.list(0).find(function (e) { return e.name === "BIG"; }).cluster).length, 40, "a folder spans two clusters");
assert.throws(function () { image.createFloppy({ files: [{ name: "x", data: new Uint8Array(0) }, { name: "", data: new Uint8Array(0) }] }); }, /needs a name/);
console.log("floppy_image.test.js passed");
