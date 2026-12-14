"use strict";
// The loop that runs the PC in real time, with a clock that the test moves.

const assert = require("node:assert/strict");
const { test, run } = require("./harness.js");
const RunLoop = require("../../web/js/core/run_loop.js");

// A host on which one frame takes `frameMs` and drawing it takes `drawMs` more.
function host(frameMs, drawMs) {
  const state = { time: 0, queue: [], steps: [], pictures: 0, waits: 0, errors: [] };
  const loop = RunLoop.create({
    framesPerSecond: 60,
    now: () => state.time,
    later: (fn, ms) => { state.waits++; state.queue.push({ at: state.time + ms, fn }); },
    soon: (fn) => state.queue.push({ at: state.time, fn }),
    step: async (draw) => {
      state.time += frameMs + (draw ? drawMs : 0);
      state.steps.push(draw);
    },
    show: () => state.pictures++,
    failed: (error) => state.errors.push(error.message),
  });
  // Runs what the loop asked for, until the clock reaches `end`.
  const runTo = async (end) => {
    while (state.queue.length) {
      state.queue.sort((a, b) => a.at - b.at);
      if (state.queue[0].at >= end) break;
      const next = state.queue.shift();
      state.time = Math.max(state.time, next.at);
      next.fn();
      await new Promise((resolve) => setImmediate(resolve));
    }
    state.time = Math.max(state.time, end);
  };
  return { state, loop, runTo };
}

test("a fast host draws every frame and runs 60 in a second", async () => {
  const { state, loop, runTo } = host(1, 1);
  loop.start();
  await runTo(1000);
  assert.ok(state.steps.length >= 59 && state.steps.length <= 61, "frames: " + state.steps.length);
  assert.equal(state.steps.filter((draw) => !draw).length, 0);
  assert.equal(state.pictures, state.steps.length);
});

test("a slow host draws one frame in two, and does not wait between them", async () => {
  const { state, loop, runTo } = host(15, 3);
  loop.start();
  await runTo(2000);
  const drawn = state.steps.filter((draw) => draw).length;
  assert.equal(drawn, state.pictures, "no frame is drawn that is not shown");
  assert.ok(state.pictures >= 58, "pictures in 2 s: " + state.pictures);
  assert.ok(state.steps.length >= 115, "frames in 2 s: " + state.steps.length);
  assert.ok(state.waits <= 3, "only the first frame is waited for: " + state.waits);
});

test("a stopped loop runs no more frames", async () => {
  const { state, loop, runTo } = host(1, 1);
  loop.start();
  await runTo(100);
  loop.stop();
  const frames = state.steps.length;
  await runTo(500);
  assert.equal(state.steps.length, frames);
});

test("a loop that starts again does not run twice as fast", async () => {
  const { state, loop, runTo } = host(1, 1);
  loop.start();
  await runTo(100);
  loop.stop();
  loop.start();
  state.steps.length = 0;
  await runTo(1100);
  assert.ok(state.steps.length <= 61, "frames in 1 s: " + state.steps.length);
});

test("an error of the machine stops the loop and is reported", async () => {
  const errors = [], queue = [];
  let time = 0;
  const loop = RunLoop.create({
    framesPerSecond: 60, now: () => (time += 20), later: (fn) => queue.push(fn), soon: (fn) => queue.push(fn),
    step: async () => { throw new Error("broken"); }, show: () => {}, failed: (error) => errors.push(error.message),
  });
  loop.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(errors, ["broken"]);
  assert.equal(queue.length, 0);
});

run();
