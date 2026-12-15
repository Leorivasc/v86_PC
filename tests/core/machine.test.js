"use strict";
// V86_PCMachine with the real core, in Node.

const assert = require("node:assert/strict");
const sectors = require("./boot_sectors.js");
const { test, run, boot, waitFor, coreFiles, PCMachine } = require("./harness.js");

const firstLine = (machine) => machine.screenText()[0] || "";
const bytesAt = (machine, address, count) => Array.from({ length: count }, (_, i) => machine.peek8(address + i));

test("a boot sector runs and writes to the text screen", async () => {
  const machine = await boot({ floppyA: sectors.print("V86_PC OK") });
  await waitFor(machine, () => firstLine(machine) === "V86_PC OK");
  assert.equal(machine.screenPixels(), null);
});

test("a text mode is drawn with the VGA font and the colors", async () => {
  const machine = await boot({ floppyA: sectors.print("I") });
  await waitFor(machine, () => firstLine(machine) === "I");
  await machine.stepFrames(2);
  const picture = machine.display();
  assert.deepEqual([picture.width, picture.height], [720, 400]);
  const lit = (left, right) => {
    let count = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = left; x < right; x++) if (picture.rgba[(y * picture.width + x) * 4] === 168) count++;
    }
    return count / ((right - left) * 16);
  };
  // "I" is light gray on black; the next cell is empty.
  assert.ok(lit(0, 9) > 0.15 && lit(0, 9) < 0.6, "character cell: " + lit(0, 9));
  assert.equal(lit(9, 18), 0);
});

test("keys reach the BIOS", async () => {
  const machine = await boot({ floppyA: sectors.echo() });
  await waitFor(machine, () => machine.screenText().join("").includes("Booting from Floppy"));
  await machine.stepFrames(30);
  machine.sendScancodes([0x23, 0xa3, 0x17, 0x97]); // h, i
  await waitFor(machine, () => machine.screenText().join("\n").includes("hi"), 120);
});

test("a program enters 32-bit protected mode and writes above 1 MB", async () => {
  const machine = await boot({ floppyA: sectors.protectedMode() });
  await waitFor(machine, () => machine.peek8(0x100004) === 0xf0);
  assert.deepEqual(bytesAt(machine, 0x100000, 8), [0x78, 0x56, 0x34, 0x12, 0xf0, 0xac, 0x68, 0x24]);
});

test("a VGA graphics mode gives pixels", async () => {
  const machine = await boot({ floppyA: sectors.halfWhite() });
  const pixel = (p, x, y) => Array.from(p.rgba.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 3));
  await waitFor(machine, () => {
    const p = machine.screenPixels();
    return !!p && p.width === 320 && pixel(p, 10, 10)[0] === 255;
  });
  const picture = machine.screenPixels();
  assert.deepEqual([picture.width, picture.height], [320, 200]);
  assert.deepEqual(pixel(picture, 319, 99), [255, 255, 255]);
  assert.deepEqual(pixel(picture, 0, 100), [0, 0, 0]);
  assert.deepEqual(machine.screenText(), []);
});

test("a frame that is not drawn keeps the old picture, and a drawn frame shows the new one", async () => {
  const machine = await boot({ floppyA: sectors.halfWhite() });
  const lit = () => (machine.screenPixels() ? machine.screenPixels().rgba.filter((v, i) => i % 4 !== 3 && v).length : 0);
  for (let i = 0; i < 300; i++) await machine.stepFrame({ draw: false });
  assert.equal(lit(), 0);
  await machine.stepFrame();
  assert.ok(lit() > 0, "pixels after a drawn frame");
});

test("the BIOS clock starts at the given time", async () => {
  const machine = await boot({ floppyA: sectors.clockDate(), time: Date.UTC(1992, 3, 6, 12) });
  await waitFor(machine, () => machine.peek8(0x501) !== 0);
  assert.deepEqual(bytesAt(machine, 0x500, 4), [0x92, 0x19, 0x06, 0x04]);
});

test("the machine does not change the host's clock", async () => {
  const before = Date.now();
  const machine = await boot({ floppyA: sectors.print("x"), time: Date.UTC(1990, 0, 1) });
  await machine.stepFrames(10);
  assert.ok(Date.now() >= before && Date.now() - before < 60000);
});

