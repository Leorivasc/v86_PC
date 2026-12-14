"use strict";
// The sound of the PC: the mixer alone, and with the real core in Node.

const assert = require("node:assert/strict");
const Audio = require("../../web/js/core/audio_mix.js");
const sectors = require("./boot_sectors.js");
const { test, run, boot, waitFor } = require("./harness.js");

const RATE = 48000;
// How many times the signal goes up through zero.
const cycles = (samples) => samples.reduce((n, v, i) => n + (i && samples[i - 1] <= 0 && v > 0 ? 1 : 0), 0);
const loud = (samples) => samples.reduce((n, v) => n + (Math.abs(v) > 0.05 ? 1 : 0), 0);

test("the speaker sounds only while its gate is on", () => {
  const mix = Audio.create();
  mix.speakerTone(3, 1193, 0);
  mix.render(100);
  assert.equal(mix.take(), null);
  mix.speakerGate(true);
  mix.render(1100);
  const { left, right } = mix.take();
  assert.equal(left.length, RATE);
  assert.ok(Math.abs(cycles(left) - 1000) <= 2, "tone: " + cycles(left));
  assert.deepEqual(right, left);
  mix.speakerGate(false);
  mix.render(1200);
  assert.equal(mix.take(), null);
});

test("a counter mode that is not a square wave is silent", () => {
  const mix = Audio.create();
  mix.speakerGate(true);
  mix.speakerTone(0, 1193, 0);
  mix.render(100);
  assert.equal(mix.take(), null);
});

test("digital samples are played at their rate, left and right apart", () => {
  const mix = Audio.create();
  mix.dacRate(12000);
  mix.dacData(new Float32Array(1200).fill(0.5), new Float32Array(1200).fill(-0.5));
  assert.equal(mix.dacQueuedMs(), 100);
  mix.render(200);
  const { left, right } = mix.take();
  assert.equal(left.length, 9600);
  assert.equal(left[0], 0.5);
  assert.equal(right[0], -0.5);
  assert.equal(loud(left), 4800, "100 ms of sound, then silence");
  assert.equal(mix.dacQueuedMs(), 0);
});

test("a program that beeps gives a tone", async () => {
  const machine = await boot({ floppyA: sectors.speakerTone() });
  await waitFor(machine, () => machine.takeAudio() !== null);
  await machine.stepFrames(1);
  machine.takeAudio();
  await machine.stepFrames(60);
  const { left } = machine.takeAudio();
  assert.ok(Math.abs(left.length - RATE) <= 2, "one second: " + left.length);
  assert.ok(Math.abs(cycles(left) - 1000) <= 3, "tone: " + cycles(left));
});

test("a Sound Blaster block is played and ends with its interrupt", async () => {
  const count = 2205; // 200 ms at 11025 Hz
  const machine = await boot({ floppyA: sectors.soundBlaster(count) });
  let heard = 0;
  const listen = () => { const sound = machine.takeAudio(); if (sound) heard += loud(sound.left); };
  await waitFor(machine, () => { listen(); return machine.screenText().join("").includes("D"); });
  await machine.stepFrames(30);
  listen();
  const ms = heard / RATE * 1000;
  assert.ok(ms > 180 && ms < 230, "heard " + ms + " ms");
});

test("a program finds the AdLib card with its timers", async () => {
  const machine = await boot({ floppyA: sectors.fmDetect() });
  await waitFor(machine, () => /^[YN]$/m.test(machine.screenText().join("\n")));
  assert.match(machine.screenText().join("\n"), /^Y$/m);
});

test("the FM synthesizer plays a note at its frequency", async () => {
  const machine = await boot({ floppyA: sectors.fmNote() });
  await waitFor(machine, () => machine.takeAudio() !== null);
  await machine.stepFrames(6);
  machine.takeAudio();
  await machine.stepFrames(60);
  const { left, right } = machine.takeAudio();
  assert.ok(Math.abs(cycles(left) - 310) <= 3, "tone: " + cycles(left));
  assert.ok(loud(left) > RATE / 2, "loud enough: " + loud(left));
  // The chip gives one side a sample later: not the same numbers, the same tone.
  assert.ok(Math.abs(cycles(right) - 310) <= 3, "right: " + cycles(right));
});

test("a machine that restarts stops the FM note", async () => {
  const machine = await boot({ floppyA: sectors.fmNote() });
  await waitFor(machine, () => machine.takeAudio() !== null);
  machine.ejectFloppy(0);
  machine.reset();
  machine.takeAudio();
  await machine.stepFrames(30);
  assert.equal(machine.takeAudio(), null);
});

run();
