"use strict";
// Tiny boot sectors, assembled by hand, so that the tests need no other software.

const FLOPPY_BYTES = 1474560;
const ORIGIN = 0x7c00;
const HALT = [0xf4, 0xeb, 0xfd]; // hlt; jmp to the hlt

function floppy(code) {
  if (code.length > 510) throw new Error("Boot sector too long.");
  const image = new Uint8Array(FLOPPY_BYTES);
  image.set(code, 0);
  image[510] = 0x55;
  image[511] = 0xaa;
  return image;
}

const word = (value) => [value & 0xff, value >> 8];

// Text mode 3, then writes the message straight to video memory.
function print(message) {
  const head = (address) => [
    0xb8, 0x03, 0x00, 0xcd, 0x10,       // mov ax,3; int 10h
    0x31, 0xc0, 0x8e, 0xd8,             // ds = 0
    0xb8, 0x00, 0xb8, 0x8e, 0xc0,       // es = B800
    0x31, 0xff, 0xfc,                   // di = 0; cld
    0xbe, ...word(address),             // mov si,message
    0xb4, 0x07,                         // mov ah,7
    0xac, 0x84, 0xc0, 0x74, 0x03,       // lodsb; test al,al; jz end
    0xab, 0xeb, 0xf8,                   // stosw; jmp lodsb
    ...HALT,
  ];
  const address = ORIGIN + head(0).length;
  return floppy([...head(address), ...Buffer.from(message, "latin1"), 0]);
}

// Shows every key that the BIOS returns.
const echo = () => floppy([
  0x30, 0xe4, 0xcd, 0x16,               // ah = 0; int 16h (wait for a key)
  0xb4, 0x0e, 0xcd, 0x10,               // ah = 0Eh; int 10h (show it)
  0xeb, 0xf6,
]);

// Shows one letter for each function key: the low 4 bits of its BIOS scan code, from "A".
// F1 to F12 show "LMNOPABCDEFG".
const functionKeys = () => floppy([
  0xb4, 0x10, 0xcd, 0x16,               // ah = 10h; int 16h (wait for a key, F11 and F12 too)
  0x88, 0xe0, 0x24, 0x0f, 0x04, 0x41,   // al = (scan code & 0Fh) + "A"
  0xb4, 0x0e, 0xcd, 0x10,               // ah = 0Eh; int 10h (show it)
  0xeb, 0xf0,
]);

// A tone of about 1000 Hz on the PC speaker: channel 2 of the timer, then port 61h.
const speakerTone = () => floppy([
  0xb0, 0xb6, 0xe6, 0x43,               // channel 2, both bytes, square wave
  0xb0, 0xa9, 0xe6, 0x42, 0xb0, 0x04, 0xe6, 0x42, // divider 04A9h = 1193
  0xe4, 0x61, 0x0c, 0x03, 0xe6, 0x61,   // gate and speaker on
  ...HALT,
]);

// Sets timer 0 to 1193182 / `divisor` interrupts a second and counts them in the word at
// 0500h, while it runs a busy loop.
function timerTicks(divisor) {
  const code = (handler) => [
    0xfa, 0x31, 0xc0, 0x8e, 0xd8,                   // cli; ds = 0
    0xc7, 0x06, 0x20, 0x00, ...word(handler), 0xa3, 0x22, 0x00, // int 8 (IRQ 0)
    0xb0, 0x34, 0xe6, 0x43,                         // channel 0, both bytes, rate
    0xb0, divisor & 0xff, 0xe6, 0x40, 0xb0, divisor >> 8, 0xe6, 0x40,
    0xfb, 0x40, 0xeb, 0xfd,                         // sti; inc ax; jmp
  ];
  const handler = ORIGIN + code(0).length;
  return floppy([...code(handler),
    0x50, 0xff, 0x06, 0x00, 0x05,                   // push ax; inc word [500h]
    0xb0, 0x20, 0xe6, 0x20, 0x58, 0xcf,             // end of interrupt; pop ax; iret
  ]);
}