test("the same start and the same input give the same state", async () => {
  const hashes = [];
  for (const codes of [[0x23, 0xa3], [0x23, 0xa3], [0x17, 0x97]]) {
    const machine = await boot({ floppyA: sectors.echo() });
    await machine.stepFrames(400);
    machine.sendScancodes(codes);
    await machine.stepFrames(30);
    hashes.push(machine.stateHash());
  }
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[0], hashes[2]);
});

test("mips sets how many instructions one frame runs", async () => {
  const counts = [];
  for (const mips of [6, 24]) {
    // An endless loop: inc ax; jmp
    const machine = await boot({ floppyA: sectors.floppy([0x40, 0xeb, 0xfd]), mips });
    await machine.stepFrames(400);
    const before = machine.host.clock.instructions;
    await machine.stepFrames(60);
    counts.push(machine.host.clock.instructions - before);
  }
  // 60 frames are one second. One step of the core can pass the end by about 100 000.
  assert.ok(Math.abs(counts[0] - 6e6) < 3e5, "6 MIPS ran " + counts[0]);
  assert.ok(Math.abs(counts[1] - 24e6) < 3e5, "24 MIPS ran " + counts[1]);
});

test("a host that is too slow runs fewer instructions and keeps the time", async () => {
  // A host clock that gives each frame room for only a few slices of the CPU.
  let host = 0;
  const machine = await boot({ floppyA: sectors.floppy([0x40, 0xeb, 0xfd]), mips: 10000, hostNow: () => (host += 3) });
  await machine.stepFrames(60);
  assert.ok(Math.abs(machine.time() - 1000) < 1, "one second in 60 frames: " + machine.time());
  assert.ok(machine.host.clock.instructions < 10000 * 1000 * 1000 / 2, "not the full quota");
});

test("inspect reports the time, the screen and the interrupts of the timer", async () => {
  const machine = await boot({ floppyA: sectors.timerTicks(1193), mips: 20 });
  await machine.stepFrames(400);
  const before = machine.inspect();
  await machine.stepFrames(60);
  const after = machine.inspect();
  assert.ok(Math.abs(after.timeMs - before.timeMs - 1000) < 2);
  assert.equal(after.frames - before.frames, 60);
  assert.equal(after.timerHz, 1000);
  assert.ok(Math.abs(after.timerInterrupts - before.timerInterrupts - 1000) < 20);
  assert.equal(after.clockMips, 20);
  assert.equal(after.graphical, false);
});

test("memory and registers can be read, and a length past the end is refused", async () => {
  const machine = await boot({ floppyA: sectors.protectedMode() });
  await waitFor(machine, () => machine.peek8(0x100004) === 0xf0);
  assert.deepEqual(Array.from(machine.readMemory(0x100000, 4)), [0x78, 0x56, 0x34, 0x12]);
  const registers = machine.registers();
  assert.equal(registers.protectedMode, true);
  assert.deepEqual(Object.keys(registers).slice(0, 9), ["eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi", "eip"]);
  assert.throws(() => machine.readMemory(8 * 1024 * 1024 - 2, 4), /outside the memory/);
  assert.throws(() => machine.readMemory(-1, 1), /outside the memory/);
});

// A host that runs `perMs` instructions in a millisecond, on a PC that asks for more.
async function slowHost(perMs) {
  let machine = null, speed = perMs;
  let time = 0, seen = 0;
  const hostNow = () => {
    if (!machine) return 0;
    machine.time(); // counts the instructions that ran
    const { instructions } = machine.host.clock;
    time += (instructions - seen) / speed;
    seen = instructions;
    return time;
  };
  machine = await boot({ floppyA: sectors.timerTicks(1193), mips: 150, hostNow });
  const ticks = () => machine.peek8(0x500) | (machine.peek8(0x501) << 8);
  // Runs one second of the PC's time.
  const second = async () => {
    const before = { ticks: ticks(), instructions: machine.host.clock.instructions, time: machine.time() };
    await machine.stepFrames(60);
    return {
      ticks: (ticks() - before.ticks) & 0xffff,
      instructions: machine.host.clock.instructions - before.instructions,
      time: machine.time() - before.time,
    };
  };
  await machine.stepFrames(400); // the BIOS boots
  return { second, setSpeed: (value) => { speed = value; } };
}

