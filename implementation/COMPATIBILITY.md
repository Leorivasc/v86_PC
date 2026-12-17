# Guest compatibility: what v86 changes for each system

This file lists the settings and tweaks that v86 uses to run DOS, Windows 3.x, Windows 9x
and Windows NT, and compares them with what v86_PC does today. Its purpose is to find
what we can add to run more systems.

Sources (read on 2026-12-17, all at v86 commit `3d290f2`, the vendored commit; the
user's fork on GitHub has the same `HEAD`):

- The guest setup guides: `third_party/v86/docs/dos.md`, `windows-31x.md`,
  `windows-9x.md` and `windows-nt.md`. The download links for the drivers are there.
- The system profiles of the v86 web site: the `oses` list in
  `third_party/v86/src/browser/main.js` (about 140 profiles).
- The constructor options: `third_party/v86/src/browser/starter.js` and `src/cpu.js`.
- Comments in the core that name a guest system (`grep -i windows|os/2|reactos` in `src/`).

The tweaks are of three kinds:

1. **Machine settings**: options of the `V86` constructor (memory, ACPI, CPUID). The host
   chooses them. This is where v86_PC can do the most.
2. **Workarounds in the core**: code in v86 for one guest. We already have them, because
   the core is vendored.
3. **Changes in the guest**: drivers and `.INI`/`CONFIG.SYS` lines that the user installs.
   No change to the emulator. We list them so that the user knows them.

## 1. Machine settings per guest

The values of the v86 web site. Default values of v86: memory 64 MB, VGA memory 8 MB,
`acpi: false`, `cpuid_level: 0x16`, NE2000 network card.

| Guest | Memory | Other settings | Source |
|---|---|---|---|
| MS-DOS 4 / 6.22, FreeDOS, DR-DOS | default (64 MB) | none | main.js |
| Windows 1.01 / 2.03 | default | none | main.js |
| Windows 3.0 | 128 MB (64 MB for the CD version) | none | main.js |
| Windows 3.1 / WfW 3.11 | 64 MB | none | main.js |
| Windows 95 | 64 MB | none | main.js |
| Windows 98 | 128 MB | `mac_address_translation` (network in a saved state) | main.js |
| Windows ME | 256 MB | none | main.js |
| Windows NT 3.1 / 3.51 | 256 MB | none | main.js |
| Windows NT 4.0 | 512 MB | **`cpuid_level: 2`**, `acpi: false` | main.js, windows-nt.md 3.2 |
| Windows 2000 | 512 MB | `mac_address_translation`; install as "Standard PC" (F5), not ACPI | main.js, windows-nt.md 4 |
| Windows XP | 256-1024 MB | as Windows 2000 | windows-nt.md 4.1.2 |
| Windows Vista and newer | 512 MB or more | **`acpi: true`** | windows-nt.md 5.2 |
| ReactOS | 512 MB | `acpi: true`, `net_device_type: "virtio"` | main.js |
| Haiku, Redox, 9front, ToaruOS | 128 MB - 1 GB | `acpi: true` | main.js |

Notes:

- `cpuid_level: 2`: Windows NT 4.0 fails when CPUID reports more than level 2 (the same
  problem as on a real Pentium III or newer). v86 writes this in
  `src/rust/cpu/instructions_0f.rs` (CPUID level 0).
- `acpi: false` is the default. Windows 2000/XP installed with ACPI gives "Maximum call
  stack size exceeded" in Chromium, so the guides say: install with "Standard PC".
- The guides install Windows 9x and NT in QEMU first, with `-M pc,acpi=off` and
  `-cpu pentium` for NT, then copy the disk image to v86. The settings are the same as in
  the table.
- The website form exposes: memory, VGA memory, network type and MTU, modem, sound off,
  ACPI and boot order. `cpuid_level` is only in the constructor ("not supported in the UI").

## 2. Workarounds in the core (we have them)

| Place | Guest | What |
|---|---|---|
| `src/ps2.js` (~505, ~687) | Windows NT | Finds NT by the mouse sample rates 200-100-80-60. Then a mouse reset keeps the mouse ID (wheel), because NT resets the mouse after it found the wheel. |
| `src/floppy.js` (~755) | Windows 98 | READ ID ends after a delay of 10 ms. The Windows 98 floppy driver needs it (v86 #1633). |
| `src/ide.js` (~1630) | Windows 9x | The CD table of contents gives the lead-out in MSF. With LBA, Win9x saw the wrong size for discs larger than about 256 MB. |
| `src/ide.js` (~1830) | Windows 3.0 | The ATAPI byte count registers go to 0 after a command (OAK CD-ROM driver). |
| `src/vga.js` (~1253) | Windows 98 | The start screen draws outside the visible memory (virtual height). |
| `src/vga.js` (~2194) | Windows 9x | With the VBEMP driver, a DOS box in a window turns VBE off through ports that Win9x does not virtualize. v86 waits for a real VGA mode write before it turns VBE off. |
| `src/vga.js` (~2322) | Windows 98 | VBE reads give width 1, not 0, before a mode is set (divide error). |
| `src/sb16.js` (~788) | Windows 9x | The CSP/ASP coprocessor is reported absent; `CSPMAN.DLL` crashes when it is present. |
| `src/rust/cpu/instructions_0f.rs` (~1223) | Windows ME | Accepts an APIC base of 0 when ACPI is off. |
| `src/rust/cpu/instructions_0f.rs` (~1231) | Windows XP | Ignores writes to the microcode update MSR. |
| `src/rust/cpu/instructions_0f.rs` (~3456) | OS/2 | `0F A6` (old CMPXCHG) gives #UD, as OS/2 expects. |
| `src/rust/cpu/instructions_0f.rs` (~5297) | Windows 98 | `0F FF` gives #UD. |
| `src/ne2k.js` (~1313) | ReactOS | The receive boundary register can be 0. |
| `src/rust/config.rs` | all | `VMWARE_HYPERVISOR_PORT = true`: the VMware backdoor port and the absolute mouse are always present. |

## 3. Changes in the guest (no change to the emulator)

### DOS (`dos.md`)

- CPU idle: `DOSIDLE.EXE` in `AUTOEXEC.BAT` (MS-DOS) or `FDAPM APMDOS` (FreeDOS). The
  guest does `HLT` when it waits, so the host does less work.
- Network: the NE2000 card is at port `0x300`, IRQ `10` (FreeDOS: `NE2000.COM 0x60 0xA 0x300`).

### Windows 3.1x (`windows-31x.md`)

- CPU idle: `WQGHLT.386` or Amn Refrigerator in `[386Enh]`.
- `dmabuffersize=64` in `[386Enh]` (default 16) for the Sound Blaster.
- **WfW 3.11 only**: replace `keyboard=*vkd` with `VKDA.386` (from `wg0974.exe`). Without
  it the keyboard and the mouse can freeze.
- `CONFIG.SYS` and `AUTOEXEC.BAT`: `HIMEM.SYS`, `SMARTDRV /DOUBLE_BUFFER`, `IFSHLP.SYS`.
- CD-ROM: `OAKCDROM.SYS` with `MSCDEX`.
- Sound Blaster 16: the Creative installer finds the port and IRQ.
- Display: `vbesvga.drv` (VBE modes, up to 16M colours). Our own result: `SVGA256.DRV`
  with `VDDTLI4.386` also works at 1024x768 (2026-12-16). ET4000 drivers do not work: the
  card is a standard VGA with Bochs VBE, not an ET4000.
- Network: WfW 3.11 with NE2000, IRQ 10, and Microsoft TCP/IP-32. Windows 3.1: only PPP
  over the modem with Trumpet Winsock.
- Absolute mouse: `VBMOUSE.EXE` (VBADOS) with `wheel off` (the wheel freezes Windows 3.1x),
  and its Windows driver.

### Windows 9x (`windows-9x.md`)

- Install: Patcher9x boot floppy, a disk of 256 MB to 2 GB, "uncheck all devices" in the
  hardware detection, then `DEVICE=HIMEM.SYS` and `LASTDRIVE=F` in `CONFIG.SYS`.
- Retail CD images have problems (v86 #1556); make the CD smaller or use a hard disk image.
- "Windows protection error" at start: FIX95CPU or Patcher9x (the CPU is too fast for
  Windows 95's timing loop).
- Windows 95 "VFBACKUP could not load VFD.VXD": extract `VFD.VXD` again, or `smartdrv` first
  in `AUTOEXEC.BAT`.
- "It is now safe to turn off your computer" at start: `AutoScan=0` in `MSDOS.SYS`.
- **The floppy works only in MS-DOS compatibility mode.** Remove "Standard Floppy Disk
  Controller" in the Device Manager.
- Display: VBE9x or VMDisp9x (true colour; no DirectX).
- Absolute mouse: `VBMOUSE.EXE` plus `vbmouse.drv`.
- CPU idle: AmnHLT.
- Network: "NE2000 Compatible", IRQ 10, I/O `0300-031F`. Sound: "Creative Labs Sound Blaster
  16 or AWE-32".

### Windows NT (`windows-nt.md`)

- NT 3.1: install from files copied to `C:\install` with `winnt /F /C`.
- NT 3.51: Setup can fail in new QEMU; after install the SuperPack (FAT32, RENEW).
- NT 4.0: F5 at Setup and "Standard PC"; `cpuid_level: 2`. Display: VBEMP; mouse: VMware
  Tools 6.0 `vmmouse.inf`.
- 2000/XP: "Standard PC" (F5); display VBEMP; sound "Sound Blaster 16 or AWE32 (WDM)".
- Vista+: ACPI on; NE2000 driver from a third party.

## 4. v86_PC today (`web/js/core/pc_machine.js`)

| Setting | v86 site | v86_PC | Effect |
|---|---|---|---|
| Memory | 64 MB - 1 GB per profile | 4 to 64 MB in the menu | No Windows ME, NT, 2000 or newer. Windows 98 and NT 3.x are below the site's values. |
| VGA memory | 8 MB | **2 MB** | 1024x768 in 32-bit colour needs 3 MB. The VGA BIOS probably hides the VBE modes that do not fit. Not checked. |
| `acpi` | per profile | not passed (off) | Right for DOS, 3.x, 9x, NT 4, 2000/XP as "Standard PC". No Vista or newer. |
| `cpuid_level` | 2 for NT 4 | not passed (0x16) | Windows NT 4.0 cannot run. |
| Network | NE2000 + relay | NE2000 at 0x300/IRQ 10 is present, with no host side | Drivers install; no packets. |
| Modem (UART) | option | no | No PPP. |
| Absolute mouse | `mouse-absolute` | only `mouse-delta` and `mouse-click` | VBMOUSE loads but cannot follow the host pointer. |
| Hard disk size | up to 2 GB in the guides | up to 1 GB when created; each read copies the whole disk | Win9x and 2000/XP want 1 GB or more. |
| Empty floppy drive | "General failure" | the same | Windows 3.1 Setup with an empty A: gives error #83. A real drive gives "Not ready". |
| Boot order | option | automatic (floppy, then hard disk, then CD) | Enough for now. |

## 5. Candidates

Ordered by cost. The user chooses what we do. Each change in `third_party/` is a generic
fix in its own commit, with a test, listed in `NOTES.md`.

1. **Machine profile with `cpuid_level` and `acpi`** (small, no core change). A "machine"
   setting per start, saved with the snapshot: for example *PC (default)*, *Windows NT 4*
   (`cpuid_level: 2`) and *ACPI PC* (`acpi: true`). Opens NT 4 and Vista-era guests.
2. **More memory** (small). Add 128, 256 and 512 MB to the menu. Check the cost of a
   snapshot (it keeps all the RAM).
3. **VGA memory to 8 MB, or a setting** (small). Check which VBE modes the VGA BIOS shows
   with 2 MB and with 8 MB, and the cost in snapshots.
4. **Absolute mouse** (small to medium). Send `mouse-absolute` with the position on the
   screen when the pointer is not locked. For VBMOUSE in DOS, Windows 3.1x and 9x, and
   `vmmouse` in NT 4.
5. **Empty floppy drive: "Not ready"** (small, core patch in `src/floppy.js`). Fixes Windows
   3.1 Setup error #83 with no disk in A:.
6. **Floppy in Windows 9x protected mode** (unknown). Today it works only in MS-DOS
   compatibility mode. First find out what the Windows 9x driver expects.
7. **Larger hard disks** (medium). Reads without a copy of the whole disk; 2 GB disks.
8. **Network** (large). A host side for the NE2000 (v86 has `fetch` and WISP adapters).
   Needs a decision about servers and privacy.

Not candidates: the changes of section 3 are in the guest. We can give the user a short
guide for each, but we do not ship the drivers (some are proprietary).
