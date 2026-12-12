// V86_PCTextScreen: draws the VGA text modes into RGBA pixels. It takes the calls that
// the core makes to its screen adapter.
(function (root) {
  "use strict";

  const PAGE_BYTES = 8192; // one VGA font: 256 characters of 32 rows

  function create() {
    let columns = 80, rows = 25;
    let chars = new Uint8Array(columns * rows);
    let background = new Int32Array(columns * rows), foreground = new Int32Array(columns * rows);
    let font = null, fontHeight = 16, fontWidth = 9, doubleWidth = false, copyNinth = true, fontPage = 0;
    let cursorRow = 0, cursorColumn = 0, cursorStart = 14, cursorEnd = 15, cursorOn = true;
    let dirty = true;
    let picture = { width: 0, height: 0, rgba: new Uint8ClampedArray(0) };

    function setPixel(offset, color) {
      picture.rgba[offset] = color >> 16 & 255;
      picture.rgba[offset + 1] = color >> 8 & 255;
      picture.rgba[offset + 2] = color & 255;
      picture.rgba[offset + 3] = 255;
    }

    function drawCell(row, column) {
      const cell = row * columns + column;
      const chr = chars[cell];
      const cellWidth = fontWidth * (doubleWidth ? 2 : 1);
      const cursor = cursorOn && row === cursorRow && column === cursorColumn;
      for (let y = 0; y < fontHeight; y++) {
        let bits = font ? font[fontPage * PAGE_BYTES + chr * 32 + y] : 0;
        if (cursor && y >= cursorStart && y <= cursorEnd) bits = 255;
        let offset = ((row * fontHeight + y) * picture.width + column * cellWidth) * 4;
        for (let x = 0; x < fontWidth; x++) {
          // The ninth column repeats the eighth for the line drawing characters.
          const lit = x < 8 ? bits & 0x80 >> x : copyNinth && chr >= 0xc0 && chr <= 0xdf && bits & 1;
          const color = lit ? foreground[cell] : background[cell];
          setPixel(offset, color);
          offset += 4;
          if (doubleWidth) { setPixel(offset, color); offset += 4; }
        }
      }
    }

    return {
      setSize(newColumns, newRows) {
        if (newColumns === columns && newRows === rows) return;
        columns = newColumns;
        rows = newRows;
        chars = new Uint8Array(columns * rows);
        background = new Int32Array(columns * rows);
        foreground = new Int32Array(columns * rows);
        dirty = true;
      },
      putChar(row, column, chr, flags, bg, fg) {
        const cell = row * columns + column;
        chars[cell] = chr;
        background[cell] = bg;
        foreground[cell] = fg;
        dirty = true;
      },
      setFont(height, width9, widthDouble, copy8th, bitmap) {
        fontHeight = height;
        doubleWidth = !!widthDouble;
        fontWidth = width9 && !widthDouble ? 9 : 8;
        copyNinth = !!copy8th;
        font = bitmap;
        dirty = true;
      },
      setFontPage(page) { fontPage = page; dirty = true; },
      setCursor(row, column) { cursorRow = row; cursorColumn = column; dirty = true; },
      setCursorShape(start, end, on) { cursorStart = start; cursorEnd = end; cursorOn = !!on; dirty = true; },

      picture() {
        const width = columns * fontWidth * (doubleWidth ? 2 : 1), height = rows * fontHeight;
        if (width !== picture.width || height !== picture.height) {
          picture = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
          dirty = true;
        }
        if (dirty) {
          for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) drawCell(row, column);
          }
          dirty = false;
        }
        return picture;
      },
    };
  }

  const api = { create };
  root.V86_PCTextScreen = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
