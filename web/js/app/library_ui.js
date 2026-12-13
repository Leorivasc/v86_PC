// Draws the list of the disk library. The page decides what the buttons do.
(function () {
  "use strict";

  const ICONS = { floppy: "floppy-disk", hdd: "hard-drive", cdrom: "compact-disc" };
  const DRIVES = { floppy: "drive A", hdd: "the hard disk drive", cdrom: "the CD-ROM drive" };

  function size(bytes) {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + " GB";
    if (bytes >= 10 * 1024 * 1024) return Math.round(bytes / (1024 * 1024)) + " MB";
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
    return Math.ceil(bytes / 1024) + " KB";
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(action, icon, title) {
    const node = element("button", "library-btn");
    node.type = "button";
    node.dataset.action = action;
    node.title = title;
    node.setAttribute("aria-label", title);
    node.innerHTML = '<i class="fa-solid fa-' + icon + '" aria-hidden="true"></i>';
    return node;
  }

  // entries: from the library; mounts: { floppy, hdd, cdrom }.
  function render(list, entries, mounts) {
    list.textContent = "";
    if (!entries.length) list.append(element("li", "library-empty", "No disks yet. Add files or make a new hard disk."));
    for (const entry of entries) {
      const inDrive = mounts[entry.kind] === entry.id;
      const item = element("li", inDrive ? "inDrive" : "");
      item.dataset.id = entry.id;
      const icon = element("i", "fa-solid fa-" + ICONS[entry.kind]);
      const name = element("span", "library-name", entry.name);
      name.title = entry.name;
      const actions = element("span", "library-actions");
      actions.append(
        button("mount", inDrive ? "eject" : "arrow-right-to-bracket",
          inDrive ? "Take it out of " + DRIVES[entry.kind] : "Put it in " + DRIVES[entry.kind]),
        button("download", "download", "Download"),
        button("duplicate", "copy", "Make a copy"),
        button("rename", "pen", "Rename"),
        button("delete", "trash", "Delete"));
      item.append(icon, name, element("span", "library-size", size(entry.size)), actions);
      list.append(item);
    }
  }

  window.V86_PCLibraryUI = { render, size };
})();