test("on a slow host the timer of the PC still gives its interrupts", async () => {
  const pc = await slowHost(20000);
  const { ticks, time } = await pc.second();
  assert.ok(Math.abs(time - 1000) < 20, "one second in 60 frames: " + time);
  assert.ok(ticks >= 850, "1000 a second were asked for: " + ticks);
});

test("a host that gets faster again runs more instructions again", async () => {
  const pc = await slowHost(20000);
  const slow = await pc.second();
  pc.setSpeed(1e9);
  await pc.second();
  const fast = await pc.second();
  assert.ok(slow.instructions < 30e6, "slow: " + slow.instructions);
  assert.ok(Math.abs(fast.instructions - 150e6) < 3e6, "fast: " + fast.instructions);
});

test("a host that is fast enough is not changed by its own clock", async () => {
  const run = async (options) => {
    const machine = await boot(Object.assign({ floppyA: sectors.floppy([0x40, 0xeb, 0xfd]), mips: 6 }, options));
    await machine.stepFrames(30);
    return machine.stateHash();
  };
  assert.equal(await run({ hostNow: () => 0 }), await run({}));
});

test("a saved state goes back and then repeats the same run", async () => {
  const machine = await boot({ floppyA: sectors.echo() });
  await machine.stepFrames(400);
  const snapshot = await machine.saveState();
  const saved = machine.stateHash();
  const play = async () => {
    machine.sendScancodes([0x23, 0xa3]);
    await machine.stepFrames(60);
    return machine.stateHash();
  };
  const first = await play();
  assert.notEqual(first, saved);
  await machine.loadState(snapshot);
  assert.equal(machine.stateHash(), saved);
  assert.equal(await play(), first);
});

test("a saved state brings the machine's time back", async () => {
  const machine = await boot({ floppyA: sectors.timeStamp() });
  await machine.stepFrames(100);
  const snapshot = await machine.saveState();
  const time = machine.time(), hash = machine.stateHash();
  await machine.stepFrames(10);
  await machine.loadState(snapshot);
  assert.equal(machine.time(), time);
  assert.equal(machine.stateHash(), hash);
  await machine.stepFrames(1);
  assert.ok(machine.time() > time, "the machine runs on");
});

// A program that reads the CPU's cycle counter shows any change in the timing.
async function runFrom(snapshot, options) {
  const machine = await boot(options);
  await machine.loadState(snapshot);
  await machine.stepFrames(10);
  return machine.stateHash();
}

test("a saved state gives the same run in every new machine", async () => {
  const options = { floppyA: sectors.timeStamp() };
  const machine = await boot(options);
  await machine.stepFrames(100);
  const snapshot = await machine.saveState();
  assert.equal(await runFrom(snapshot, options), await runFrom(snapshot, options));
});

test("without the JIT a loaded state repeats the original run exactly", async () => {
  const machine = await boot({ floppyA: sectors.timeStamp(), jit: false });
  await machine.stepFrames(100);
  const snapshot = await machine.saveState();
  await machine.stepFrames(10);
  const first = machine.stateHash();
  for (let i = 0; i < 2; i++) {
    await machine.loadState(snapshot);
    await machine.stepFrames(10);
    assert.equal(machine.stateHash(), first);
  }
});

test("a program that reads the time gives the same state in two machines", async () => {
  const hashes = [];
  for (let i = 0; i < 2; i++) {
    const machine = await boot({ floppyA: sectors.timeStamp() });
    await machine.stepFrames(200);
    hashes.push(machine.stateHash());
  }
  assert.equal(hashes[0], hashes[1]);
});

test("the guest writes to the floppy and the host reads it back", async () => {
  const image = sectors.writeSector(0);
  const machine = await boot({ floppyA: image });
  await waitFor(machine, () => machine.readFloppy(0)[512 + 510] === 0x55);
  assert.deepEqual(machine.readFloppy(0).subarray(512, 1024), image.subarray(0, 512));
  assert.equal(image[512 + 510], 0, "the caller's image must not change");
});

test("the guest writes to the hard disk and the host reads it back", async () => {
  const image = sectors.writeSector(0x80);
  const machine = await boot({ floppyA: image, hardDisk: new Uint8Array(4 * 1024 * 1024) });
  await waitFor(machine, () => machine.readHardDisk()[512 + 510] === 0x55);
  assert.deepEqual(machine.readHardDisk().subarray(512, 1024), image.subarray(0, 512));
});

