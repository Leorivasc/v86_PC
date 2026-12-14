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

module.exports = { FLOPPY_BYTES, floppy, print, echo, functionKeys, protectedMode, halfWhite, clockDate, timeStamp, mouseBytes, writeSector };