// Plays `count` bytes of value F0h at 11025 Hz on the Sound Blaster (8 bits, DMA 1,
// IRQ 5), and shows "D" after the interrupt that ends the block.
function soundBlaster(count) {
  const out = (port, value) => (port < 256 ? [0xb0, value, 0xe6, port] : [0xba, ...word(port), 0xb0, value, 0xee]);
  const dsp = (value) => out(0x22c, value);
  const code = (handler) => [
    0x31, 0xc0, 0x8e, 0xd8, 0x8e, 0xc0,                   // ax = ds = es = 0
    0xc7, 0x06, 0x34, 0x00, ...word(handler), 0xa3, 0x36, 0x00, // int 0Dh (IRQ 5)
    0xbf, 0x00, 0x20, 0xb9, ...word(count), 0xb0, 0xf0, 0xfc, 0xf3, 0xaa, // the samples at 2000h
    0xe4, 0x21, 0x24, 0xdf, 0xe6, 0x21,                   // unmask IRQ 5
    ...out(0x226, 1), ...out(0x226, 0),                   // reset the DSP
    0xba, 0x2a, 0x02, 0xec, 0x3c, 0xaa, 0x75, 0xfb,       // wait for AAh
    ...out(0x0a, 5), ...out(0x0c, 0), ...out(0x0b, 0x49), // DMA 1: one block, from memory
    ...out(0x02, 0x00), ...out(0x02, 0x20), ...out(0x83, 0),
    ...out(0x03, (count - 1) & 0xff), ...out(0x03, (count - 1) >> 8), ...out(0x0a, 1),
    ...dsp(0xd1), ...dsp(0x40), ...dsp(0xa5),             // speaker on; 11025 Hz
    ...dsp(0x14), ...dsp((count - 1) & 0xff), ...dsp((count - 1) >> 8),
    0xfb, 0x80, 0x3e, 0x00, 0x05, 0x01, 0x75, 0xf9,       // sti; wait for [500h] = 1
    0xb8, 0x44, 0x0e, 0xcd, 0x10,                         // show "D"
    ...HALT,
  ];
  const handler = ORIGIN + code(0).length;
  return floppy([...code(handler),
    0x50, 0x52, 0xc6, 0x06, 0x00, 0x05, 0x01,             // push ax, dx; [500h] = 1
    0xba, 0x2e, 0x02, 0xec, 0xb0, 0x20, 0xe6, 0x20,       // acknowledge the card and the PIC
    0x5a, 0x58, 0xcf,                                     // pop dx, ax; iret
  ]);
}

// Writes one register of the AdLib card (ports 388h and 389h).
const fm = (register, value) => [0xba, 0x88, 0x03, 0xb0, register, 0xee, 0x42, 0xb0, value, 0xee];

// Plays one note on the first FM channel: block 4, F-number 198h (about 310 Hz), a pure sine
// (the modulator is silent).
const fmNote = () => floppy([
  ...fm(0x20, 0x01), ...fm(0x40, 0x3f), ...fm(0x60, 0xf0), ...fm(0x80, 0x07),
  ...fm(0x23, 0x21), ...fm(0x43, 0x00), ...fm(0x63, 0xf0), ...fm(0x83, 0x07),
  ...fm(0xa0, 0x98), ...fm(0xb0, 0x31),
  ...HALT,
]);

// The usual way of a game to find the card: start timer 1 and look at the status. Shows "Y"
// when the status is 00h before and C0h after, else "N".
function fmDetect() {
  const status = [0xba, 0x88, 0x03, 0xec, 0x24, 0xe0]; // al = status & E0h
  return floppy([
    ...fm(0x04, 0x60), ...fm(0x04, 0x80), ...status, 0x88, 0xc3,   // bl = status before
    ...fm(0x02, 0xff), ...fm(0x04, 0x21),
    0xba, 0x88, 0x03, 0xb9, 0xc8, 0x00, 0xec, 0xe2, 0xfd,          // read the status 200 times
    ...status, 0x88, 0xc7,                                         // bh = status after
    ...fm(0x04, 0x60), ...fm(0x04, 0x80),
    0xb0, 0x4e, 0x81, 0xfb, 0x00, 0xc0, 0x75, 0x02, 0xb0, 0x59,    // "Y" if bx = C000h, else "N"
    0xb4, 0x0e, 0xcd, 0x10,
    ...HALT,
  ]);
}