test("a machine without a hard disk has none to read", async () => {
  const machine = await boot({});
  assert.equal(machine.readHardDisk(), null);
});

test("a snapshot without disks is small, and leaves the hard disk of the new PC as it is", async () => {
  const options = () => ({ floppyA: sectors.echo(), hardDisk: new Uint8Array(16 * 1024 * 1024).fill(1) });
  const first = await boot(options());
  await first.stepFrames(200);
  first.sendScancodes([0x23, 0xa3]); // h
  await first.stepFrames(10);
  const snapshot = await first.saveState({ disks: false });
  assert.ok(snapshot.state.byteLength < 16 * 1024 * 1024, "state of " + snapshot.state.byteLength);

  const disk = new Uint8Array(16 * 1024 * 1024).fill(2);
  const second = await boot({ floppyA: sectors.echo(), hardDisk: disk });
  await second.loadState(snapshot);
  await second.stepFrames(5);

  assert.ok(second.screenText().join("\n").includes("h"));
  assert.equal(second.readHardDisk(0)[1000], 2);
});

test("after a load the hard disk that is read is the one of the state", async () => {
  const machine = await boot({ hardDisk: new Uint8Array(4 * 1024 * 1024).fill(7) });
  await machine.stepFrames(5);
  const snapshot = await machine.saveState();
  await machine.loadState(snapshot);
  machine.hardDiskDevice(0).set(0, new Uint8Array(512).fill(8), () => {});
  assert.equal(machine.readHardDisk(0)[0], 8);
});

test("a floppy that a loaded state brings is watched for writes", async () => {
  const first = await boot({ floppyA: sectors.print("A") });
  await first.stepFrames(5);
  const second = await boot({});
  await second.loadState(await first.saveState());
  second.drive(0).buffer.set(0, new Uint8Array(512), () => {});
  assert.ok(second.takeChanges("floppyA"));
});

test("a snapshot keeps the tone of the speaker", async () => {
  const first = await boot({ floppyA: sectors.speakerTone() });
  await first.stepFrames(200);
  const second = await boot({ floppyA: sectors.speakerTone() });
  await second.loadState(await first.saveState());
  second.takeAudio();
  await second.stepFrames(5);
  const sound = second.takeAudio();
  assert.ok(sound && sound.left.some((value) => value !== 0), "the tone sounds");
});

test("floppies go in and out of a drive", async () => {
  const machine = await boot({});
  assert.equal(machine.readFloppy(0), null);
  const image = sectors.print("A");
  machine.insertFloppy(0, image);
  assert.deepEqual(machine.readFloppy(0), image);
  assert.throws(() => machine.insertFloppy(0, image), /has a floppy/);
  machine.ejectFloppy(0);
  assert.equal(machine.readFloppy(0), null);
});

test("wrong floppy sizes and drives are refused", async () => {
  const machine = await boot({});
  assert.throws(() => machine.insertFloppy(0, new Uint8Array(1000)), /Not a floppy image: 1000 bytes/);
  assert.throws(() => machine.insertFloppy(2, sectors.print("A")), /Unknown floppy drive: 2/);
  await assert.rejects(PCMachine.create(Object.assign(coreFiles(), { floppyA: new Uint8Array(0) })), /Not a floppy image/);
});

test("creation needs the core files and a speed above zero", async () => {
  await assert.rejects(PCMachine.create({}), /Missing option: coreFactory/);
  await assert.rejects(PCMachine.create(Object.assign(coreFiles(), { bios: null })), /Missing option: bios/);
  await assert.rejects(PCMachine.create(Object.assign(coreFiles(), { mips: 0 })), /mips/);
});

test("the mouse sends movement and buttons to the PS/2 port", async () => {
  const machine = await boot({ floppyA: sectors.mouseBytes() });
  await waitFor(machine, () => machine.peek8(0x500) === 0xfa); // the mouse says "ready"
  machine.mouse(10, 5, 0); // right 10, down 5
  await machine.stepFrames(5);
  assert.deepEqual(bytesAt(machine, 0x501, 3), [0x28, 10, 0xfb]);
  machine.mouse(0, 0, 1); // left button down
  await machine.stepFrames(5);
  assert.deepEqual(bytesAt(machine, 0x504, 3), [0x09, 0, 0]);
});

