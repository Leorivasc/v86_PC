"use strict";
// Small test runner and helpers for the core tests.

const fs = require("fs");
const path = require("path");
const PCMachine = require("../../web/js/core/pc_machine.js");

const OUT = path.join(__dirname, "../../build/out");

function coreFiles() {
  if (!fs.existsSync(path.join(OUT, "v86_pc_core.wasm"))) {
    console.error("The core is not built. Run scripts/build-core.sh first.");
    process.exit(1);
  }
  return {
    coreFactory: require(path.join(OUT, "v86_pc_core.js")),
    wasm: fs.readFileSync(path.join(OUT, "v86_pc_core.wasm")),
    opl: fs.readFileSync(path.join(OUT, "opl3.wasm")),
    bios: fs.readFileSync(path.join(OUT, "seabios.bin")),
    vgaBios: fs.readFileSync(path.join(OUT, "vgabios.bin")),
  };
}

const tests = [];
const test = (name, run) => tests.push({ name, run });
const machines = [];

async function boot(options) {
  const machine = await PCMachine.create(Object.assign(coreFiles(), { memoryMB: 8 }, options));
  machines.push(machine);
  return machine;
}

// Steps frames until check() is true. Fails after maxFrames of emulated time.
async function waitFor(machine, check, maxFrames = 900) {
  for (let i = 0; i < maxFrames; i++) {
    if (check()) return;
    await machine.stepFrame();
  }
  throw new Error("Not reached in " + maxFrames + " frames. Screen:\n" + machine.screenText().join("\n"));
}

async function run() {
  const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).toLowerCase();
  let passed = 0, failed = 0;
  for (const t of tests) {
    if (only && !t.name.toLowerCase().includes(only)) continue;
    try {
      await t.run();
      passed++;
      console.log("ok - " + t.name);
    } catch (error) {
      failed++;
      console.log("FAIL - " + t.name + "\n" + (error.stack || error));
    }
    while (machines.length) await machines.pop().destroy();
  }
  console.log("\n" + passed + " passed, " + failed + " failed");
  if (!passed && !failed) console.log("No test matches.");
  process.exit(failed || !(passed + failed) ? 1 : 0);
}

module.exports = { test, run, boot, waitFor, coreFiles, PCMachine };
