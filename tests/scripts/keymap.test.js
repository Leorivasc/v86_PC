"use strict";
// Browser key codes to PS/2 scan codes.

const assert = require("node:assert/strict");
const { scancodes } = require("../../web/js/core/keymap.js");

assert.deepEqual(scancodes("KeyA", true), [0x1e]);
assert.deepEqual(scancodes("KeyA", false), [0x9e]);
assert.deepEqual(scancodes("ArrowUp", true), [0xe0, 0x48]);
assert.deepEqual(scancodes("ArrowUp", false), [0xe0, 0xc8]);
assert.deepEqual(scancodes("F12", true), [0x58]);
assert.deepEqual(scancodes("Unknown", true), []);
assert.deepEqual(scancodes("toString", true), []);
console.log("keymap.test.js passed");
