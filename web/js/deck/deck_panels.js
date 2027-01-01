// Neon Deck panels of the deck page (index.html).
//
// Each panel matches one part of the classic.html interface. Panels draw on the p5 canvas
// and call window.V86_PCDeckMachine for every machine action; they may read state, for
// example isRunning(). The PC screen is the only DOM element of the deck; the
// SCREEN panel places it.
(function () {
  "use strict";

  const M = window.V86_PCDeckMachine;
  const W = window.V86_PCDeckWidgets;
  const Logic = window.V86_PCDeckLogic;
  const HD = window.V86_PCDeckHardDisks;
  const PcButton = W.PcButton;
  const rgba = W.rgba;
  const formatSize = Logic.formatSize;
  const textControls = [];
  const telemetryLog = new window.TelemetryLog(400);
  let screenPanel = null;
  let libraryPanel = null;
  let keyboardWidget = null;

  M.setLogSink(function (entry) {
    telemetryLog.emit(entry.source, entry.message, { level: entry.level });
  });

  function deck() {
    return window.DeckAppMainLoop;
  }

  function isPanelVisible(key) {
    return !!deck().layoutManager && deck().isPanelVisible(key);
  }

  // A panel opened from a launcher comes to the top: presets put some panels in the same
  // place (the keyboard and the library, the DATA FEED and TELEMETRY), and the deck draws
  // and gives clicks in list order. The order is not saved; a reload starts from the
  // preset's order.
  function bringToFront(key) {
    const d = deck();
    const byKey = function (item) { return item.key; };
    d.layoutManager.panelLayout = Logic.moveToEnd(d.layoutManager.panelLayout, key, byKey);
    d.panelWidgets = Logic.moveToEnd(d.panelWidgets, key, byKey);
  }

  function togglePanel(key) {
    const show = !isPanelVisible(key);
    deck().setPanelVisibility(key, show);
    if (show) bringToFront(key);
  }

  function confirmThen(title, message, action) {
    window.NeonDeck.confirm({ title: title, message: message, confirmLabel: "OK" }).then(function (ok) {
      if (ok) action();
    });
  }

  // The URL options (library, crt...) go with the page.
  function openClassicView() {
    window.location.href = "classic.html" + window.location.search;
  }

  function button(label, opts) {
    return new PcButton(label, opts);
  }

  function drawText(value, x, y, opts) {
    const options = opts || {};
    push();
    noStroke();
    fill(rgba(UI[options.color || "text"]));
    textSize(options.size || 10);
    textAlign(options.align || LEFT, options.valign || TOP);
    text(options.maxW ? W.fitText(value, options.maxW) : value, x, y);
    pop();
  }

  function drawLed(x, y, state, label) {
    const colors = { off: null, on: UI.line, read: UI.amber, write: UI.pink, error: [255, 70, 70] };
    const lit = colors[state] || null;
    push();
    stroke(rgba(UI.muted, 160));
    fill(lit ? rgba(lit, 240) : rgba(UI.surface, 255));
    circle(x, y, 9);
    pop();
    if (label) drawText(label, x + 9, y, { valign: CENTER, color: "muted" });
  }

  // The LED of a floppy drive: lit while the drive reads or writes, on with a floppy, pink
  // while the PC's changes wait to go to the library.
  function floppyLed(slot) {
    const activity = M.driveActivity(slot);
    if (activity) return activity;
    const info = M.floppyInfo(slot);
    return !info ? "off" : info.modified ? "write" : "on";
  }

  // -------------------------------------------------------------------
  // Base panel: owns child controls and routes every input event to them.

  class ControlPanel {
    constructor() {
      this.x = 0;
      this.y = 0;
      this.w = 1;
      this.h = 1;
      this.controls = [];
    }

    add(control) {
      this.controls.push(control);
      if (control instanceof window.DeckTextInput || control instanceof window.DeckTextArea) {
        textControls.push(control);
      }
      return control;
    }

    fitToPanel(panel) {
      this.panel = panel;
      this.x = panel.x + 10;
      this.y = panel.y + 28;
      this.w = Math.max(60, panel.w - 20);
      this.h = Math.max(40, panel.h - 38);
      this.layout();
    }

    layout() {}

    // Panels with several modes return only the controls of the active mode.
    activeControls() {
      return this.controls;
    }

    getMinPanelSize() {
      return { w: 220, h: 120 };
    }

    drawContent() {}

    // Neon Deck draws every panel frame first and every panel content after. Drawing the
    // own frame again here keeps overlapped panels opaque: each panel covers the panels
    // that come before it in the layout order.
    drawFrame() {
      const panel = this.panel;
      if (!panel) return;
      // The Neon Deck panel fill is slightly transparent: paint an opaque base.
      push();
      noStroke();
      fill(rgba(UI.bg));
      rect(panel.x, panel.y, panel.w, panel.h, 6);
      pop();
      deck().drawPanel(panel);
    }

    draw() {
      this.drawFrame();
      this.drawContent();
      const controls = this.activeControls();
      for (const control of controls) control.draw();
      for (const control of controls) {
        if (control instanceof PcButton) control.drawTooltip();
      }
    }

    handleMousePressed(mx, my) {
      let consumed = false;
      for (const control of this.activeControls()) {
        const handler = control.handleMousePressed || control.handleMouse;
        if (handler && handler.call(control, mx, my)) consumed = true;
      }
      return consumed;
    }

    handleMouseDragged(mx, my) {
      for (const control of this.activeControls()) {
        if (control.handleMouseDragged && control.handleMouseDragged(mx, my)) return true;
      }
      return false;
    }

    handleMouseReleased() {
      for (const control of this.activeControls()) {
        if (control.handleMouseReleased) control.handleMouseReleased();
      }
    }

    handleWheel(event) {
      for (const control of this.activeControls()) {
        if (control.handleWheel && control.handleWheel(event) === false) return false;
      }
      return true;
    }

    handleKeyPressed(pressedKey, pressedKeyCode) {
      for (const control of this.activeControls()) {
        if (control.handleKeyPressed && control.handleKeyPressed(pressedKey, pressedKeyCode)) return true;
      }
      return false;
    }

    handleDomKeyDown(event) {
      for (const control of this.activeControls()) {
        if (control.handleDomKeyDown && control.handleDomKeyDown(event)) return true;
      }
      return false;
    }

    handlePasteText(value) {
      for (const control of this.activeControls()) {
        if (control.handlePasteText && control.handlePasteText(value)) return true;
      }
      return false;
    }
  }

  // -------------------------------------------------------------------
  // SCREEN: places the DOM PC screen over the panel body. The footer has the drive and
  // hard-disk LEDs, the machine status and the function keys.

  // Function keys under the picture, as the function-key bar of classic.html: the key is
  // held while the mouse button is down, and the screen keeps the keyboard focus.
  const FUNCTION_KEYS = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"];
  const FKEY_W = 24;
  const FKEY_STEP = 26;
  const RESIZE_CORNER = 28;

  class ScreenPanel extends ControlPanel {
    constructor() {
      super();
      this.rect = null;
      this.functionKeys = FUNCTION_KEYS.map((code) => this.add(button(code, {
        w: FKEY_W,
        h: 13,
        accent: "amber",
        onClick: function () {
          M.virtualKey(true, code);
          M.focusScreen();
        },
        onRelease: function () { M.virtualKey(false, code); },
      })));
    }

    fitToPanel(panel) {
      this.panel = panel;
      // Leave the bottom-right corner free for the Neon Deck resize handle.
      this.rect = {
        x: Math.round(panel.x + 6),
        y: Math.round(panel.y + 24),
        w: Math.max(40, Math.round(panel.w - 12)),
        h: Math.max(30, Math.round(panel.h - 42)),
      };
      this.footerY = panel.y + panel.h - 9;
      this.footerX = panel.x + 10;
      // Right-aligned, clear of the resize handle in the corner. The picture ends 18 px
      // above the panel bottom.
      let kx = panel.x + panel.w - RESIZE_CORNER - FUNCTION_KEYS.length * FKEY_STEP;
      for (const key of this.functionKeys) {
        key.moveTo(kx, panel.y + panel.h - 16);
        kx += FKEY_STEP;
      }
    }

    getMinPanelSize() {
      return { w: 520, h: 240 };
    }

    // The black display area is the DOM host itself (see index.html). Neon Deck draws all
    // panel frames before all panel contents, so a fill here would cover the frame of a
    // panel placed above the screen.
    draw() {
      this.drawFrame();
      const x = this.footerX + 6;
      drawLed(x, this.footerY, floppyLed(0), "A:");
      drawLed(x + 34, this.footerY, floppyLed(1), "B:");
      drawLed(x + 68, this.footerY, HD.getActivity(0) || "off", "C:");
      drawLed(x + 102, this.footerY, HD.getActivity(1) || "off", "D:");
      drawLed(x + 136, this.footerY, M.cdName() ? "on" : "off", "CD");
      drawLed(x + 172, this.footerY, M.isMouseCaptured() ? "on" : "off", "MOUSE");
      const status = M.statusText();
      drawText(status, x + 226, this.footerY, {
        valign: CENTER,
        color: M.state.statusError || M.state.bootError ? "pink" : "muted",
        maxW: Math.max(40, this.functionKeys[0].x - x - 234),
      });
      for (const key of this.functionKeys) key.draw();
    }
  }

  // Keeps the DOM screen in step with the deck: hidden with its panel, hidden while a modal
  // popup must be visible above it, and cut where a panel that Neon Deck draws later (so
  // on top) overlaps it.
  const screenSync = {
    key: "screenSync",
    draw: function (context) {
      const visible = context.isPanelVisible("screen") && !context.popupManager.isOpen();
      if (!visible || !screenPanel || !screenPanel.rect) {
        M.layoutScreen(null);
        return;
      }
      const panels = context.getLayoutManager().getDrawablePanels();
      const index = panels.findIndex(function (panel) { return panel.key === "screen"; });
      const holes = panels.slice(index + 1).map(function (panel) {
        return { x: panel.x, y: panel.y, w: panel.w, h: panel.h };
      });
      M.layoutScreen(screenPanel.rect, holes);
    },
  };

  // A click anywhere blurs the canvas text fields that were not clicked, so only one deck
  // field takes typed keys.
  const focusGuard = {
    key: "focusGuard",
    handleMousePressed: function (mx, my) {
      for (const control of textControls) {
        if (!W.inside(control.getLayoutBounds(), mx, my)) control.focused = false;
      }
      return false;
    },
  };

  // When the KEYBOARD panel is hidden, its held key and modifiers let go.
  const keyboardGuard = {
    key: "keyboardGuard",
    wasVisible: false,
    draw: function (context) {
      const visible = context.isPanelVisible("keyboard");
      if (this.wasVisible && !visible && keyboardWidget) keyboardWidget.releaseAll();
      this.wasVisible = visible;
    },
  };

  // -------------------------------------------------------------------
  // PANELS: layout preset and one button per optional panel.

  const LAUNCHERS = [
    ["KEYBOARD", "keyboard"], ["FLOPPY LIBRARY", "library"], ["HARD DISKS", "harddisks"],
    ["SNAPSHOTS", "snapshots"], ["REMOTE SYNC", "remote"], ["DATA FEED", "feed"], ["TELEMETRY", "telemetry"],
  ];

  class PanelsPanel extends ControlPanel {
    constructor() {
      super();
      this.presetSelect = this.add(new window.DeckSelect(0, 0, 100, 22, [
        { label: "EMULATION", value: "emulation" },
        { label: "WORK", value: "work" },
        { label: "STORAGE", value: "storage" },
      ], storedPreset(), { onChange: applyLayoutPreset }));
      this.launchers = LAUNCHERS.map((entry) => this.add(button(entry[0], {
        w: 100,
        h: 20,
        accent: "amber",
        tooltip: "Show or hide the " + entry[0] + " panel",
        isActive: function () { return isPanelVisible(entry[1]); },
        onClick: function () { togglePanel(entry[1]); },
      })));
    }

    getMinPanelSize() {
      return { w: 120, h: 290 };
    }

    layout() {
      const w = this.w;
      this.presetSelect.moveTo(this.x, this.y + 14);
      this.presetSelect.w = w;
      for (const b of this.launchers) b.w = w;
      W.flowButtons(this.launchers, this.x, this.y + 58, w, 5);
    }

    drawContent() {
      drawText("LAYOUT", this.x, this.y, { color: "muted" });
      drawText("SHOW / HIDE", this.x, this.y + 44, { color: "muted" });
    }
  }

  // -------------------------------------------------------------------
  // MACHINE: power, pause, restart, the toggles, the mouse, fullscreen, and the memory and
  // the speed for the next start.

  class MachinePanel extends ControlPanel {
    constructor() {
      super();
      const busy = function () { return !!M.state.busy || !M.state.booted; };
      const off = function () { return !M.isRunning() || !!M.state.busy; };
      this.buttons = [
        this.add(button("START", {
          w: 80,
          getLabel: function () {
            const action = M.state.busy;
            if (action === "start") return "STARTING";
            if (action === "off") return "TURNING OFF";
            return M.isRunning() ? "POWER OFF" : "START";
          },
          isActive: M.isRunning,
          isDisabled: busy,
          tooltip: "Turn the PC on with the disks in the drives, or turn it off (the floppies go to the library)",
          onClick: M.power,
        })),
        this.add(button("PAUSE", {
          getLabel: function () { return M.isPaused() ? "CONTINUE" : "PAUSE"; },
          isActive: M.isPaused,
          isDisabled: off,
          tooltip: "Pause or continue the emulation",
          onClick: M.togglePause,
        })),
        this.add(button("RESTART", {
          tooltip: "Restart the PC (the reset button). The disks stay in.",
          isDisabled: off,
          onClick: M.reset,
        })),
        this.add(button("AUDIO", {
          tooltip: "Sound on or off",
          isActive: function () { return M.state.audioEnabled; },
          onClick: function () { M.setAudioEnabled(!M.state.audioEnabled); },
        })),
        this.add(button("CRT", {
          tooltip: "CRT filter on or off",
          isActive: function () { return M.state.crtEnabled; },
          isDisabled: function () { return !M.state.crtReady; },
          onClick: function () { M.setCrtEnabled(!M.state.crtEnabled); },
        })),
        this.add(button("MOUSE", {
          tooltip: "Capture the mouse for the PC (Esc releases it). A click on the screen does the same.",
          isActive: M.isMouseCaptured,
          isDisabled: function () { return !M.isRunning(); },
          onClick: M.toggleMouseCapture,
        })),
        this.add(button("FULLSCREEN", {
          w: 80,
          tooltip: "Show the PC screen in fullscreen",
          onClick: M.toggleScreenFullscreen,
        })),
        // The classic view is the other page (classic.html). It shares the library,
        // the preferences and the snapshots, but the machine starts again there.
        this.add(button("CLASSIC", {
          tooltip: "Open the classic view (the machine restarts there)",
          onClick: function () {
            confirmThen("CLASSIC VIEW", "Open the classic view? The machine restarts there.", openClassicView);
          },
        })),
      ];
      this.memorySelect = this.add(new window.DeckSelect(0, 0, 70, 22, M.MEMORY_OPTIONS, M.state.memoryMB, {
        onChange: M.setMemoryMB,
      }));
      this.speedSelect = this.add(new window.DeckSelect(0, 0, 110, 22, M.MIPS_OPTIONS, M.state.mips, {
        maxVisible: 5,
        onChange: M.setMips,
      }));
    }

    getMinPanelSize() {
      return { w: 260, h: 190 };
    }

    layout() {
      const bottom = W.flowButtons(this.buttons, this.x, this.y, this.w, 6);
      this.selectY = bottom + 10;
      this.memorySelect.moveTo(this.x + 54, this.selectY);
      this.speedSelect.moveTo(this.x + 176, this.selectY);
      this.speedSelect.w = Math.max(70, Math.min(120, this.w - 176));
      this.hintY = this.selectY + 28;
      this.ledY = this.hintY + 22;
    }

    drawContent() {
      // Follow changes made elsewhere (a snapshot load).
      if (!this.memorySelect.isOpen && this.memorySelect.value !== M.state.memoryMB) this.memorySelect.value = M.state.memoryMB;
      if (!this.speedSelect.isOpen && this.speedSelect.value !== M.state.mips) this.speedSelect.value = M.state.mips;
      drawText("MEMORY", this.x, this.selectY + 11, { valign: CENTER, color: "muted" });
      drawText("SPEED", this.x + 134, this.selectY + 11, { valign: CENTER, color: "muted" });
      drawText("Memory and speed are for the next start", this.x, this.hintY, { color: "muted", maxW: this.w });
      drawLed(this.x + 5, this.ledY, M.isRunning() ? "on" : "off", "RUN");
      drawLed(this.x + 60, this.ledY, M.isPaused() ? "read" : "off", "PAUSE");
      drawLed(this.x + 122, this.ledY, M.state.crtEnabled && M.state.crtReady ? "on" : "off", "CRT");
      drawLed(this.x + 170, this.ledY, M.isMouseCaptured() ? "on" : "off", "MOUSE");
    }
  }

  // -------------------------------------------------------------------
  // MEDIA: the two floppy drives and the CD-ROM drive.

  class MediaPanel extends ControlPanel {
    constructor() {
      super();
      this.driveRows = [];
      for (let slot = 0; slot < M.DRIVE_COUNT; slot++) {
        this.driveRows.push({
          insert: this.add(button("INSERT", {
            w: 50,
            h: 20,
            tooltip: "Insert a floppy image (.img, .ima, .flp, .vfd) in this drive; it goes into the library",
            isDisabled: function () { return !M.state.booted; },
            onClick: function () { M.openFloppy(slot); },
          })),
          eject: this.add(button("EJECT", {
            w: 44,
            h: 20,
            tooltip: "Take the floppy out of this drive (it stays in the library)",
            isDisabled: function () { return !M.floppyInfo(slot); },
            onClick: function () { M.ejectFloppy(slot); },
          })),
          save: this.add(button("SAVE", {
            w: 40,
            h: 20,
            tooltip: "Download the floppy with the changes that the PC made",
            isDisabled: function () { return !M.canSaveFloppy(slot); },
            onClick: function () { M.saveFloppy(slot); },
          })),
        });
      }
      this.cdInsert = this.add(button("INSERT", {
        w: 50,
        h: 20,
        tooltip: "Insert a CD-ROM image (.iso). It is not kept: it stays in the drive until you turn the PC off.",
        isDisabled: function () { return !M.state.booted; },
        onClick: M.openCd,
      }));
    }

    getMinPanelSize() {
      return { w: 260, h: 250 };
    }

    layout() {
      this.rowsY = this.y + 16;
      this.driveRows.forEach((row, slot) => {
        const ry = this.rowsY + slot * 30;
        row.save.moveTo(this.x + this.w - 40, ry);
        row.eject.moveTo(this.x + this.w - 88, ry);
        row.insert.moveTo(this.x + this.w - 142, ry);
      });
      this.cdY = this.rowsY + M.DRIVE_COUNT * 30 + 22;
      this.cdInsert.moveTo(this.x + this.w - 50, this.cdY);
      this.hintY = this.cdY + 34;
    }

    drawContent() {
      drawText("FLOPPY DRIVES", this.x, this.rowsY - 16, { color: "muted" });
      for (let slot = 0; slot < M.DRIVE_COUNT; slot++) {
        const cy = this.rowsY + slot * 30 + 10;
        drawLed(this.x + 5, cy, floppyLed(slot), M.driveName(slot));
        const info = M.floppyInfo(slot);
        const name = info ? info.name + (info.modified ? " *" : "") : "(empty)";
        drawText(name, this.x + 34, cy, { valign: CENTER, color: info ? "text" : "muted", maxW: this.w - 34 - 146 });
      }
      drawText("CD-ROM DRIVE", this.x, this.cdY - 16, { color: "muted" });
      const cd = M.cdName();
      drawLed(this.x + 5, this.cdY + 10, cd ? "on" : "off", "CD");
      drawText(cd || "(empty)", this.x + 34, this.cdY + 10, { valign: CENTER, color: cd ? "text" : "muted", maxW: this.w - 34 - 56 });
      drawText("* = changed by the PC; the changes go to the library.", this.x, this.hintY, { color: "muted", maxW: this.w });
      drawText("Drop a floppy image or an .iso file on the screen.", this.x, this.hintY + 14, { color: "muted", maxW: this.w });
      drawText("The CD leaves the drive when the PC is turned off.", this.x, this.hintY + 28, { color: "muted", maxW: this.w });
    }
  }

  // -------------------------------------------------------------------
  // FLOPPY LIBRARY: the floppies stored in the browser, their folders, the trash, and a
  // read-only view of the FAT12 file system of a floppy.

  class LibraryPanel extends ControlPanel {
    constructor() {
      super();
      this.mode = "files";
      this.folderId = "root";
      this.cutFile = null;
      this.contents = null;
      this.preview = null;
      this.buildFilesMode();
      this.buildTrashMode();
      this.buildContentsMode();
    }

    // FILES mode: the current folder, its subfolders, and its floppies.
    buildFilesMode() {
      this.list = this.add(new W.PcList({
        columns: [
          { key: "name", label: "NAME", width: 5 },
          { key: "type", label: "TYPE", width: 1.2 },
          { key: "size", label: "SIZE", width: 1.6, align: "right" },
          { key: "drive", label: "DRIVE", width: 1.2 },
        ],
        emptyText: "This folder is empty. Use ADD, or drop floppy images here.",
        getRowKey: function (row) { return row.kind + ":" + row.id; },
        onActivate: (row) => this.activate(row),
      }));
      this.slotSelect = this.add(new window.DeckSelect(0, 0, 54, 22, [
        { label: "A:", value: 0 },
        { label: "B:", value: 1 },
      ], 0, {}));
      this.nameInput = this.add(new window.DeckTextInput(0, 0, 110, 22, "", { placeholder: "NAME", maxLength: 40 }));
      const file = () => this.selectedOf("file");
      const folder = () => this.selectedOf("folder");
      const name = () => String(this.nameInput.getValue() || "").trim();
      const noFile = function () { return !file(); };
      this.fileTools = [
        this.slotSelect,
        this.add(button("INSERT", {
          w: 50,
          tooltip: "Insert the floppy in the chosen drive (double click does the same)",
          isDisabled: () => !file() || file().mountedSlot >= 0,
          onClick: () => M.mountLibraryFile(file(), this.slotSelect.getValue() | 0),
        })),
        this.add(button("TAKE OUT", {
          w: 62,
          tooltip: "Take the floppy out of its drive",
          isDisabled: function () { return !file() || file().mountedSlot < 0; },
          onClick: function () { M.unmountLibraryFile(file()); },
        })),
        this.add(button("ADD", { w: 40, tooltip: "Add floppy images (.img, .ima, .flp, .vfd) to this folder", onClick: () => M.addLibraryFiles(this.folderId) })),
        this.add(button("NEW FLOPPY", {
          w: 76,
          tooltip: "Create a blank, formatted 1.44 MB floppy here (the NAME field, or a free name)",
          onClick: () => {
            M.createBlankFloppy(name(), this.folderId);
            this.nameInput.setValue("");
          },
        })),
        this.add(button("SAVE", { w: 40, isDisabled: noFile, tooltip: "Download the floppy image", onClick: function () { M.downloadLibraryFile(file()); } })),
        this.add(button("CONTENTS", {
          w: 66,
          tooltip: "Show the files on the floppy (FAT12, read only)",
          isDisabled: noFile,
          onClick: () => this.openContents(file()),
        })),
        this.add(button("DELETE", {
          w: 52,
          accent: "pink",
          isDisabled: function () { return !file() && !folder(); },
          onClick: function () {
            const info = file();
            if (info) {
              confirmThen("DELETE", "Move " + info.name + " to the library trash?", function () { M.deleteLibraryFile(info); });
              return;
            }
            const dir = folder();
            confirmThen("DELETE", "Delete the empty folder " + dir.name + "?", function () { M.deleteLibraryFolder(dir); });
          },
        })),
        this.nameInput,
        this.add(button("NEW DIR", {
          w: 58,
          isDisabled: function () { return !name(); },
          onClick: () => {
            M.createLibraryFolder(name(), this.folderId);
            this.nameInput.setValue("");
          },
        })),
        // RENAME gives the selected disk or folder (one row is selected) the NAME field.
        this.add(button("RENAME", {
          w: 54,
          tooltip: "Rename the selected disk or folder to the NAME field",
          isDisabled: function () { return !name() || !(file() || (folder() && true)); },
          onClick: () => {
            if (file()) M.renameLibraryFile(file(), name());
            else M.renameLibraryFolder(folder(), name());
            this.nameInput.setValue("");
          },
        })),
        this.add(button("CUT", {
          w: 36,
          tooltip: "Mark the floppy to move it with PASTE",
          isDisabled: noFile,
          onClick: () => { this.cutFile = file(); },
        })),
        this.add(button("PASTE", {
          w: 46,
          tooltip: "Move the marked floppy into this folder",
          isDisabled: () => !this.cutFile || this.cutFile.folderId === this.folderId,
          onClick: () => {
            M.moveLibraryFile(this.cutFile, this.folderId);
            this.cutFile = null;
          },
        })),
        this.add(button("TRASH", { w: 46, onClick: () => this.setMode("trash") })),
        this.add(button("EXPORT", { w: 52, tooltip: "Download the whole library as .v86pc", onClick: function () { M.exportLibrary(false); } })),
        this.add(button("WORKSPACE", { w: 72, tooltip: "Download only the floppies in the drives as .v86pc", onClick: function () { M.exportLibrary(true); } })),
        this.add(button("IMPORT", { w: 52, tooltip: "Import a .v86pc library package", onClick: M.importLibrary })),
      ];
      this.fileControls = this.fileTools.concat([this.list]);
    }

    // TRASH mode: deleted floppies, newest first.
    buildTrashMode() {
      this.trashList = this.add(new W.PcList({
        columns: [
          { key: "name", label: "NAME", width: 5 },
          { key: "size", label: "SIZE", width: 1.6, align: "right" },
          { key: "deleted", label: "DELETED", width: 3 },
        ],
        emptyText: "The trash is empty.",
        getRowKey: function (row) { return row.entry.id; },
      }));
      const entry = () => {
        const row = this.trashList.getSelected();
        return row ? row.entry : null;
      };
      const none = function () { return !entry(); };
      this.trashTools = [
        this.add(button("BACK", { w: 44, onClick: () => this.setMode("files") })),
        this.add(button("RESTORE", { w: 60, isDisabled: none, onClick: function () { M.restoreLibraryTrash(entry()); } })),
        this.add(button("PURGE", {
          w: 48,
          accent: "pink",
          isDisabled: none,
          onClick: function () {
            const item = entry();
            confirmThen("PURGE", "Delete " + item.name + " forever?", function () { M.purgeLibraryTrash(item); });
          },
        })),
      ];
      this.trashControls = this.trashTools.concat([this.trashList]);
    }

    // CONTENTS mode: the files of the floppy's FAT12 file system (js/core/floppy_image.js).
    buildContentsMode() {
      this.contentsList = this.add(new W.PcList({
        columns: [
          { key: "name", label: "NAME", width: 4 },
          { key: "size", label: "SIZE", width: 1.6, align: "right" },
          { key: "type", label: "TYPE", width: 1.4 },
        ],
        emptyText: "This folder is empty.",
        getRowKey: function (row) { return row.key; },
        onActivate: (row) => this.openEntry(row.entry),
      }));
      this.previewList = this.add(new W.PcList({
        columns: [{ key: "text", label: "", width: 1 }],
        rowH: 13,
        mono: true,
        emptyText: "Select a file and use VIEW.",
        getRowKey: function (row) { return row.index; },
      }));
      const entry = () => {
        const row = this.contentsList.getSelected();
        return row ? row.entry : null;
      };
      const noFile = function () { const e = entry(); return !e || e.isDir; };
      this.contentsTools = [
        this.add(button("BACK", { w: 44, onClick: () => this.setMode("files") })),
        this.add(button("UP", {
          w: 36,
          isDisabled: () => !this.contents || this.contents.stack.length <= 1,
          onClick: () => {
            this.contents.stack.pop();
            this.contentsList.clearSelection();
          },
        })),
        this.add(button("OPEN", { w: 44, isDisabled: function () { return !entry(); }, tooltip: "Open the folder or view the file", onClick: () => this.openEntry(entry()) })),
        this.add(button("SAVE", { w: 44, isDisabled: noFile, tooltip: "Download the file", onClick: () => this.extract(entry()) })),
      ];
      this.contentsControls = this.contentsTools.concat([this.contentsList, this.previewList]);
    }

    activeControls() {
      if (this.mode === "trash") return this.trashControls;
      if (this.mode === "contents") return this.contentsControls;
      return this.fileControls;
    }

    setMode(mode) {
      this.mode = mode;
      if (mode !== "contents") {
        this.contents = null;
        this.preview = null;
      }
      this.layout();
    }

    selectedOf(kind) {
      const row = this.list.getSelected();
      return row && row.kind === kind ? row.item : null;
    }

    activate(row) {
      if (row.kind === "file") {
        M.mountLibraryFile(row.item, this.slotSelect.getValue() | 0);
        return;
      }
      this.folderId = row.kind === "up" ? row.id : row.item.id;
      this.list.clearSelection();
    }

    openContents(info) {
      M.readLibraryBytes(info).then((bytes) => {
        const volume = window.V86_PCFloppyImage.openVolume(bytes);
        this.contents = { info: info, bytes: bytes, volume: volume, stack: [{ name: "", cluster: 0 }] };
        this.preview = null;
        this.contentsList.clearSelection();
        this.setMode("contents");
        // An image without a volume shows its first bytes.
        if (!volume) this.setPreview(hexLines(bytes.subarray(0, 2048)));
      }).catch(function (err) {
        M.log("LIBRARY", "Cannot read " + info.name + ": " + (err && err.message ? err.message : err), "error");
      });
    }

    readFile(entry) {
      try {
        return this.contents.volume.read(entry);
      } catch (err) {
        M.log("LIBRARY", "Cannot read " + entry.name + ": " + (err && err.message ? err.message : err), "error");
        return null;
      }
    }

    openEntry(entry) {
      if (!entry || !this.contents) return;
      if (entry.isDir) {
        this.contents.stack.push({ name: entry.name, cluster: entry.cluster });
        this.contentsList.clearSelection();
        return;
      }
      const bytes = this.readFile(entry);
      if (!bytes) return;
      const lines = looksLikeText(bytes) ? textLines(bytes) : hexLines(bytes);
      this.setPreview(lines);
    }

    extract(entry) {
      const bytes = entry ? this.readFile(entry) : null;
      if (!bytes) return;
      M.downloadBytes(bytes, entry.name);
      M.log("LIBRARY", "Downloaded " + entry.name);
    }

    setPreview(lines) {
      this.preview = lines;
      this.previewList.clearSelection();
      this.previewList.setRows(lines.map(function (line, index) { return { index: index, text: line }; }));
      this.layout();
    }

    getMinPanelSize() {
      return { w: 320, h: 200 };
    }

    layout() {
      const tools = this.mode === "trash" ? this.trashTools : this.mode === "contents" ? this.contentsTools : this.fileTools;
      const bottom = W.flowButtons(tools, this.x, this.y, this.w, 6);
      // One text line under the buttons: the folder path or the volume summary.
      this.infoY = bottom + 6;
      const listY = bottom + 22;
      const listH = Math.max(40, this.y + this.h - listY);
      this.list.setBounds(this.x, listY, this.w, listH);
      this.trashList.setBounds(this.x, listY, this.w, listH);
      const split = this.preview ? Math.round(listH * 0.45) : listH;
      this.contentsList.setBounds(this.x, listY, this.w, split);
      this.previewList.setBounds(this.x, listY + split + 6, this.w, Math.max(0, listH - split - 6));
    }

    drawContent() {
      if (this.mode === "trash") return this.drawTrash();
      if (this.mode === "contents") return this.drawContents();
      return this.drawFiles();
    }

    drawFiles() {
      if (!M.getLibrary()) {
        drawText("The library is starting...", this.x, this.infoY, { color: "muted" });
        return;
      }
      // The folder may be gone after a delete, an import or a sync.
      if (!M.getLibraryFolder(this.folderId)) this.folderId = "root";
      const folderId = this.folderId;
      const path = M.getLibraryFolderPath(folderId);
      const rows = [];
      if (path.length > 1) rows.push({ kind: "up", id: path[path.length - 2].id, name: "..", type: "DIR" });
      for (const folder of M.listLibraryFolders(folderId)) {
        rows.push({ kind: "folder", id: folder.id, item: folder, name: "[" + folder.name + "]", type: "DIR", color: "line" });
      }
      for (const info of M.listLibraryFiles(folderId)) {
        rows.push({
          kind: "file",
          id: info.id,
          item: info,
          name: info.name + (info.dirty ? " *" : ""),
          type: String(info.format || "").toUpperCase(),
          size: formatSize(info.size),
          drive: info.mountedSlot >= 0 ? M.driveName(info.mountedSlot) : "",
          color: info.mountedSlot >= 0 ? "amber" : null,
        });
      }
      this.list.setRows(rows);
      const where = path.map(function (p) { return p.name; }).join(" / ");
      drawText(where + (this.cutFile ? "   CUT: " + this.cutFile.name : ""), this.x, this.infoY, { color: "muted", maxW: this.w });
    }

    drawTrash() {
      this.trashList.setRows(M.listLibraryTrash().map(function (entry) {
        return {
          entry: entry,
          name: entry.name,
          size: entry.size ? formatSize(entry.size) : "",
          deleted: entry.deletedAt ? new Date(entry.deletedAt).toLocaleString() : "",
        };
      }));
      drawText("TRASH: deleted floppies stay here until PURGE", this.x, this.infoY, { color: "muted" });
    }

    drawContents() {
      const c = this.contents;
      if (!c) {
        this.setMode("files");
        return;
      }
      if (!c.volume) {
        drawText(c.info.name + ": no FAT12 file system (an unformatted floppy, or a copy-protected one)", this.x, this.infoY, { color: "pink", maxW: this.w });
        this.contentsList.setRows([]);
        return;
      }
      const folders = c.stack.slice(1).map(function (item) { return item.name; });
      drawText(c.info.name + (folders.length ? " / " + folders.join(" / ") : "") + "  |  FAT12" +
        (c.volume.label ? " " + c.volume.label : "") + "  |  read only", this.x, this.infoY, { color: "muted", maxW: this.w });
      const entries = c.volume.list(c.stack[c.stack.length - 1].cluster).slice();
      entries.sort(function (a, b) { return (b.isDir - a.isDir) || a.name.localeCompare(b.name); });
      this.contentsList.setRows(entries.map(function (entry) {
        return {
          key: (entry.isDir ? "d" : "f") + entry.cluster + ":" + entry.name,
          entry: entry,
          name: entry.isDir ? "[" + entry.name + "]" : entry.name,
          size: entry.isDir ? "" : formatSize(entry.size),
          type: entry.isDir ? "FOLDER" : /\.(exe|com|bat)$/i.test(entry.name) ? "PROGRAM" : "FILE",
          color: entry.isDir ? "line" : null,
        };
      }));
    }
  }

  // Files that are mostly printable show as text.
  function looksLikeText(bytes) {
    const count = Math.min(bytes.length, 4096);
    if (!count) return false;
    let printable = 0;
    for (let i = 0; i < count; i++) {
      const c = bytes[i];
      if (c === 0x09 || c === 0x0a || c === 0x0d || c >= 0x20) printable++;
    }
    return printable / count >= 0.9;
  }

  // The lines of a text file (the first 64 KB; CR LF, CR or LF end a line).
  function textLines(bytes) {
    let text = "";
    const length = Math.min(bytes.length, 65536);
    for (let i = 0; i < length; i++) text += String.fromCharCode(bytes[i]);
    return text.replace(/\r\n?/g, "\n").split("\n");
  }

  function hexLines(bytes) {
    const lines = [];
    const length = Math.min(bytes.length, 4096);
    for (let offset = 0; offset < length; offset += 8) {
      const hex = [];
      let ascii = "";
      for (let i = offset; i < Math.min(offset + 8, length); i++) {
        hex.push(bytes[i].toString(16).padStart(2, "0").toUpperCase());
        ascii += bytes[i] >= 0x20 && bytes[i] <= 0x7e ? String.fromCharCode(bytes[i]) : ".";
      }
      lines.push(offset.toString(16).padStart(4, "0").toUpperCase() + "  " + hex.join(" ").padEnd(24) + "  " + ascii);
    }
    if (bytes.length > length) lines.push("... " + (bytes.length - length) + " more bytes");
    return lines;
  }

  // -------------------------------------------------------------------
  // HARD DISKS: the units C: and D: and the hard-disk library.

  class HardDiskPanel extends ControlPanel {
    constructor() {
      super();
      this.nameInput = this.add(new window.DeckTextInput(0, 0, 110, 22, "Hard disk.img", { placeholder: "NAME", maxLength: 64 }));
      this.sizeSelect = this.add(new window.DeckSelect(0, 0, 70, 22, HD.SIZES_MB.map(function (mb) {
        return { label: mb + " MB", value: mb };
      }), HD.DEFAULT_MB, {}));
      const busy = function () { return !!HD.getView().busy; };
      this.createTools = [
        this.nameInput,
        this.sizeSelect,
        this.add(button("CREATE", {
          w: 54,
          tooltip: "Create an empty hard disk (use fdisk and format in the PC)",
          isDisabled: busy,
          onClick: () => HD.create(this.nameInput.getValue(), this.sizeSelect.getValue()),
        })),
        this.add(button("UPLOAD", { w: 56, isDisabled: busy, tooltip: "Add a hard-disk image (raw, 512-byte sectors, up to 1 GB)", onClick: HD.upload })),
      ];
      this.unmountButtons = [0, 1].map((unit) => this.add(button("UNMOUNT", {
        w: 64,
        h: 20,
        // C: stays while D: has a disk (the library refuses it: D: needs C:).
        isDisabled: function () { const v = HD.getView(); return !!v.busy || !v.units[unit].remembered || (unit === 0 && v.units[1].remembered); },
        onClick: function () { HD.unmount(unit); },
      })));
      this.list = this.add(new W.PcList({
        columns: [
          { key: "name", label: "NAME", width: 4 },
          { key: "size", label: "SIZE", width: 1.4, align: "right" },
          { key: "unit", label: "UNIT", width: 1.3 },
        ],
        emptyText: "No hard disks yet. Create a blank one, upload an image, or drop one here.",
        getRowKey: function (row) { return row.id; },
      }));
      const selected = () => this.list.getSelected();
      const free = function () { const s = selected(); return !s || s.disk.unit >= 0 || busy(); };
      this.diskTools = [
        this.add(button("C:", { w: 36, tooltip: "Mount the selected disk in C:", isDisabled: free, onClick: function () { HD.mount(0, selected().id); } })),
        this.add(button("D:", {
          w: 36,
          tooltip: "Mount the selected disk in D: (C: needs a disk first)",
          isDisabled: function () { return free() || !HD.getView().units[0].remembered; },
          onClick: function () { HD.mount(1, selected().id); },
        })),
        this.add(button("DOWNLOAD", {
          w: 70,
          isDisabled: function () { return !selected() || busy(); },
          onClick: function () { HD.download(selected().id); },
        })),
        this.add(button("DELETE", {
          w: 52,
          accent: "pink",
          tooltip: "Delete the selected disk (unmount it first)",
          isDisabled: free,
          onClick: function () {
            const row = selected();
            confirmThen("DELETE", "Delete the hard disk " + row.disk.name + " forever?", function () { HD.remove(row.id); });
          },
        })),
      ];
    }

    getMinPanelSize() {
      return { w: 280, h: 220 };
    }

    layout() {
      const bottom = W.flowButtons(this.createTools, this.x, this.y, this.w, 6);
      this.unitsY = bottom + 10;
      this.unmountButtons.forEach((b, unit) => b.moveTo(this.x + this.w - 64, this.unitsY + unit * 26));
      const toolsY = this.unitsY + 58;
      const toolsBottom = W.flowButtons(this.diskTools, this.x, toolsY, this.w, 6);
      this.statusY = this.y + this.h - 12;
      this.list.setBounds(this.x, toolsBottom + 8, this.w, Math.max(40, this.statusY - toolsBottom - 14));
    }

    drawContent() {
      const view = HD.getView();
      view.units.forEach((u, unit) => {
        const cy = this.unitsY + unit * 26 + 10;
        drawLed(this.x + 5, cy, HD.getActivity(unit) || (u.name ? "on" : "off"), u.letter + ":");
        const parts = [];
        if (u.name) parts.push(u.name + "  " + formatSize(u.size));
        if (u.pending) parts.push(u.pending.indexOf("mount ") === 0 ? u.pending.slice(6) + " at the next start" : "removed at the next start");
        drawText(parts.length ? parts.join("; ") : "Empty", this.x + 44, cy, { valign: CENTER, color: u.name ? "text" : "muted", maxW: this.w - 44 - 70 });
      });
      this.list.setRows(view.disks.map(function (d) {
        return {
          id: d.id,
          disk: d,
          name: d.name,
          size: formatSize(d.size),
          unit: d.unit >= 0 ? HD.UNIT_LETTERS[d.unit] + ":" : "",
          color: d.unit >= 0 ? "amber" : null,
        };
      }));
      drawText(view.busy ? view.busy + "..." : view.status || "The PC sees its hard disks when it starts.", this.x, this.statusY, {
        color: "muted",
        maxW: this.w,
      });
    }
  }

  // -------------------------------------------------------------------
  // SNAPSHOTS: the one snapshot slot shared with classic.html (in the hard-disk library).

  // The panel is narrow (112 px of content in the left column) and short (122 px at its
  // minimum height): the buttons are side by side and the text is in short lines.
  const SNAPSHOT_BUTTON_H = 22;
  const SNAPSHOT_GAP = 5;
  const SNAPSHOT_LINE_H = 13;

  class SnapshotPanel extends ControlPanel {
    constructor() {
      super();
      this.LINE_H = SNAPSHOT_LINE_H;
      const busy = function () { return !!M.state.snapshotBusy || !!M.state.busy; };
      this.tools = [
        this.add(button("SAVE", {
          h: SNAPSHOT_BUTTON_H,
          isDisabled: function () { return busy() || !M.isRunning(); },
          tooltip: "Save the PC as it is now, with its hard disks, in the browser's snapshot slot",
          onClick: M.saveSnapshot,
        })),
        this.add(button("LOAD", {
          h: SNAPSHOT_BUTTON_H,
          isDisabled: function () { return busy() || !M.state.snapshot; },
          tooltip: "Load the snapshot. The hard disks go back to that moment; a CD of the snapshot must be in the drive.",
          onClick: M.loadSnapshot,
        })),
      ];
    }

    getMinPanelSize() {
      return { w: 120, h: 160 };
    }

    layout() {
      const bw = Math.floor((this.w - SNAPSHOT_GAP) / 2);
      this.tools.forEach((b, i) => {
        b.w = bw;
        b.moveTo(this.x + i * (bw + SNAPSHOT_GAP), this.y);
      });
      this.textY = this.y + SNAPSHOT_BUTTON_H + SNAPSHOT_GAP + 3;
    }

    // At most 6 lines: the state of the slot (or the running action), and the date, the
    // machine, the hard disks, the floppies and the CD of the saved snapshot.
    textLines() {
      const record = M.state.snapshot;
      const lines = [M.state.snapshotBusy ? M.state.snapshotBusy + "..." : record ? "Snapshot:" : "Snapshot: empty"];
      if (record) {
        const names = function (list) { return (list || []).filter(Boolean).map(function (item) { return item.name; }); };
        lines.push(new Date(record.created).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }));
        lines.push(record.memoryMB + " MB, " + record.mips + " MIPS");
        const disks = names(record.disks);
        if (disks.length) lines.push("HD " + disks.join(", "));
        const floppies = names(record.floppies);
        if (floppies.length) lines.push("FD " + floppies.join(", "));
        if (record.cd) lines.push("CD " + record.cd.name);
      }
      return lines;
    }

    drawContent() {
      const lines = this.textLines();
      lines.forEach((value, i) => {
        const color = i === 0 && M.state.snapshotBusy ? "amber" : i === 1 ? "text" : "muted";
        drawText(value, this.x, this.textY + i * SNAPSHOT_LINE_H, { color: color, maxW: this.w });
      });
    }
  }

  // -------------------------------------------------------------------
  // Simple wrappers for the keyboard and DATA FEED panels.

  class WidgetPanel extends ControlPanel {
    constructor(widget) {
      super();
      this.widget = this.add(widget);
    }

    fitToPanel(panel) {
      this.panel = panel;
      this.widget.fitToPanel(panel);
    }

    getMinPanelSize() {
      return this.widget.getMinPanelSize ? this.widget.getMinPanelSize() : { w: 200, h: 120 };
    }
  }

  class FeedPanel extends WidgetPanel {
    constructor() {
      super(new window.LogWidget(telemetryLog));
    }

    handleMousePressed(mx, my) {
      return this.widget.box.handleMousePressed(mx, my);
    }

    handleMouseDragged(mx, my) {
      return this.widget.box.handleMouseDragged(mx, my);
    }

    handleMouseReleased() {
      this.widget.box.handleMouseRelease();
    }

    handleWheel(event) {
      if (!W.inside(this.widget.box, mouseX, mouseY)) return true;
      this.widget.box.handleWheel(event);
      return false;
    }
  }

  // -------------------------------------------------------------------
  // REMOTE SYNC: WebDAV workspace or library sync (deck_remote.js).

  const REMOTE_LEDS = { off: "off", busy: "read", pending: "write", on: "on", error: "error" };

  class RemotePanel extends ControlPanel {
    constructor() {
      super();
      const R = window.V86_PCDeckRemote;
      const settings = R.getSettings();
      this.urlInput = this.add(new window.DeckTextInput(0, 0, 200, 22, settings.url, {
        placeholder: "https://server/remote.php/dav/files/USER/v86_PC/",
        maxLength: 300,
      }));
      this.userInput = this.add(new window.DeckTextInput(0, 0, 120, 22, settings.user, { placeholder: "USER", maxLength: 120 }));
      this.passInput = this.add(new W.PasswordInput(0, 0, 120, 22, "", { placeholder: "APP PASSWORD", maxLength: 200 }));
      this.scopeSelect = this.add(new window.DeckSelect(0, 0, 170, 22, [
        { label: "FLOPPIES IN THE DRIVES", value: "workspace" },
        { label: "WHOLE LIBRARY", value: "library" },
      ], settings.scope, {}));
      this.rememberBox = this.add(new window.DeckCheckbox(0, 0, "REMEMBER PASSWORD", settings.remember, { w: 140 }));
      this.autoBox = this.add(new window.DeckCheckbox(0, 0, "AUTO SYNC", settings.auto, { w: 90 }));
      const busy = function () { return R.isRunning(); };
      this.tools = [
        this.add(button("CONNECT", {
          w: 62,
          accent: "pink",
          isDisabled: busy,
          tooltip: "Test the WebDAV folder and start the first sync",
          onClick: () => this.connect(),
        })),
        this.add(button("SYNC", {
          w: 44,
          isDisabled: function () { return !R.isConnected() || busy(); },
          onClick: function () { R.runSync(); },
        })),
        this.add(button("CLEAN UP", {
          w: 62,
          tooltip: "Delete unused remote files older than 7 days (needs DELETE in the server's CORS methods)",
          isDisabled: function () { return !R.canCleanup(); },
          onClick: function () {
            confirmThen("CLEAN UP", "Delete remote files that no library entry references (only files older than 7 days)? The local library is not changed.", R.cleanup);
          },
        })),
        this.add(button("FORGET", {
          w: 54,
          isDisabled: busy,
          tooltip: "Disconnect and remove the stored settings",
          onClick: () => {
            confirmThen("FORGET", "Disconnect and remove the stored remote settings?", () => {
              R.forget();
              this.urlInput.setValue("");
              this.userInput.setValue("");
              this.passInput.setValue("");
            });
          },
        })),
      ];
    }

    connect() {
      window.V86_PCDeckRemote.connect({
        url: this.urlInput.getValue(),
        user: String(this.userInput.getValue() || "").trim(),
        pass: this.passInput.getValue(),
        scope: this.scopeSelect.getValue(),
        auto: this.autoBox.isChecked(),
        remember: this.rememberBox.isChecked(),
      }).then((ok) => {
        if (ok) this.passInput.setValue("");
      });
    }

    getMinPanelSize() {
      return { w: 320, h: 230 };
    }

    layout() {
      const x = this.x;
      const w = this.w;
      this.urlInput.moveTo(x + 40, this.y);
      this.urlInput.w = w - 40;
      const half = Math.floor((w - 46) / 2);
      this.userInput.moveTo(x + 40, this.y + 28);
      this.userInput.w = half;
      this.passInput.moveTo(x + 46 + half, this.y + 28);
      this.passInput.w = w - 46 - half;
      this.scopeSelect.moveTo(x + 40, this.y + 56);
      this.rememberBox.moveTo(x, this.y + 84);
      this.autoBox.moveTo(x + 150, this.y + 84);
      const bottom = W.flowButtons(this.tools, x, this.y + 112, w, 6);
      this.ledY = bottom + 16;
      this.statusY = bottom + 30;
    }

    drawContent() {
      const R = window.V86_PCDeckRemote;
      drawText("URL", this.x, this.y + 11, { valign: CENTER, color: "muted" });
      drawText("LOGIN", this.x, this.y + 39, { valign: CENTER, color: "muted" });
      drawText("SYNC", this.x, this.y + 67, { valign: CENTER, color: "muted" });
      if (!R.isAvailable()) {
        drawText("Remote sync scripts are not loaded.", this.x, this.ledY, { valign: CENTER, color: "pink" });
        return;
      }
      const view = R.describe();
      drawLed(this.x + 5, this.ledY, REMOTE_LEDS[view.led] || "off", "");
      drawText(view.label, this.x + 16, this.ledY, { valign: CENTER, maxW: this.w - 16 });
      drawText(R.getStatus(), this.x, this.statusY, { color: "muted", maxW: this.w });
    }
  }

  // -------------------------------------------------------------------
  // TELEMETRY: live machine values on Neon Deck gauges. Display only.

  // Speed history, 0-200 % of the real clock, with the 100 % line dashed.
  function drawSpeedTrace(history, x, y, w, h, online) {
    const yOf = function (pct) {
      return y + h - 2 - (Math.min(200, Math.max(0, pct)) / 200) * (h - 4);
    };
    push();
    noStroke();
    fill(rgba(UI.field, 235));
    rect(x, y, w, h, 4);
    stroke(rgba(UI.line, 26));
    strokeWeight(1);
    for (let i = 1; i < 12; i++) line(x + (w * i) / 12, y + 2, x + (w * i) / 12, y + h - 2);
    for (let i = 1; i < 4; i++) line(x + 2, y + (h * i) / 4, x + w - 2, y + (h * i) / 4);
    stroke(rgba(UI.amber, 140));
    for (let dx = 2; dx < w - 2; dx += 8) line(x + dx, yOf(100), x + Math.min(w - 2, dx + 4), yOf(100));
    noStroke();
    fill(rgba(UI.muted));
    textSize(9);
    textAlign(LEFT, TOP);
    text("SPEED % / 30 S", x + 4, y + 3);
    if (!online || history.length < 2) {
      if (Math.floor(frameCount / 15) % 2 === 0) {
        fill(rgba(UI.pink));
        textSize(12);
        textAlign(CENTER, CENTER);
        text(online ? "SYNCING" : "NO SIGNAL", x + w / 2, y + h / 2);
      }
      pop();
      return;
    }
    const step = (w - 4) / (window.V86_PCDeckTelemetry.HISTORY - 1);
    const x0 = x + w - 2 - (history.length - 1) * step;
    noStroke();
    fill(rgba(UI.line, 36));
    beginShape();
    vertex(x0, y + h - 2);
    history.forEach(function (pct, i) { vertex(x0 + i * step, yOf(pct)); });
    vertex(x + w - 2, y + h - 2);
    endShape(CLOSE);
    noFill();
    for (const pass of [[6, 50], [1.5, 255]]) {
      stroke(rgba(UI.line, pass[1]));
      strokeWeight(pass[0]);
      beginShape();
      history.forEach(function (pct, i) { vertex(x0 + i * step, yOf(pct)); });
      endShape();
    }
    noStroke();
    fill(rgba(UI.pink));
    circle(x + w - 2, yOf(history[history.length - 1]), 6);
    pop();
  }

  class TelemetryPanel extends ControlPanel {
    constructor() {
      super();
      const Dial = window.DeckNeedleDial;
      const Bar = window.DeckProgressBar;
      // Pink: slow, line: real time (90-110 %), amber: faster than real time.
      const speedZones = [{ limit: 0.225, color: "pink" }, { limit: 0.275, color: "line" }, { limit: 1, color: "amber" }];
      this.speedDial = this.add(new Dial(0, 0, 150, 88, 0, { min: 0, max: 400, label: "SPEED %", zones: speedZones }));
      const mipsZones = [{ limit: 0.25, color: "pink" }, { limit: 0.75, color: "line" }, { limit: 1, color: "amber" }];
      this.mipsDial = this.add(new Dial(0, 0, 150, 88, 0, { min: 0, max: 200, decimals: 1, label: "MIPS", zones: mipsZones }));
      const usedZones = [{ limit: 0.6, color: "line" }, { limit: 0.85, color: "amber" }, { limit: 1, color: "pink" }];
      const barOpts = { min: 0, max: 1, showValue: false, zones: usedZones };
      this.bars = [
        this.add(new Bar(0, 0, 100, 6, 0, barOpts)),
        this.add(new Bar(0, 0, 100, 6, 0, barOpts)),
        this.add(new Bar(0, 0, 100, 6, 0, barOpts)),
      ];
      this.barText = ["", "", ""];
      const Led = window.DeckLedIndicator;
      this.leds = ["RUN", "PAUSE", "AUDIO", "CRT", "FLOPPY", "HARD DISK"].map((label) => {
        return this.add(new Led(0, 0, 12, { label: label, pulse: label === "HARD DISK" }));
      });
    }

    getMinPanelSize() {
      return { w: 300, h: 340 };
    }

    // Fixed rows: dials 88, readout 18, bars 3 x 28, LEDs 34, system lines 40.
    layout() {
      const x = this.x;
      const w = this.w;
      const half = Math.floor(w / 2);
      this.speedDial.moveTo(x, this.y);
      this.speedDial.w = half;
      this.mipsDial.moveTo(x + half, this.y);
      this.mipsDial.w = w - half;
      this.readoutY = this.y + 92;
      this.traceY = this.y + 110;
      this.traceH = Math.max(32, this.h - 110 - 84 - 34 - 40 - 12);
      const barsY = this.traceY + this.traceH + 8;
      this.barY = this.bars.map((bar, i) => {
        const rowY = barsY + i * 28;
        bar.moveTo(x + 4, rowY + 14);
        bar.w = w - 8;
        return rowY;
      });
      const ledY = barsY + 84;
      const slot = w / this.leds.length;
      this.leds.forEach((led, i) => led.moveTo(Math.round(x + slot * i + slot / 2 - 6), ledY));
      this.regsY = ledY + 34;
    }

    update(data) {
      this.speedDial.setValue(data.online ? data.speedPct : 0);
      this.mipsDial.setValue(data.online ? data.mips : 0);
      const ratio = function (part, whole) { return whole > 0 ? Math.min(1, part / whole) : 0; };
      const bios = data.bios && data.bios.valid ? data.bios : null;
      if (bios) {
        this.bars[0].setValue(ratio(bios.baseMemoryKB, 640));
        this.barText[0] = "CONVENTIONAL MEMORY  " + bios.baseMemoryKB + " KB of 640 KB";
      } else {
        this.bars[0].setValue(0);
        this.barText[0] = "CONVENTIONAL MEMORY  (the BIOS is not ready)";
      }
      // The speed limit of the CPU: the instructions a second against the chosen MIPS.
      const limit = M.state.mips;
      this.bars[1].setValue(data.online ? ratio(data.mips, limit) : 0);
      this.barText[1] = "CPU LIMIT  " + (data.online ? data.mips.toFixed(1) : "0") + " of " + limit + " MIPS";
      const heap = data.heap;
      this.bars[2].setValue(heap ? ratio(heap.used, heap.limit) : 0);
      this.barText[2] = heap ? "HOST JS HEAP  " + formatSize(heap.used) + " / " + formatSize(heap.limit) : "HOST JS HEAP  N/A";
      const floppies = (M.floppyInfo(0) ? 1 : 0) + (M.floppyInfo(1) ? 1 : 0);
      const hdActive = HD.getActivity(0) || HD.getActivity(1);
      const flags = [
        M.isRunning() ? 1 : 0,
        M.isPaused() ? 2 : 0,
        M.state.audioEnabled ? 1 : 0,
        M.state.crtEnabled && M.state.crtReady ? 1 : 0,
        floppies ? 1 : 0,
        hdActive ? (hdActive === "write" ? 3 : 2) : 0,
      ];
      this.leds.forEach((led, i) => led.setValue(data.online ? flags[i] : 0));
    }

    // The text lines under the LEDs. Exposed for the browser tests.
    systemLines(data) {
      const machine = data.machine;
      const bios = data.bios;
      if (!data.online || !machine || !bios) return [];
      const picture = "PICTURE " + machine.width + "X" + machine.height + (machine.graphical ? " GRAPHICS" : " TEXT");
      if (!bios.valid) return ["BIOS  (not ready)", picture];
      const mode = (bios.videoMode >>> 0).toString(16).toUpperCase().padStart(2, "0") + "H";
      return [
        "MODE " + mode + " " + Logic.videoModeName(bios.videoMode) + " " + bios.columns + "X" + bios.rows + "  " + picture,
        "BASE " + bios.baseMemoryKB + " KB  FLOPPIES " + bios.floppyDrives + "  HARD DISKS " + bios.hardDisks + "  TIMER " + machine.timerHz + " HZ",
        "KEYS " + (bios.flags.length ? bios.flags.join(" ") : "-"),
      ];
    }

    drawContent() {
      const data = window.V86_PCDeckTelemetry.sample();
      this.update(data);
      const readout = data.online
        ? data.fps.toFixed(1) + " FPS  " + data.timerHz.toFixed(1) + " HZ IRQ 0  DECK " + Math.round(frameRate()) + " FPS"
        : "PC OFF";
      drawText(readout, this.x + this.w / 2, this.readoutY, { align: CENTER, color: data.online ? "line" : "pink", maxW: this.w });
      drawSpeedTrace(data.history, this.x, this.traceY, this.w, this.traceH, data.online);
      this.barY.forEach((rowY, i) => drawText(this.barText[i], this.x, rowY, { color: "muted", maxW: this.w }));
      const lines = this.systemLines(data);
      if (!lines.length) return;
      push();
      textFont("monospace");
      noStroke();
      fill(rgba(UI.amber));
      textSize(10);
      textAlign(LEFT, TOP);
      lines.forEach((value, i) => text(W.fitText(value, this.w), this.x, this.regsY + i * 13));
      pop();
    }
  }

  // -------------------------------------------------------------------
  // Layout presets, like the Emulation and Work layouts of classic.html. Each preset sets
  // the position and the visibility of every panel (js/deck/deck_logic.js).

  const PRESET_STORAGE_KEY = "v86_pc_deck_layout_preset";

  function storedPreset() {
    try {
      const value = window.localStorage.getItem(PRESET_STORAGE_KEY);
      return Logic.isPreset(value) ? value : "work";
    } catch (e) {
      return "work";
    }
  }

  function defaultPanels(preset) {
    return Logic.defaultPanels(preset, window.innerWidth, window.innerHeight);
  }

  // The preset in use. Neon Deck calls fitPanels with each new window size (fullscreen on
  // and off, a resized window) until the user moves or resizes a panel.
  let currentPreset = storedPreset();

  function fitPanels(view) {
    return Logic.defaultPanels(currentPreset, view.width, view.height);
  }

  function applyLayoutPreset(name) {
    const d = deck();
    if (!d.layoutManager || !Logic.isPreset(name)) return;
    currentPreset = name;
    d.fitLayout();
    try {
      window.localStorage.setItem(PRESET_STORAGE_KEY, name);
    } catch (e) {
      // The preset still applies without storage.
    }
    M.log("DECK", "Layout preset " + name.toUpperCase());
  }

  // Maps a drop point to the topmost visible panel under it. The screen, the floppy library
  // and the hard disks accept files; the other panels ignore drops.
  function resolveDrop(clientX, clientY) {
    const canvas = document.querySelector("#cnv canvas.p5Canvas");
    const d = deck();
    if (!canvas || !d.layoutManager) return { kind: "screen" };
    const bounds = canvas.getBoundingClientRect();
    const panels = d.layoutManager.getDrawablePanels().map(function (p) {
      return { key: p.key, x: p.x, y: p.y, w: p.w, h: p.h };
    });
    const key = Logic.topPanelAt(panels, clientX - bounds.left, clientY - bounds.top);
    if (key === "screen") return { kind: "screen" };
    if (key === "library") return { kind: "library", folderId: libraryPanel ? libraryPanel.folderId : "root" };
    if (key === "harddisks") return { kind: "harddisks" };
    return null;
  }

  // Panels are created in p5 setup, when the p5 global functions exist.
  function createPanels() {
    screenPanel = new ScreenPanel();
    libraryPanel = new LibraryPanel();
    keyboardWidget = new W.PcKeyboardWidget(M);
    M.setDropResolver(resolveDrop);
    // The screen keeps its mouse events from p5, so the focus guard does not see a click
    // on it: the screen itself blurs the deck text fields.
    if (M.state.canvas) {
      M.state.canvas.addEventListener("pointerdown", function () {
        for (const control of textControls) control.focused = false;
      });
    }
    M.setConfirm(function (title, message) {
      return window.NeonDeck.confirm({ title: title, message: message, confirmLabel: "OK" });
    });
    // Remote sync needs the floppy library, so it starts after the boot.
    const remoteStart = setInterval(function () {
      if (!M.state.booted && !M.state.bootError) return;
      clearInterval(remoteStart);
      if (window.V86_PCDeckRemote && M.state.booted) {
        window.V86_PCDeckRemote.install(function (message) {
          return window.NeonDeck.confirm({ title: "REMOTE MERGE", message: message, confirmLabel: "MERGE" });
        });
      }
    }, 500);
    const panelsPanel = new PanelsPanel();
    // For the console and the browser tests (tests/browser/deck.test.js).
    window.V86_PCDeckPanels = {
      screen: screenPanel,
      library: libraryPanel,
      machine: null,
      snapshots: null,
      keyboard: keyboardWidget,
      telemetry: null,
      panels: panelsPanel,
      applyLayoutPreset: applyLayoutPreset,
      resolveDrop: resolveDrop,
    };
    const panelWidgets = {
      screen: screenPanel,
      machine: new MachinePanel(),
      panels: panelsPanel,
      media: new MediaPanel(),
      keyboard: new WidgetPanel(keyboardWidget),
      library: libraryPanel,
      harddisks: new HardDiskPanel(),
      snapshots: new SnapshotPanel(),
      feed: new FeedPanel(),
      telemetry: new TelemetryPanel(),
      remote: new RemotePanel(),
    };
    window.V86_PCDeckPanels.machine = panelWidgets.machine;
    window.V86_PCDeckPanels.telemetry = panelWidgets.telemetry;
    window.V86_PCDeckPanels.snapshots = panelWidgets.snapshots;
    return Object.keys(panelWidgets).map(function (key) {
      return { key: key, widget: panelWidgets[key] };
    });
  }

  const DECK_FPS = 30;

  deck().configure({
    title: "v86_PC NEON DECK",
    subtitleX: 200,
    minCanvasWidth: Logic.MIN_CANVAS.w,
    minCanvasHeight: Logic.MIN_CANVAS.h,
    canvasMarginX: 44,
    canvasMarginY: 44,
    panels: defaultPanels(storedPreset()),
    fitPanels: fitPanels,
    createPanelWidgets: createPanels,
    // The emulator draws its own canvas, so the deck does not need 60 fps. 30 fps halves
    // the p5 cost and keeps the LEDs and hover feedback smooth.
    onReady: function () {
      frameRate(DECK_FPS);
    },
    createControls: function () {
      return [screenSync, focusGuard, keyboardGuard];
    },
    getTelemetryLog: function () {
      return telemetryLog;
    },
    onPing: function () {
      if (!M.isRunning()) {
        M.log("MACHINE", "The PC is off");
        return;
      }
      M.call("inspect").then(function (c) {
        M.log("MACHINE", "Frames " + c.frames + ", instructions " + c.instructions + ", PC time " + Math.round(c.timeMs) + " ms");
      }).catch(function () { /* turned off meanwhile */ });
    },
    getDiagnostics: function () {
      return {
        emulator: {
          booted: M.state.booted,
          running: M.isRunning(),
          paused: M.isPaused(),
          memoryMB: M.state.memoryMB,
          mips: M.state.mips,
          p5FrameRate: Math.round(frameRate()),
        },
      };
    },
  });
})();
