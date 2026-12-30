"use strict";
// scripts/build-dist.sh: the static site in dist/. The script runs on a small copy of the
// project (fake core files, the real web/ folder) in a temporary directory, so the real
// build/out/ and dist/ are not touched and no compiler is needed. Needs bash.

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-dist-"));
process.on("exit", () => fs.rmSync(temp, { recursive: true, force: true }));

const CORE = ["v86_pc_core.js", "v86_pc_core.wasm", "seabios.bin", "vgabios.bin", "opl3.wasm"];
const LICENSES = {
  "third_party/v86/LICENSE": "v86.txt",
  "third_party/v86/LICENSE.MIT": "v86-MIT.txt",
  "third_party/nuked-opl3/LICENSE": "nuked-opl3-LGPL-2.1.txt",
  "third_party/v86/bios/COPYING.LESSER": "seabios-LGPL-3.txt",
};

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function copy(dir, name) {
  write(path.join(dir, name), fs.readFileSync(path.join(root, name)));
}

// A copy of what build-dist.sh reads, plus files that must never reach the site.
function project({ without } = {}) {
  const dir = fs.mkdtempSync(path.join(temp, "p-"));
  for (const name of ["scripts/build-dist.sh", "scripts/dist.htaccess", "COPYING", "NOTICE.md",
    ...Object.keys(LICENSES)]) copy(dir, name);
  fs.cpSync(path.join(root, "web"), path.join(dir, "web"), { recursive: true });
  for (const name of CORE) if (name !== without) write(path.join(dir, "build/out", name), "fake");
  write(path.join(dir, "roms/user/msdos.img"), "private");
  return dir;
}

function build(dir, env) {
  return spawnSync("bash", [path.join(dir, "scripts/build-dist.sh")],
    { env: Object.assign({ PATH: process.env.PATH }, env), encoding: "utf8" });
}

function files(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath || entry.path, entry.name)))
    .sort();
}

// The site has the page, the core, the notices and the licenses, and nothing else.
{
  const dir = project();
  const result = build(dir);
  assert.equal(result.status, 0, result.stderr);
  const web = files(path.join(dir, "web")).map((name) => "web/" + name);
  assert.deepEqual(files(path.join(dir, "dist")), [".htaccess", "COPYING", "NOTICE.md", "index.html",
    ...CORE.map((name) => "build/out/" + name), ...Object.values(LICENSES).map((n) => "licenses/" + n),
    ...web].sort());
  assert.match(fs.readFileSync(path.join(dir, "dist/index.html"), "utf8"), /url=web\/index\.html/);
  assert.match(result.stdout, /dist\/ ready/);
  console.log("ok - dist/ has the page, the core, the notices and the licenses only");
}

// Every file that the classic view (classic.html) and the worker load is there, with
// relative paths.
{
  const dir = project();
  assert.equal(build(dir).status, 0);
  const web = path.join(dir, "dist/web");
  const read = (name) => fs.readFileSync(path.join(web, name), "utf8");
  const refs = [
    ...[...read("classic.html").matchAll(/<(?:script|link)[^>]+(?:src|href)="(?!data:)([^"]+)"/g)].map((m) => m[1]),
    ...[...read("emulator_worker.js").matchAll(/"([^"\n]+\.(?:js|wasm|bin))"/g)].map((m) => m[1]),
    ...[...read("js/app/ui.js").matchAll(/new Worker\("([^"]+)"\)/g)].map((m) => m[1]),
  ];
  assert.equal(refs.length, 30);
  for (const ref of refs) {
    assert.doesNotMatch(ref, /^(\/|https?:)/);
    assert.ok(fs.existsSync(path.join(web, ref)), "not in dist/: " + ref);
  }
  console.log("ok - every file that the page loads is in dist/");
}

// The main view (index.html, the Neon Deck page) and its worker: the same check.
{
  const dir = project();
  assert.equal(build(dir).status, 0);
  const web = path.join(dir, "dist/web");
  const read = (name) => fs.readFileSync(path.join(web, name), "utf8");
  const refs = [
    ...[...read("index.html").matchAll(/<(?:script|link)[^>]+(?:src|href)="(?!data:)([^"]+)"/g)].map((m) => m[1]),
    ...[...read("js/deck/deck_machine.js").matchAll(/new Worker\("([^"]+)"\)/g)].map((m) => m[1]),
  ];
  assert.equal(refs.length, 21);
  assert.ok(refs.includes("js/deck/deck_panels.js"), "the page is the deck");
  for (const ref of refs) {
    assert.doesNotMatch(ref, /^(\/|https?:)/);
    assert.ok(fs.existsSync(path.join(web, ref)), "not in dist/: " + ref);
  }
  console.log("ok - every file that the main view (the deck) loads is in dist/");
}

// A missing part of the core stops the script before it makes a site.
for (const name of CORE) {
  const dir = project({ without: name });
  const result = build(dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(name.replace(".", "\\.") + " is missing: run scripts/build-core\\.sh"));
  assert.equal(fs.existsSync(path.join(dir, "dist")), false);
}
console.log("ok - a missing core file stops the script");

// A disk image or an unknown ROM in the page stops the script and removes dist/.
{
  const dir = project();
  const bad = ["msdos.img", "disk.IMA", "a.flp", "a.vfd", "c.hdd", "c.raw", "cd.iso", "ibm.rom", "ibm.bin"];
  for (const name of bad) write(path.join(dir, "web", name), "x");
  const result = build(dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must not hold disk images or ROMs/);
  for (const name of bad) assert.ok(result.stderr.includes("web/" + name), name);
  assert.equal(fs.existsSync(path.join(dir, "dist")), false);
  console.log("ok - a disk image or a ROM stops the script");
}

// V86_PC_DIST_DIR chooses another folder; an old site there is replaced.
{
  const dir = project(), out = path.join(dir, "elsewhere");
  assert.equal(build(dir, { V86_PC_DIST_DIR: out }).status, 0);
  write(path.join(out, "old.txt"), "old");
  assert.equal(build(dir, { V86_PC_DIST_DIR: out }).status, 0);
  assert.equal(fs.existsSync(path.join(out, "old.txt")), false);
  assert.equal(fs.existsSync(path.join(out, "web/index.html")), true);
  assert.equal(fs.existsSync(path.join(dir, "dist")), false);
  console.log("ok - V86_PC_DIST_DIR chooses the output folder");
}

// A folder with files that the script did not make is not deleted.
{
  const dir = project(), out = path.join(dir, "documents");
  write(path.join(out, "letter.txt"), "keep me");
  const result = build(dir, { V86_PC_DIST_DIR: out });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /is not empty and is not a v86_PC site/);
  assert.equal(fs.readFileSync(path.join(out, "letter.txt"), "utf8"), "keep me");
  console.log("ok - a folder that is not a site is not deleted");
}
