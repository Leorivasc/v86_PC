// Telemetry sampler for the TELEMETRY panel of the Neon Deck page.
//
// It reads the machine counters (inspect of the worker: the PC's time, the instructions,
// the pictures, the timer interrupts) and the BIOS data area (memory, video mode, disks,
// keyboard flags), and derives rates from two samples (js/deck/deck_logic.js). It only
// reads: it never writes to the machine. The panel calls sample() on every frame;
// sample() sends at most one request every SAMPLE_MS, and none while the PC is off.
(function () {
  "use strict";

  const M = window.V86_PCDeckMachine;
  const Logic = window.V86_PCDeckLogic;
  const SAMPLE_MS = 250;
  const HISTORY = 120;                 // 30 s at SAMPLE_MS

  const data = {
    online: false,
    speedPct: 0,
    mips: 0,
    fps: 0,
    timerHz: 0,
    machine: null,                     // the last inspect()
    bios: null,
    heap: null,
    history: [],
  };
  let previous = null;
  let lastRequest = 0;
  let pending = false;

  function smooth(old, value) {
    return old ? old * 0.5 + value * 0.5 : value;
  }

  function hostHeap() {
    const mem = window.performance && window.performance.memory;
    if (!mem || !mem.jsHeapSizeLimit) return null;
    return { used: mem.usedJSHeapSize, limit: mem.jsHeapSizeLimit };
  }

  function update(machine, bytes, now) {
    const sample = { t: now, timeMs: machine.timeMs, instructions: machine.instructions, frames: machine.frames, interrupts: machine.timerInterrupts };
    // A paused PC does not move: the rates show 0, not the last values.
    const rates = M.isPaused() ? { speedPct: 0, mips: 0, fps: 0, timerHz: 0 } : Logic.rateStep(previous, sample);
    if (rates) {
      data.speedPct = smooth(data.speedPct, rates.speedPct);
      data.mips = smooth(data.mips, rates.mips);
      data.fps = smooth(data.fps, rates.fps);
      data.timerHz = smooth(data.timerHz, rates.timerHz);
      data.history.push(data.speedPct);
      if (data.history.length > HISTORY) data.history.shift();
    }
    previous = sample;
    data.machine = machine;
    data.bios = Logic.readBiosData(bytes);
    data.online = true;
  }

  function sample() {
    const now = performance.now();
    data.heap = hostHeap();
    if (!M.isRunning()) {
      data.online = false;
      previous = null;
      return data;
    }
    if (pending || now - lastRequest < SAMPLE_MS) return data;
    pending = true;
    lastRequest = now;
    Promise.all([M.call("inspect"), M.call("readMemory", [Logic.READ_START, Logic.READ_LENGTH])]).then(function (results) {
      const machine = results[0];
      const bytes = results[1];
      if (machine && bytes && bytes.length >= Logic.READ_LENGTH && M.isRunning()) update(machine, bytes, performance.now());
    }).catch(function () {
      data.online = false;            // the PC was turned off between two samples
    }).finally(function () {
      pending = false;
    });
    return data;
  }

  window.V86_PCDeckTelemetry = {
    HISTORY: HISTORY,
    sample: sample,
  };
})();