test("reset boots the PC again and keeps the disks", async () => {
  const machine = await boot({ floppyA: sectors.echo(), hardDisk: new Uint8Array(4 * 1024 * 1024) });
  await waitFor(machine, () => machine.screenText().join("\n").includes("Booting from Floppy"), 120);
  await machine.stepFrames(30);
  machine.sendScancodes([0x23, 0xa3, 0x17, 0x97]); // h, i
  await waitFor(machine, () => machine.screenText().join("\n").includes("hi"), 120);
  machine.readHardDisk(); // the disk is there before the reset
  const before = machine.time();
  machine.reset();
  await machine.stepFrames(1);
  assert.ok(machine.time() - before < 100, "the clock does not jump: " + (machine.time() - before));
  await waitFor(machine, () => {
    const text = machine.screenText().join("\n");
    return text.includes("Booting from Floppy") && !text.includes("hi");
  }, 300);
  assert.equal(machine.readHardDisk().length, 4 * 1024 * 1024);
  assert.equal(machine.readFloppy(0).length, sectors.FLOPPY_BYTES);
});
test("the machine reports the parts of the disks that the guest wrote, once", async () => {
  const floppy = sectors.writeSector(0x80);
  const machine = await boot({ floppyA: floppy, hardDisk: new Uint8Array(4 * 1024 * 1024) });
  assert.equal(machine.takeChanges("hardDisk"), null);
  await waitFor(machine, () => machine.readHardDisk()[512 + 510] === 0x55);
  const changes = machine.takeChanges("hardDisk");
  assert.deepEqual(changes.chunks, [0]);
  assert.equal(changes.bytes.length, 4 * 1024 * 1024);
  assert.equal(changes.bytes[512 + 510], 0x55);
  assert.equal(machine.takeChanges("hardDisk"), null);
  assert.equal(machine.takeChanges("floppyA"), null);
});

test("writes to a floppy are reported, also to one that was inserted later", async () => {
  const machine = await boot({ floppyA: sectors.writeSector(0x00) });
  await waitFor(machine, () => machine.readFloppy(0)[512 + 510] === 0x55);
  assert.deepEqual(machine.takeChanges("floppyA").chunks, [0]);
  machine.ejectFloppy(0);
  assert.equal(machine.takeChanges("floppyA"), null);
  machine.insertFloppy(0, sectors.writeSector(0x00));
  machine.reset();
  await waitFor(machine, () => machine.readFloppy(0)[512 + 510] === 0x55, 300);
  assert.deepEqual(machine.takeChanges("floppyA").chunks, [0]);
});

test("a CD goes in and out while the machine runs", async () => {
  const machine = await boot({});
  machine.insertCdrom(new Uint8Array(4096));
  assert.equal(machine.cpu.devices.cdrom.buffer.byteLength, 4096);
  machine.ejectCdrom();
  assert.ok(!machine.cpu.devices.cdrom.buffer);
});

test("a second hard disk is D: and keeps its own writes; without a first one it is not there", async () => {
  const hardDisk = new Uint8Array(1024 * 1024), hardDisk2 = new Uint8Array(2 * 1024 * 1024);
  const machine = await boot({ floppyA: sectors.writeSector(0x81), hardDisk, hardDisk2 });
  await waitFor(machine, () => machine.readHardDisk(1)[512 + 510] === 0x55);
  assert.equal(machine.readHardDisk(0)[512 + 510], 0);
  assert.equal(machine.takeChanges("hardDisk"), null);
  assert.deepEqual(machine.takeChanges("hardDisk2").chunks, [0]);
  assert.equal((await boot({ hardDisk2 })).readHardDisk(1), null);
});

test("the machine reports what the disks did, once", async () => {
  const machine = await boot({ floppyA: sectors.writeSector(0x80), hardDisk: new Uint8Array(1024 * 1024) });
  await waitFor(machine, () => machine.readHardDisk()[512 + 510] === 0x55);
  const activity = machine.takeActivity().map((a) => a.kind + a.unit + ":" + a.operation);
  assert.ok(activity.includes("floppy0:read") && activity.includes("hdd0:write"), activity.join());
  assert.deepEqual(machine.takeActivity(), []);
});

run();
