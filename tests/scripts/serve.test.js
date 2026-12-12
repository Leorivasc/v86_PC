"use strict";
// The development server serves the page and the core, and never the user's software.

const assert = require("node:assert/strict");
const http = require("node:http");
const { start, isAllowed } = require("../../scripts/serve.js");

const get = (port, path) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path }, (response) => {
    response.resume();
    response.on("end", () => resolve(response));
  }).on("error", reject);
});

(async () => {
  assert.deepEqual(["/web/index.html", "/build/out/v86_pc_core.wasm"].map(isAllowed), [true, true]);
  assert.deepEqual(["/roms/user/dos.img", "/third_party/v86/LICENSE", "/scripts/serve.js", "/webx/a.js"].map(isAllowed),
    [false, false, false, false]);
  console.log("ok - only the page and the core are allowed");

  const server = await start(0);
  const { port } = server.address();
  const root = await get(port, "/");
  assert.equal(root.statusCode, 302);
  assert.equal(root.headers.location, "/web/index.html");
  const page = await get(port, "/web/index.html");
  assert.equal(page.statusCode, 200);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  for (const path of ["/roms/user/README.md", "/web/../roms/user/README.md", "/web/%2e%2e/roms/user/README.md"]) {
    assert.equal((await get(port, path)).statusCode, 404, path);
  }
  server.close();
  console.log("ok - the page is served, the user's folder is not, also with .. in the path");
})();
