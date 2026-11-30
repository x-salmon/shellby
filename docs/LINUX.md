# Shellby on Linux

Shellby is being ported to Linux (x64 and arm64), from the same code as the Windows
and Mac apps. It isn't released for Linux yet. This page says how each piece works
there, what's done, and what's left. [MAC.md](MAC.md) is the same page for the Mac.

## Two decisions

- **Shellby is an X11 app on Linux.** The crab's windows move themselves, sit under
  or over other apps, and let clicks through around him. Wayland lets an app do none
  of that, so on a Wayland desktop Shellby runs under XWayland
  (`--ozone-platform=x11`). The packaged launcher passes the switch. A run started
  any other way restarts itself once with it (`src/main/linux-display.js`) before it
  takes the single-instance lock.
- **It ships as an AppImage** (x64 and arm64), the Linux format electron-updater
  updates by itself. deb, rpm and tar.gz may follow.

## What XWayland can't do

Under XWayland, X11 only sees other XWayland apps. On a Wayland desktop (GNOME's
default on Ubuntu and Fedora) the crab walks, climbs, sits on the desktop and can be
picked up, but perching and noticing a game mostly miss native Wayland apps, which
include most GNOME apps and browsers. On an X11 desktop everything works.

## Where the port is

| Area | Linux | Status |
|---|---|---|
| Which OS | `src/main/platform.js`: `IS_WIN`, `IS_MAC`, `IS_LINUX`, `osName()`. A branch whose else is Windows or Mac code is a bug on Linux | Done |
| X11, always | `linux-display.js` restarts a Wayland run under XWayland | Done |
| The native layer | `desktop/native-linux.js`, behind native-windows' names (the facade picks it) | Processes and lock screen done; X11 window calls next |
| Processes | `/proc/<pid>/stat` for start times, `/proc/<pid>/exe` for names (dev servers left running from before are found again) | Done |
| Lock the screen | `loginctl lock-session`, then `xdg-screensaver lock` | Done |
| Open in VS Code | `code`, `code-insiders`, `cursor`, `codium` on PATH, then snap and flatpak installs, started directly | Done |
| Folders in another case | Linux disks care about case, so `/A` and `/a` are two folders. Tests ask the disk (`test/helpers/case-blind.js`), not the OS | Done |
| Desktop layer, perching, click-through | X11 through koffi: `_NET_WM_STATE_BELOW`, `_NET_CLIENT_LIST_STACKING`, an X Shape input region (Electron can't forward clicks on Linux) | Next |
| Tray, open at login, `shellby://` | SNI `setContextMenu`, `~/.config/autostart`, a desktop entry | To do |
| Terminal, ssh, the `shellby` command, Health | Linux paths and tools in place of the Windows ones | To do |
| Panel wording and Windows-only controls | `body.os-linux`, a Linux word table | To do |
| Packaging, updates, releases | AppImage, `latest-linux*.yml`, release-guard | To do |
| CI | `linux`: the unit tests. Packaging and `e2e-linux` (under Xvfb) to come | Started |

## Developing on Linux

```bash
npm ci
npm run setup      # says what this machine is missing
npm test
npm run dev:crab
```

`npm run setup` warns when Electron's sandbox can't start: Ubuntu 24.04 and later
block the user namespaces it needs, so the dev copy's `chrome-sandbox` needs to be
setuid root (setup prints the two commands). It also warns when there's no X display.
Transparent windows need a compositing window manager: on a bare one (i3, Openbox
without picom) the crab draws on a black box.
