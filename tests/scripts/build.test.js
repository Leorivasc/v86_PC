"use strict";
// The wrapper that makes the core factory, and the errors of the build script.

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const root = path.join(__dirname, "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-build-"));
process.on("exit", () => fs.rmSync(temp, { recursive: true, force: true }));

function wrap(library) {
  const input = path.join(temp, "lib.js"), output = path.join(temp, "out" + Math.random() + ".js");
  fs.writeFileSync(input, library);
  execFileSync(process.execPath, [path.join(root, "scripts/wrap-core.js"), input, output]);
  return require(output);
}

// The library sees the clock of the host that the factory gets, not the real one.
{
  const factory = wrap('module.exports["V86"] = function () { return [Date.now(), performance.now()]; };');
  const first = factory({ Date: { now: () => 5 }, performance: { now: () => 7 } });
  const second = factory({ Date: { now: () => 50 }, performance: { now: () => 70 } });
  assert.deepEqual(first(), [5, 7]);
  assert.deepEqual(second(), [50, 70]);
  console.log("ok - the factory gives the library the clock of its host");
}

// A source folder that is not v86 stops the build with a clear message.
{
  const result = spawnSync("bash", [path.join(root, "scripts/build-core.sh")],
    { env: Object.assign({}, process.env, { V86_SRC: temp }), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /is not a v86 source tree|is not installed/);
  console.log("ok - a wrong source folder stops the build");
}
