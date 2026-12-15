// The FM part of a Sound Blaster 16: the registers and timers of the card, and its OPL3
// chip (Nuked OPL3, as WebAssembly). Ports 388h-38Bh, 220h-223h and 228h-229h.
(function (root) {
  "use strict";

  const FRAMES = 2048;           // as in core/opl_glue.c
  const TIMER_MS = [0.08, 0.32]; // one step of timer 1 and of timer 2
  const SILENT_SAMPLES = 48000;  // after this much silence the chip rests until a write

  // `wasm` is build/out/opl3.wasm; `sampleRate` is the rate of the samples.
  function create(wasm, sampleRate) {
    const chip = new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports;
    const address = [0, 0];  // the register that the next data byte goes to, per bank
    const timers = [{ load: 0 }, { load: 0 }];
    let control = 0;         // register 4: which timers run and which are masked
    let flags = 0;           // the status bits of the timers
    let active = false, silent = 0;
    const registers = new Map(); // what the chip got, to set it again after a load

    function writeChip(register, value) {
      registers.set(register, value);
      chip.opl_write(register, value);
      active = true;
      silent = 0;
    }

    function update(ms) {
      timers.forEach((timer, i) => {
        if (!(control & (1 << i))) return;
        const period = (256 - timer.load) * TIMER_MS[i];
        if (ms < timer.next) return;
        if (!(control & (0x40 >> i))) flags |= 0x80 | (0x40 >> i);
        timer.next += period * (1 + Math.floor((ms - timer.next) / period));
      });
    }

    function writeControl(value, ms) {
      update(ms);
      if (value & 0x80) { flags = 0; return; }
      timers.forEach((timer, i) => {
        if ((value & (1 << i)) && !(control & (1 << i))) timer.next = ms + (256 - timer.load) * TIMER_MS[i];
      });
      control = value;
    }

    function reset() {
      chip.opl_reset(sampleRate);
      address[0] = address[1] = 0;
      timers[0].load = timers[1].load = 0;
      control = flags = 0;
      active = false;
      registers.clear();
    }
    reset();

    return {
      reset,
      // The bank is 0 for ports x0h and x1h, 1 for x2h and x3h.
      writeAddress(bank, value) { address[bank] = value; },
      writeData(bank, value, ms) {
        const register = address[bank];
        if (!bank && register === 2) timers[0].load = value;
        else if (!bank && register === 3) timers[1].load = value;
        else if (!bank && register === 4) writeControl(value, ms);
        else {
          writeChip(bank * 0x100 + register, value);
        }
      },
      getState: () => ({
        address: address.slice(), timers: timers.map((timer) => Object.assign({}, timer)), control, flags,
        registers: Array.from(registers),
      }),
      // A note that was on starts again.
      setState(state) {
        reset();
        // The OPL3 mode first: it changes what the other registers mean.
        for (const [register, value] of state.registers) if (register === 0x105) writeChip(register, value);
        for (const [register, value] of state.registers) if (register !== 0x105) writeChip(register, value);
        address.splice(0, 2, ...state.address);
        state.timers.forEach((timer, i) => Object.assign(timers[i], timer));
        ({ control, flags } = state);
      },
      status(ms) {
        update(ms);
        return flags;
      },
      // Up to `count` stereo samples (left, right, ...), or null while the chip rests.
      generate(count) {
        if (!active) return null;
        const frames = Math.min(count, FRAMES);
        const samples = new Int16Array(chip.memory.buffer, chip.opl_generate(frames), 2 * frames);
        silent = samples.some((v) => v) ? 0 : silent + frames;
        if (silent >= SILENT_SAMPLES) active = false;
        return samples;
      },
    };
  }

  const api = { create };
  root.V86_PCAdlib = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
