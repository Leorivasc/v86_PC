// V86_PCMachine: one PC, stepped by the caller, with a virtual clock.
// Runs in a browser, a worker and Node. The core is V86_PCCoreFactory
// (build/out/v86_pc_core.js).
//
// Time: the clock of the machine follows the instructions that it runs
// (`mips` million instructions are one second). So the same start and the same input
// give the same state, and `mips` sets the speed of the CPU. The page also gives
// `hostNow`: then a slow host runs fewer instructions for each second, and runs can
// differ. The clock stays smooth: its rate follows what the host can do. A clock that
// jumps would lose interrupts of the PC's timer, and games would run in slow motion.
//
// After loadState the JIT of the core can end a time slice at another instruction than
// before, so the run can differ a little. Two ways to get an exact repeat: load the
// state into a new machine, or create the machine with `jit: false` (slow).
(function (root) {
  "use strict";

  const TextScreen = typeof module !== "undefined" && module.exports
    ? require("./text_screen.js") : root.V86_PCTextScreen;
  const AudioMix = typeof module !== "undefined" && module.exports
    ? require("./audio_mix.js") : root.V86_PCAudioMix;
  const Adlib = typeof module !== "undefined" && module.exports
    ? require("./adlib.js") : root.V86_PCAdlib;

  const DEFAULT_MIPS = 50;
  const DEFAULT_MEMORY_MB = 32;
  const DEFAULT_TIME = Date.UTC(1994, 0, 1);
  const FRAMES_PER_SECOND = 60;
  // With a host clock: the real time that the CPU gets in one frame. The rest of the
  // frame is for the picture and for the input.
  const HOST_MS_PER_FRAME = 14;
  // A slow host: the clock asks for a little less than the host has shown that it can do.
  const RATE_MARGIN = 0.95;
  // How fast the clock goes back to `mips` when the host has time again.
  const RATE_RECOVERY = 1.05;
  const LEAST_PER_MS = 1000; // 1 MIPS
  // The Sound Blaster is asked for more digital sound when less than this waits.
  const DAC_AHEAD_MS = 10;
  // A read of the FM status takes about this long on the bus of a real PC. Games count
  // such reads to wait for the card's timer.
  const FM_READ_MS = 0.001;
  const FLOPPY_SIZES = [163840, 184320, 327680, 368640, 737280, 1228800, 1474560, 2949120];

  const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

  // v86 compiles the modules of its JIT "in the background". When a module is ready
  // changes where a time slice of the CPU ends, so the same run could differ. Compile
  // at once instead: the module is in place at the next step, every time.
  const compileAtOnce = {
    Module: WebAssembly.Module,
    Instance: WebAssembly.Instance,
    Table: WebAssembly.Table,
    instantiate(code, imports) {
      try {
        const module = new WebAssembly.Module(code);
        return Promise.resolve({ module, instance: new WebAssembly.Instance(module, imports) });
      } catch (error) {
        return Promise.reject(error);
      }
    },
  };

  // The size of the parts in which the machine reports what the guest wrote.
  const CHANGE_BYTES = 256 * 1024;

  // Notes which parts of a disk buffer of v86 are written, and that it is in use.
  function watch(disk) {
    if (!disk || disk.changed) return;
    const changed = disk.changed = new Set();
    const set = disk.set, get = disk.get;
    disk.get = function (start, length, done) {
      disk.activity = disk.activity || "read";
      return get.call(this, start, length, done);
    };
    disk.set = function (start, slice, done) {
      disk.activity = "write";
      for (let i = Math.floor(start / CHANGE_BYTES); i * CHANGE_BYTES < start + slice.byteLength; i++) changed.add(i);
      return set.call(this, start, slice, done);
    };
  }

  function toArrayBuffer(bytes) {
    // Always a copy: v86 writes to disk buffers in place.
    const u8 = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
    return u8.slice().buffer;
  }

  function checkFloppy(bytes) {
    if (!FLOPPY_SIZES.includes(bytes.byteLength)) {
      throw new Error("Not a floppy image: " + bytes.byteLength + " bytes.");
    }
  }

  function checkDrive(drive) {
    if (drive !== 0 && drive !== 1) throw new Error("Unknown floppy drive: " + drive);
  }

  // The clock, timers and random numbers that the core sees.
  function createHost(options) {
    // perMs: the instructions of one millisecond. Less than maxPerMs on a slow host.
    const maxPerMs = options.mips * 1000;
    const clock = { instructions: 0, idleMs: 0, last: 0, cpu: null, perMs: maxPerMs, maxPerMs };
    const timers = [];
    let seed = 0x2545f491;

    let view = null;
    clock.counter = function () {
      // The view is empty after the core's memory grows: make it again.
      if (!view || view.length === 0) {
        view = new Uint32Array(clock.cpu.wasm_memory.buffer, clock.cpu.instruction_counter.byteOffset, 1);
      }
      return view[0];
    };
    clock.now = function () {
      if (clock.cpu) {
        const counter = clock.counter();
        clock.instructions += (counter - clock.last) >>> 0;
        clock.last = counter;
      }
      return clock.instructions / clock.perMs + clock.idleMs;
    };
    // Changes the speed of the clock from now on. The time does not jump.
    clock.setRate = function (perMs) {
      clock.now();
      clock.idleMs += clock.instructions / clock.perMs - clock.instructions / perMs;
      clock.perMs = perMs;
    };
    const epoch = options.time;
    const dateNow = () => epoch + Math.floor(clock.now());
    class VirtualDate extends Date {
      constructor(...args) { if (args.length) super(...args); else super(dateNow()); }
      static now() { return dateNow(); }
    }

    const env = {
      performance: { now: () => clock.now() },
      Date: VirtualDate,
      // v86 only needs "later": timers run in order between two steps of the CPU.
      setTimeout: (fn, ms, ...args) => { timers.push(() => fn(...args)); return timers.length; },
      clearTimeout: () => {},
      crypto: {
        getRandomValues(array) {
          for (let i = 0; i < array.length; i++) {
            seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
            array[i] = seed;
          }
          return array;
        },
      },
      ImageData: class {
        constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
      },
      console: options.console || console,
      WebAssembly: compileAtOnce,
    };
    const runTimers = () => { while (timers.length) timers.shift()(); };
    return { clock, env, runTimers, timers };
  }

  async function create(options) {
    const settings = Object.assign({ mips: DEFAULT_MIPS, memoryMB: DEFAULT_MEMORY_MB, time: DEFAULT_TIME }, options);
    for (const name of ["coreFactory", "wasm", "bios", "vgaBios"]) {
      if (!settings[name]) throw new Error("Missing option: " + name);
    }
    if (!(settings.mips > 0)) throw new Error("mips must be more than 0.");
    for (const name of ["floppyA", "floppyB"]) if (settings[name]) checkFloppy(settings[name]);

    const host = createHost(settings);
    const V86 = settings.coreFactory(host.env);
    const wasm = settings.wasm;
    // With adoptBuffers the machine takes the ArrayBuffers that it gets and does not copy
    // them: the caller must not use them again.
    const diskBuffer = (bytes) =>
      settings.adoptBuffers && bytes instanceof ArrayBuffer ? bytes : toArrayBuffer(bytes);
    const config = {
      wasm_fn: async (imports) => (await WebAssembly.instantiate(wasm, imports)).instance.exports,
      bios: { buffer: toArrayBuffer(settings.bios) },
      vga_bios: { buffer: toArrayBuffer(settings.vgaBios) },
      memory_size: settings.memoryMB * 1024 * 1024,
      vga_memory_size: 2 * 1024 * 1024,
      autostart: false,
      disable_speaker: true,
      disable_keyboard: true,
      disable_mouse: true,
      disable_jit: settings.jit === false,
    };
    if (settings.floppyA) config.fda = { buffer: diskBuffer(settings.floppyA) };
    if (settings.floppyB) config.fdb = { buffer: diskBuffer(settings.floppyB) };
    if (settings.hardDisk) config.hda = { buffer: diskBuffer(settings.hardDisk) };
    // The second hard disk (D:) needs a first one.
    if (settings.hardDisk && settings.hardDisk2) config.hdb = { buffer: diskBuffer(settings.hardDisk2) };
    if (settings.cdrom) config.cdrom = { buffer: diskBuffer(settings.cdrom) };

    const emulator = new V86(config);
    let loaded = false;
    emulator.add_listener("emulator-loaded", () => { loaded = true; });
    for (let turn = 0; !loaded; turn++) {
      host.runTimers();
      await nextTurn();
      if (turn > 10000) throw new Error("The core did not start.");
    }
    const machine = new Machine(emulator, host, [config.hda, config.hdb].map((disk) => disk ? disk.buffer : null));
    machine.hostNow = settings.hostNow || null;
    if (settings.opl) machine.addAdlib(settings.opl);
    return machine;
  }

  class Machine {
    constructor(emulator, host, hardDisks) {
      this.emulator = emulator;
      this.host = host;
      this.cpu = emulator.v86.cpu;
      this.hardDisks = hardDisks;
      this.frameCount = 0;
      this.busy = false;
      this.buttons = 0;
      host.clock.cpu = this.cpu;
      host.clock.last = host.clock.counter();
      for (const unit of [0, 1]) watch(this.hardDiskDevice(unit));
      for (const drive of this.cpu.devices.fdc.drives) watch(drive.buffer);

      // Keep the pixels that the VGA draws in graphics modes.
      this.picture = { width: 0, height: 0, rgba: new Uint8ClampedArray(0) };
      const screen = emulator.screen_adapter;
      const setMode = screen.set_mode, setSize = screen.set_size_graphical;
      this.graphical = false;
      screen.set_mode = (graphical) => { this.graphical = graphical; setMode(graphical); };
      screen.set_size_graphical = (width, height, virtualWidth, virtualHeight) => {
        if (width !== this.picture.width || height !== this.picture.height) {
          this.picture = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
        }
        setSize(width, height, virtualWidth, virtualHeight);
      };
      screen.update_buffer = (layers) => { for (const layer of layers) this.blit(layer); };
      this.watchText(screen);
      this.watchAudio();
      this.watchTimer();
    }

    // Counts the interrupts of the PC's timer (IRQ 0), for inspect().
    watchTimer() {
      this.timerInterrupts = 0;
      const cpu = this.cpu, raise = cpu.device_raise_irq;
      cpu.device_raise_irq = (irq) => {
        if (irq === 0) this.timerInterrupts++;
        raise.call(cpu, irq);
      };
    }

    // What the PC is doing: its time, its screen, its speed and its timer.
    inspect() {
      const { clock } = this.host;
      const timeMs = clock.now();
      const { width, height } = this.graphical ? this.picture : this.text.picture();
      const reload = this.cpu.devices.pit.counter_reload[0] || 0x10000;
      return {
        timeMs, frames: this.frameCount, instructions: clock.instructions, clockMips: clock.perMs / 1000,
        graphical: this.graphical, width, height,
        timerHz: Math.round(1193181.6666 / reload), timerInterrupts: this.timerInterrupts,
      };
    }

    // A copy of `length` bytes of the physical memory.
    readMemory(address, length) {
      if (!(address >= 0 && length >= 0 && address + length <= this.cpu.mem8.length)) {
        throw new Error("The range is outside the memory: " + address + " + " + length);
      }
      return this.cpu.mem8.slice(address, address + length);
    }

    registers() {
      const cpu = this.cpu;
      const out = {};
      ["eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi"].forEach((name, i) => { out[name] = cpu.reg32[i] >>> 0; });
      out.eip = cpu.instruction_pointer[0] >>> 0;
      out.cr0 = cpu.cr[0] >>> 0;
      out.protectedMode = !!(cpu.cr[0] & 1);
      out.paging = !!(cpu.cr[0] & 0x80000000);
      return out;
    }

    watchAudio() {
      let audio = this.audio = AudioMix.create();
      const on = (name, listener) => this.emulator.add_listener(name, listener);
      // What sounded before a change keeps the old setting.
      const change = (name, apply) => on(name, (value) => {
        audio = this.audio; // addAdlib() makes the mixer again
        audio.render(this.host.clock.now());
        apply(value);
      });
      this.dacOn = false;
      change("pcspeaker-enable", () => audio.speakerGate(true));
      change("pcspeaker-disable", () => audio.speakerGate(false));
      change("pcspeaker-update", ([mode, reload]) => audio.speakerTone(mode, reload));
      change("dac-tell-sampling-rate", (rate) => audio.dacRate(rate));
      on("dac-enable", () => { this.dacOn = true; });
      on("dac-disable", () => { this.dacOn = false; });
      on("dac-send-data", ([left, right]) => this.audio.dacData(left, right));
    }

    // Puts the FM synthesizer on the ports of the card: v86 has no FM sound.
    addAdlib(wasm) {
      const fm = Adlib.create(wasm, AudioMix.SAMPLE_RATE);
      this.fm = fm;
      this.audio = AudioMix.create(fm);
      const io = this.cpu.io, clock = this.host.clock, card = {};
      const status = () => {
        clock.idleMs += FM_READ_MS;
        return fm.status(clock.now());
      };
      const address = (bank) => (value) => fm.writeAddress(bank, value);
      const data = (bank) => (value) => {
        this.audio.render(clock.now());
        fm.writeData(bank, value, clock.now());
      };
      for (const base of [0x388, 0x220, 0x228]) {
        io.register_read(base, card, status);
        io.register_write(base, card, address(0));
        io.register_write(base + 1, card, data(0));
        if (base === 0x228) continue; // 228h and 229h are the first bank only
        io.register_write(base + 2, card, address(1));
        io.register_write(base + 3, card, data(1));
      }
    }

    // Plays the sound up to now, and takes more from the Sound Blaster. The card raises
    // its interrupt when it has given a whole block, so a program waits for the sound.
    feedAudio() {
      this.audio.render(this.host.clock.now());
      while (this.dacOn) {
        const waiting = this.audio.dacQueuedMs();
        if (waiting >= DAC_AHEAD_MS) break;
        this.emulator.bus.send("dac-request-data");
        if (this.audio.dacQueuedMs() <= waiting) break;
      }
    }

    // The sound since the last call: {left, right} at 48000 Hz, or null for silence.
    takeAudio() {
      return this.audio.take();
    }

    // Keeps the text cells and the font, to draw the text modes.
    watchText(screen) {
      const text = this.text = TextScreen.create();
      const also = (name, listener) => {
        const original = screen[name];
        screen[name] = function (...args) { listener(...args); return original.apply(this, args); };
      };
      also("set_size_text", (columns, rows) => text.setSize(columns, rows));
      also("put_char", (...args) => text.putChar(...args));
      also("set_font_bitmap", (height, width9, widthDouble, copy8th, bitmap) =>
        text.setFont(height, width9, widthDouble, copy8th, bitmap));
      also("set_font_page", (page) => text.setFontPage(page));
      also("update_cursor", (row, column) => text.setCursor(row, column));
      also("update_cursor_scanline", (start, end, on) => text.setCursorShape(start, end, on));
    }

    blit(layer) {
      const { width, height, rgba } = this.picture;
      const source = layer.image_data.data;
      const columns = Math.min(layer.buffer_width, width - layer.screen_x);
      const skip = Math.max(0, -layer.screen_x);
      for (let row = 0; row < layer.buffer_height; row++) {
        const y = layer.screen_y + row;
        if (y < 0 || y >= height || columns <= skip) continue;
        const from = ((layer.buffer_y + row) * layer.image_data.width + layer.buffer_x + skip) * 4;
        rgba.set(source.subarray(from, from + (columns - skip) * 4), (y * width + layer.screen_x + skip) * 4);
      }
    }

    // Runs 1/60 s of the machine's time. With draw: false the picture is not made again,
    // for a frame that nobody will see.
    async stepFrame({ draw = true } = {}) {
      if (this.busy) throw new Error("The machine is already running a step.");
      this.busy = true;
      try {
        const { clock, runTimers } = this.host;
        const end = (this.frameCount + 1) * 1000 / FRAMES_PER_SECOND;
        runTimers();
        const { hostNow } = this;
        const deadline = hostNow ? hostNow() + HOST_MS_PER_FRAME : 0;
        clock.now();
        const first = clock.instructions;
        let halted = 0, late = false;
        while (clock.now() < end) {
          // A host that is too slow for `mips` runs fewer instructions: the time of the
          // PC does not fall behind.
          if (hostNow && hostNow() >= deadline) {
            clock.idleMs += end - clock.now();
            runTimers();
            late = true;
            break;
          }
          const wait = this.cpu.main_loop();
          // A halted CPU runs no instructions: move the clock to the next event.
          if (this.cpu.in_hlt[0]) {
            const rest = Math.max(0.05, Math.min(wait, end - clock.now()));
            clock.idleMs += rest;
            halted += rest;
          }
          runTimers();
          this.feedAudio();
          await null; // lets the core put a new JIT module in place
        }
        if (hostNow) this.followHost(late, clock.instructions - first, 1000 / FRAMES_PER_SECOND - halted);
        this.feedAudio();
        // As a monitor does: draws a graphics mode and moves the retrace bits.
        const { vga } = this.cpu.devices;
        if (draw) vga.screen_fill_buffer(); else vga.update_vertical_retrace();
        this.frameCount++;
      } finally {
        this.busy = false;
      }
    }

    // Sets the rate of the clock after a frame. `late`: the host did not finish it;
    // it ran `instructions` for `busyMs` of the PC's time.
    followHost(late, instructions, busyMs) {
      const { clock } = this.host;
      if (!late) {
        if (clock.perMs < clock.maxPerMs) clock.setRate(Math.min(clock.maxPerMs, clock.perMs * RATE_RECOVERY));
        return;
      }
      const can = Math.max(LEAST_PER_MS, instructions / Math.max(1, busyMs) * RATE_MARGIN);
      // Far too fast: go there at once. Else move slowly, so one bad frame changes little.
      const next = can < clock.perMs / 2 ? can : clock.perMs * 0.7 + can * 0.3;
      clock.setRate(Math.min(clock.maxPerMs, next));
    }

    async stepFrames(count) {
      for (let i = 0; i < count; i++) await this.stepFrame();
    }

    // Emulated time since the start, in milliseconds.
    time() { return this.host.clock.now(); }

    // The rows of the text screen. Empty in graphics modes.
    screenText() {
      if (this.graphical) return [];
      return this.emulator.screen_adapter.get_text_screen().map((row) => row.trimEnd());
    }

    // The pixels of a graphics mode (RGBA), or null in text modes.
    screenPixels() {
      return this.graphical ? this.picture : null;
    }

    // What a monitor shows now, in every mode: {width, height, rgba}.
    display() {
      return this.graphical ? this.picture : this.text.picture();
    }

    // PS/2 set 1 scan codes, for example [0x1c, 0x9c] is Enter down and up.
    sendScancodes(codes) {
      for (const code of codes) this.emulator.bus.send("keyboard-code", code);
    }

    // Relative motion (down is positive) and the buttons: bit 0 left, 1 right, 2 middle.
    mouse(dx, dy, buttons) {
      // A click message always sends a packet: send it only for a change.
      if (buttons !== this.buttons) {
        this.buttons = buttons;
        this.emulator.bus.send("mouse-click", [!!(buttons & 1), !!(buttons & 4), !!(buttons & 2)]);
      }
      if (dx || dy) this.emulator.bus.send("mouse-delta", [dx, -dy]);
    }

    drive(drive) {
      checkDrive(drive);
      return this.cpu.devices.fdc.drives[drive];
    }

    insertFloppy(drive, bytes) {
      const device = this.drive(drive);
      checkFloppy(bytes);
      if (device.buffer) throw new Error("The drive has a floppy.");
      const buffer = toArrayBuffer(bytes);
      if (drive === 0) this.emulator.set_fda({ buffer }); else this.emulator.set_fdb({ buffer });
      this.host.runTimers();
      watch(device.buffer);
    }

    ejectFloppy(drive) {
      this.drive(drive).eject_disk();
    }

    // The floppy as it is now, or null for an empty drive.
    readFloppy(drive) {
      const buffer = this.drive(drive).buffer;
      return buffer ? new Uint8Array(buffer.buffer).slice() : null;
    }

    // The buffer of v86 for a hard disk (0: C:, 1: D:), or null.
    hardDiskDevice(unit) {
      if (!this.hardDisks[unit]) return null;
      const channel = this.cpu.devices.ide.primary;
      return (unit ? channel.slave : channel.master).buffer;
    }

    // A hard disk (0: C:, 1: D:) as it is now, or null without one.
    readHardDisk(unit = 0) {
      return this.hardDisks[unit] ? new Uint8Array(this.hardDisks[unit]).slice() : null;
    }

    // What the disks did since the last call: [{ kind, unit, operation }].
    takeActivity() {
      const devices = [["floppy", 0, this.drive(0).buffer], ["floppy", 1, this.drive(1).buffer],
        ["hdd", 0, this.hardDiskDevice(0)], ["hdd", 1, this.hardDiskDevice(1)]];
      const activity = [];
      for (const [kind, unit, disk] of devices) {
        if (!disk || !disk.activity) continue;
        activity.push({ kind, unit, operation: disk.activity });
        disk.activity = null;
      }
      return activity;
    }

    // Runs "action" with the contents of the hard disks and the CD left out of the state:
    // a state that is saved does not hold them, and a load does not change them.
    async withoutDisks(action) {
      const { primary, secondary } = this.cpu.devices.ide;
      const buffers = [primary, secondary].filter(Boolean)
        .flatMap((channel) => [channel.master.buffer, channel.slave.buffer]).filter(Boolean);
      for (const buffer of buffers) {
        buffer.get_state = () => [buffer.byteLength, new Uint8Array(0)];
        buffer.set_state = () => {};
      }
      try {
        return await action();
      } finally {
        for (const buffer of buffers) { delete buffer.get_state; delete buffer.set_state; }
      }
    }

    // The state of the machine. Load it into a machine with the same memory and disks.
    // With disks: false the state does not hold the hard disks and the CD: the machine
    // that loads it must have them as they were.
    async saveState({ disks = true } = {}) {
      const { clock } = this.host;
      clock.now();
      const save = () => this.emulator.save_state();
      const state = await (disks ? save() : this.withoutDisks(save));
      clock.setRate(clock.maxPerMs); // a saved time is read at the full rate
      return {
        state,
        frameCount: this.frameCount,
        instructions: clock.instructions,
        idleMs: clock.idleMs,
        disks,
        // v86 does not know the sound of the machine: it goes beside its state.
        sound: { dacOn: this.dacOn, audio: this.audio.getState(), fm: this.fm ? this.fm.getState() : null },
      };
    }

    async loadState(snapshot) {
      const { clock, timers } = this.host;
      // The clock must be set first: v86 reads it while it restores.
      clock.perMs = clock.maxPerMs;
      clock.instructions = snapshot.instructions;
      clock.idleMs = snapshot.idleMs;
      clock.last = clock.counter();
      this.frameCount = snapshot.frameCount;
      timers.length = 0;
      const restore = () => this.emulator.restore_state(snapshot.state);
      await (snapshot.disks === false ? this.withoutDisks(restore) : restore());
      // A full state brings new buffers for the disks.
      this.hardDisks = this.hardDisks.map((bytes, unit) => bytes && this.hardDiskDevice(unit).buffer);
      for (const drive of this.cpu.devices.fdc.drives) watch(drive.buffer);
      this.buttons = 0;
      const { sound } = snapshot;
      this.audio.reset();
      this.audio.setState(sound.audio, clock.now());
      this.dacOn = sound.dacOn;
      if (this.fm && sound.fm) this.fm.setState(sound.fm);
    }

    // FNV-1a of the RAM and the CPU registers.
    stateHash() {
      const memory = new Uint8Array(this.cpu.wasm_memory.buffer, this.cpu.mem8.byteOffset, this.cpu.mem8.length);
      let hash = 0x811c9dc5;
      const add = (value) => { hash = Math.imul(hash ^ value, 0x01000193) >>> 0; };
      for (let i = 0; i < memory.length; i++) add(memory[i]);
      for (const register of this.cpu.reg32) add(register);
      add(this.cpu.instruction_pointer[0]);
      return hash.toString(16).padStart(8, "0");
    }

    peek8(address) { return this.cpu.mem8[address]; }

    // The parts of "floppyA", "floppyB", "hardDisk" or "hardDisk2" that the guest wrote
    // since the last call:
    // { bytes: the whole disk (a view, not a copy), chunks: [index] }, or null.
    takeChanges(name) {
      const disk = name.startsWith("hardDisk")
        ? this.hardDiskDevice(name === "hardDisk" ? 0 : 1)
        : this.drive(name === "floppyA" ? 0 : 1).buffer;
      if (!disk || !disk.changed || !disk.changed.size) return null;
      const chunks = Array.from(disk.changed).sort((a, b) => a - b);
      disk.changed.clear();
      return { bytes: new Uint8Array(disk.buffer), chunks };
    }

    insertCdrom(bytes) {
      this.emulator.set_cdrom({ buffer: toArrayBuffer(bytes) });
      this.host.runTimers();
    }

    ejectCdrom() {
      this.emulator.eject_cdrom();
      this.host.runTimers();
    }

    // A power cycle: the PC boots again. The disks keep their contents.
    reset() {
      const clock = this.host.clock;
      clock.now(); // count the instructions that ran up to now
      // The CPU starts its instruction counter again, and v86 reads the time while it
      // restarts: the clock stands still until the restart is done.
      clock.cpu = null;
      this.emulator.restart();
      this.audio.reset();
      if (this.fm) this.fm.reset();
      this.dacOn = false;
      clock.cpu = this.cpu;
      clock.last = clock.counter();
      this.host.runTimers();
    }

    async destroy() {
      this.host.clock.cpu = null;
      await this.emulator.destroy();
    }
  }

  const api = { create, DEFAULT_MIPS, DEFAULT_MEMORY_MB, DEFAULT_TIME, FRAMES_PER_SECOND, FLOPPY_SIZES };
  root.V86_PCMachine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
