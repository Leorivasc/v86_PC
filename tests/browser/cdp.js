"use strict";
// Minimal client for Chrome's DevTools protocol (no dependencies) for tests in
// a real browser: it launches headless Chrome, opens a page and lets you
// evaluate JS, send input and take screenshots.

const { spawn } = require("child_process");
const { wsConnect } = require("../../automation/websocket.js");
const fs = require("fs");
const os = require("os");
const path = require("path");

function findChrome() {
  const candidates = [process.env.CHROME, "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
  const { execFileSync } = require("child_process");
  for (const c of candidates) {
    if (!c) continue;
    try { return execFileSync("sh", ["-c", "command -v " + c]).toString().trim(); } catch (e) { /* next one */ }
  }
  throw new Error("Chrome/Chromium not found (set CHROME=/path).");
}

// ---- Chrome ----

async function launch(options) {
  const opts = options || {};
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "v86-pc-chrome-"));
  const args = [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=0", "--user-data-dir=" + userDir,
    "--window-size=" + (opts.width || 1000) + "," + (opts.height || 900),
    ...(opts.args || []),
    "about:blank",
  ];
  // Own process group: Chrome spawns helper processes, and closing must kill them all.
  const proc = spawn(findChrome(), args, { stdio: ["ignore", "ignore", "pipe"], detached: true });
  const wsUrl = await new Promise(function (resolve, reject) {
    let text = "";
    const timer = setTimeout(function () { reject(new Error("Chrome did not open the debugging port")); }, 20000);
    proc.stderr.on("data", function (d) {
      text += d.toString();
      const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on("exit", function () { reject(new Error("Chrome exited early")); });
  });
  const u = new URL(wsUrl);
  const ws = await wsConnect(u.hostname, Number(u.port), u.pathname);

  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.onMessage(function (text) {
    const msg = JSON.parse(text);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  // If Chrome goes away, every call still waiting for an answer fails instead of hanging.
  let chromeGone = false;
  function failPending(reason) {
    chromeGone = true;
    pending.forEach(function (p) { p.reject(new Error(reason)); });
    pending.clear();
  }
  proc.on("exit", function () { failPending("Chrome exited"); });

  function call(method, params, sessionId) {
    if (chromeGone) return Promise.reject(new Error("Chrome exited"));
    const id = nextId++;
    return new Promise(function (resolve, reject) {
      pending.set(id, { resolve: resolve, reject: reject });
      const m = { id: id, method: method, params: params || {} };
      if (sessionId) m.sessionId = sessionId;
      ws.send(JSON.stringify(m));
    });
  }

  async function openPage(url) {
    const { targetId } = await call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await call("Target.attachToTarget", { targetId: targetId, flatten: true });
    const sc = function (method, params) { return call(method, params, sessionId); };
    await sc("Page.enable"); await sc("Runtime.enable");
    const consoleLines = [];
    const timer = setInterval(function () {
      while (events.length) {
        const e = events.shift();
        if (e.sessionId !== sessionId) continue;
        if (e.method === "Runtime.consoleAPICalled") consoleLines.push(e.params.type + ": " + e.params.args.map(function (a) { return a.value !== undefined ? a.value : a.description; }).join(" "));
        if (e.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION: " + (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text));
      }
    }, 50);
    timer.unref();
    await sc("Page.navigate", { url: url });
    const page = {
      console: consoleLines,
      evaluate: async function (expression) {
        const r = await sc("Runtime.evaluate", { expression: expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error("evaluate: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
        return r.result.value;
      },
      waitFor: async function (expression, timeoutMs, label) {
        const t0 = Date.now();
        for (;;) {
          let v;
          try { v = await page.evaluate(expression); } catch (e) { v = false; }
          if (v) return v;
          if (Date.now() - t0 > (timeoutMs || 10000)) throw new Error("timed out waiting for: " + (label || expression));
          await new Promise(function (r) { setTimeout(r, 100); });
        }
      },
      screenshot: async function (file) {
        const r = await sc("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(file, Buffer.from(r.data, "base64"));
      },
      key: async function (type, code, key, vk) {
        await sc("Input.dispatchKeyEvent", { type: type, code: code, key: key || code, windowsVirtualKeyCode: vk || 0, text: type === "keyDown" && key && key.length === 1 ? key : undefined });
      },
      mouse: async function (type, x, y, button) {
        await sc("Input.dispatchMouseEvent", { type: type, x: x, y: y, button: button || "none", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mousePressed" || type === "mouseReleased" ? 1 : 0 });
      },
      // Drags files of the local disk as the operating system would: type is dragEnter,
      // dragOver or drop; files are absolute paths (folders too).
      drag: async function (type, x, y, files) {
        await sc("Input.dispatchDragEvent", { type: type, x: x, y: y, data: { items: [], files: files || [], dragOperationsMask: 1 } });
      },
      // Touch input: type is touchStart, touchMove or touchEnd; points is [{x, y}].
      touch: async function (type, points) {
        await sc("Input.dispatchTouchEvent", { type: type, touchPoints: (points || []).map(function (p, i) { return { x: p.x, y: p.y, id: i }; }) });
      },
      // Emulates a viewport size (mobile = true enables the touch/mobile mode).
      setViewport: async function (width, height, mobile) {
        await sc("Emulation.setDeviceMetricsOverride", { width: width, height: height, deviceScaleFactor: 1, mobile: !!mobile });
        if (mobile) await sc("Emulation.setTouchEmulationEnabled", { enabled: true });
      },
      sleep: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
      close: async function () {
        clearInterval(timer);
        await call("Target.closeTarget", { targetId: targetId });
      },
    };
    return page;
  }

  return {
    port: Number(u.port),
    openPage: openPage,
    close: async function () {
      try { ws.close(); } catch (e) { /* already closed */ }
      try { process.kill(-proc.pid, "SIGKILL"); } catch (e) { proc.kill("SIGKILL"); }
      try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    },
  };
}

module.exports = { launch: launch, wsConnect: wsConnect };
