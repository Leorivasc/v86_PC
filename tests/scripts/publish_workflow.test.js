"use strict";
// .github/workflows/publish-web.yml: the GitHub Pages workflow. The file is read as text
// (no YAML parser, no dependencies). The tests check what must not drift: when it runs,
// what it builds and tests, and what it publishes.

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "../..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/publish-web.yml"), "utf8");
const runLines = workflow.split("\n").map((line) => line.trim());

const tests = [];
const test = (name, run) => tests.push({ name, run });

test("runs only for pushes to web_publish and by hand", () => {
  const on = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
  assert.match(on, /push:\s+branches:\s+- web_publish\s/);
  assert.match(on, /workflow_dispatch:/);
  assert.equal(on.includes("master"), false);
  assert.equal(on.includes("pull_request"), false);
});

test("can write to Pages only through the deploy job", () => {
  assert.match(workflow, /permissions:\s+contents: read\s+pages: write\s+id-token: write/);
  assert.match(workflow, /deploy:[\s\S]*needs: build[\s\S]*environment:\s+name: github-pages/);
  assert.match(workflow, /uses: actions\/deploy-pages@/);
});

test("builds the core before every test and the site after the tests", () => {
  const at = (text) => runLines.findIndex((line) => line.includes(text));
  const build = at("run: bash scripts/build-core.sh");
  const dist = at("run: bash scripts/build-dist.sh");
  assert.ok(build > 0);
  for (const suite of ["tests/library/*.test.js", "machine.test.js", "run_loop.test.js", "audio.test.js",
    "headless.test.js", "tests/scripts/$t.test.js"]) {
    const position = at(suite);
    assert.ok(position > build, suite + " must run after the build");
    assert.ok(position < dist, suite + " must run before dist/ is made");
  }
});

test("runs every library suite and every script suite that exists", () => {
  // The library loop is a glob, so a new file is never forgotten. The script loop is a list.
  assert.match(workflow, /for t in tests\/library\/\*\.test\.js; do/);
  const listed = /for t in ([a-z_ ]+); do\s+node "tests\/scripts\/\$t\.test\.js"/.exec(workflow);
  assert.ok(listed, "the script suites are in a for loop");
  const onDisk = fs.readdirSync(path.join(root, "tests/scripts"))
    .filter((name) => name.endsWith(".test.js") && name !== "publish_workflow.test.js")
    .map((name) => name.replace(".test.js", ""));
  assert.deepEqual(listed[1].split(" ").sort(), onDisk.sort());
});

test("does not run what needs a browser", () => {
  assert.equal(workflow.includes("browser.test.js"), false);
  assert.equal(workflow.includes("mcp.test.js"), false);
});

test("every script and test file the workflow names exists", () => {
  const names = workflow.match(/(?:scripts|tests\/(?:core|automation))\/[A-Za-z_.-]+\.(?:sh|js)/g) || [];
  assert.ok(names.length >= 6);
  for (const name of names) assert.ok(fs.existsSync(path.join(root, name)), name + " is missing");
});

test("publishes dist/ and installs the tools that the core build needs", () => {
  assert.match(workflow, /upload-pages-artifact@[\s\S]*path: dist/);
  for (const tool of ["wasm32-unknown-unknown", "clang", "default-jre-headless", "wget", "make"]) {
    assert.ok(workflow.includes(tool), tool + " is not installed by the workflow");
  }
  // build-core.sh checks these tools: the workflow must not forget one.
  const script = fs.readFileSync(path.join(root, "scripts/build-core.sh"), "utf8");
  const needed = /for tool in ([a-z ]+); do/.exec(script)[1].split(" ");
  assert.deepEqual(needed.sort(), ["cargo", "clang", "java", "make", "node", "wget"]);
});

(async () => {
  let failed = 0;
  for (const { name, run } of tests) {
    try { await run(); console.log("PASS " + name); } catch (error) { failed++; console.log("FAIL " + name + "\n  " + error.message); }
  }
  console.log(failed ? failed + " failed" : "all " + tests.length + " passed");
  process.exit(failed ? 1 : 0);
})();
