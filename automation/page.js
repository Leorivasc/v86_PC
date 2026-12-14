"use strict";
// The v86_PC page that is open in Chrome, over Chrome's debugging port. Chrome must run
// with --remote-debugging-port=PORT. Only this computer (127.0.0.1) is used.

const http = require("http");
const { wsConnect } = require("./websocket.js");

const CALL_TIMEOUT_MS = 30000;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function targets(port) {
  return new Promise((resolve, reject) => {
    const none = () => reject(fail("no_chrome",
      "No Chrome answers on port " + port + ". Start it with --remote-debugging-port=" + port + "."));
    http.get({ host: "127.0.0.1", port, path: "/json/list" }, (response) => {
      let text = "";
      response.on("data", (data) => (text += data));
      response.on("end", () => {
        try { resolve(JSON.parse(text)); } catch (error) { none(); }
      });
    }).on("error", none);
  });
}

// options: port, url (a part of the page's address, to choose between two tabs).
function createPage(options) {
  const { port, url } = options;
  let connection = null;

  async function connect() {
    const pages = (await targets(port)).filter((t) => t.type === "page" && t.title === "v86_PC" &&
      (!url || t.url.includes(url)));
    if (!pages.length) throw fail("no_page", "No v86_PC tab is open" + (url ? " with " + url : "") + " in Chrome.");
    const address = new URL(pages[0].webSocketDebuggerUrl);
    const socket = await wsConnect(address.hostname, Number(address.port), address.pathname);
    const waiting = new Map();
    let nextId = 1;
    const own = {
      url: pages[0].url,
      call(method, params) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            waiting.delete(id);
            reject(fail("timeout", "The page did not answer."));
          }, CALL_TIMEOUT_MS);
          waiting.set(id, { resolve, reject, timer });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      close: () => socket.close(),
    };
    const end = (id, settle) => {
      const request = waiting.get(id);
      if (!request) return;
      waiting.delete(id);
      clearTimeout(request.timer);
      settle(request);
    };
    socket.onMessage((text) => {
      const message = JSON.parse(text);
      end(message.id, (request) => {
        if (message.error) request.reject(fail("page_error", message.error.message));
        else request.resolve(message.result);
      });
    });
    socket.onClose(() => {
      if (connection === own) connection = null; // the next call connects again
      for (const id of Array.from(waiting.keys())) {
        end(id, (request) => request.reject(fail("page_closed", "The page closed.")));
      }
    });
    return own;
  }

  // Calls V86_PCPage.control[name](...args) in the page and gives its result.
  async function control(name, ...args) {
    if (!connection) connection = await connect();
    const reply = await connection.call("Runtime.evaluate", {
      expression: "(async () => { const page = window.V86_PCPage; " +
        "if (!page || !page.control) throw new Error('old_page'); " +
        "return page.control[" + JSON.stringify(name) + "](..." + JSON.stringify(args) + "); })()",
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.exceptionDetails) {
      const thrown = reply.exceptionDetails.exception;
      const message = String((thrown && thrown.description) || reply.exceptionDetails.text).split("\n")[0]
        .replace(/^Error: /, "");
      if (message === "old_page") throw fail("old_page", "The tab has an old page. Reload it (Ctrl+Shift+R).");
      throw fail("page_error", message);
    }
    return reply.result.value;
  }

  return {
    control,
    address: () => (connection ? connection.url : null),
    close() { if (connection) connection.close(); connection = null; },
  };
}

module.exports = { createPage };
