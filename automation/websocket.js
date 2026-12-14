"use strict";
// A minimal WebSocket client (no dependencies), enough for Chrome's DevTools protocol.

const net = require("net");
const crypto = require("crypto");

function wsConnect(host, port, wsPath) {
  return new Promise(function (resolve, reject) {
    const sock = net.connect(port, host);
    const key = crypto.randomBytes(16).toString("base64");
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const listeners = [];
    let frag = [];

    function handleFrame(opcode, payload) {
      if (opcode === 0x8) { sock.end(); return; }
      if (opcode === 0x9) { send(0xA, payload); return; }
      if (opcode === 0x1 || opcode === 0x0) listeners.forEach(function (fn) { fn(payload.toString("utf8")); });
    }

    function parse() {
      for (;;) {
        if (buf.length < 2) return;
        const fin = (buf[0] & 0x80) !== 0;
        let opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const payload = buf.subarray(off, off + len);
        buf = buf.subarray(off + len);
        if (opcode === 0x0 || (!fin && opcode !== 0x0)) {
          frag.push(payload);
          if (fin) { handleFrame(0x1, Buffer.concat(frag)); frag = []; }
        } else {
          handleFrame(opcode, payload);
        }
      }
    }

    function send(opcode, data) {
      const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
      else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
      else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
      sock.write(Buffer.concat([header, mask, masked]));
    }

    sock.on("connect", function () {
      sock.write("GET " + wsPath + " HTTP/1.1\r\nHost: " + host + ":" + port +
        "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + key +
        "\r\nSec-WebSocket-Version: 13\r\n\r\n");
    });
    sock.on("data", function (chunk) {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const end = buf.indexOf("\r\n\r\n");
        if (end < 0) return;
        const head = buf.subarray(0, end).toString();
        if (!/^HTTP\/1\.1 101/.test(head)) return reject(new Error("WebSocket rejected: " + head.split("\r\n")[0]));
        upgraded = true;
        buf = buf.subarray(end + 4);
        resolve({
          send: function (text) { send(0x1, text); },
          onMessage: function (fn) { listeners.push(fn); },
          close: function () { sock.destroy(); },
          onClose: function (fn) { sock.on("close", fn); },
        });
      }
      parse();
    });
    sock.on("error", reject);
  });
}

module.exports = { wsConnect };