// Enters 32-bit protected mode and writes two values above 1 MB.
function protectedMode() {
  const code = (gdtr, entry) => [
    0xfa, 0x31, 0xc0, 0x8e, 0xd8,       // cli; ds = 0
    0x0f, 0x01, 0x16, ...word(gdtr),    // lgdt [gdtr]
    0x0f, 0x20, 0xc0, 0x0c, 0x01, 0x0f, 0x22, 0xc0, // set CR0.PE
    0xea, ...word(entry), 0x08, 0x00,   // jmp 0008:entry
    // 32-bit code from here
    0x66, 0xb8, 0x10, 0x00, 0x8e, 0xd8, // ds = data selector
    0xb8, 0x78, 0x56, 0x34, 0x12,       // mov eax,12345678h
    0xa3, 0x00, 0x00, 0x10, 0x00,       // mov [100000h],eax
    0x01, 0xc0,                         // add eax,eax
    0xa3, 0x04, 0x00, 0x10, 0x00,       // mov [100004h],eax
    ...HALT,
  ];
  const entry = ORIGIN + code(0, 0).indexOf(0x66);
  const gdt = ORIGIN + code(0, 0).length;
  const table = [
    0, 0, 0, 0, 0, 0, 0, 0,
    0xff, 0xff, 0, 0, 0, 0x9a, 0xcf, 0, // code, 32-bit, 4 GB
    0xff, 0xff, 0, 0, 0, 0x92, 0xcf, 0, // data, 32-bit, 4 GB
  ];
  const gdtr = gdt + table.length;
  return floppy([...code(gdtr, entry), ...table, ...word(table.length - 1), ...word(gdt), 0, 0]);
}

// VGA mode 13h: the top half white, the bottom half black.
const halfWhite = () => floppy([
  0xb8, 0x13, 0x00, 0xcd, 0x10,         // mode 13h (320x200)
  0xb8, 0x00, 0xa0, 0x8e, 0xc0,         // es = A000
  0x31, 0xff, 0xfc, 0xb0, 0x0f,         // di = 0; cld; al = white
  0xb9, 0x00, 0x7d, 0xf3, 0xaa,         // 32000 times stosb
  ...HALT,
]);

// Stores the date of the BIOS clock at 500h (BCD: year word, then day and month).
const clockDate = () => floppy([
  0x31, 0xc0, 0x8e, 0xd8,
  0xb4, 0x04, 0xcd, 0x1a,               // int 1Ah, read date
  0x89, 0x0e, 0x00, 0x05,               // [500h] = cx
  0x89, 0x16, 0x02, 0x05,               // [502h] = dx
  ...HALT,
]);

// Turns the PS/2 mouse on and stores every byte that it sends from 500h.
const mouseBytes = () => floppy([
  0xfa, 0x31, 0xc0, 0x8e, 0xd8,
  0xb0, 0xa8, 0xe6, 0x64,               // enable the mouse port
  0xb0, 0xd4, 0xe6, 0x64,               // next byte goes to the mouse
  0xb0, 0xf4, 0xe6, 0x60,               // start sending
  0xbf, 0x00, 0x05,                     // di = 500h
  0xe4, 0x64, 0x24, 0x21, 0x3c, 0x21, 0x75, 0xf8, // wait for a mouse byte
  0xe4, 0x60, 0x88, 0x05, 0x47, 0xeb, 0xf1,       // store it
]);

// Stores the CPU's time stamp counter at 500h, again and again.
const timeStamp = () => floppy([
  0x31, 0xc0, 0x8e, 0xd8,
  0x0f, 0x31, 0x66, 0xa3, 0x00, 0x05,   // rdtsc; [500h] = eax
  0xeb, 0xf8,
]);

// Writes a copy of the boot sector to sector 2 of a BIOS drive (0 floppy, 80h disk).
const writeSector = (drive) => floppy([
  0x31, 0xc0, 0x8e, 0xc0,               // es = 0
  0xb8, 0x01, 0x03,                     // write 1 sector
  0xb9, 0x02, 0x00,                     // cylinder 0, sector 2
  0xba, drive, 0x00,                    // head 0
  0xbb, 0x00, 0x7c,                     // from 0:7C00
  0xcd, 0x13,
  ...HALT,
]);

module.exports = { FLOPPY_BYTES, floppy, print, echo, timerTicks, speakerTone, soundBlaster, fmNote, fmDetect, functionKeys, protectedMode, halfWhite, clockDate, timeStamp, mouseBytes, writeSector };
