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
| The native layer | `desktop/native-linux.js`, behind native-windows' names (the facade picks it). Windows in `x11-windows.js`, over `xcb.js` (libxcb through koffi: a failed request is a null answer, where Xlib's default error handler would end the process) | Done; checked on Xvfb, not yet under a window manager |
| Processes | `/proc/<pid>/stat` for start times, `/proc/<pid>/exe` for names (dev servers left running from before are found again) | Done |
| Lock the screen | `loginctl lock-session`, then `xdg-screensaver lock` | Done |
| Open in VS Code | `code`, `code-insiders`, `cursor`, `codium` on PATH, then snap and flatpak installs, started directly | Done |
| Folders in another case | Linux disks care about case, so `/A` and `/a` are two folders. Tests ask the disk (`test/helpers/case-blind.js`), not the OS | Done |
| Click-through | Electron's `forward` doesn't exist on Linux, so `desktop/mouse-through.js` polls the cursor while a window ignores the mouse and hands the page the moves it would have had | Done; checked on Xvfb |
| Desktop layer, perching, on top | His windows are `focusable: false`, which Electron makes override-redirect on X11: the window manager never manages them and ignores requests about them. So they're stacked directly (`ConfigureWindow`) against each app's frame: just above the desktop's icons (or the very bottom), just above the frame he's perched on, or over every app. A light watch puts him back when the window manager raises something over him, and leaves other apps' menus and tooltips alone | Done; checked under Openbox. GNOME (Mutter, XWayland) and KDE still to try |
| Units | X reports physical pixels; `desktop/units.js` divides by the one scale factor | Done |
| Tray | Linux trays (StatusNotifierItem) don't say they were clicked: the menu is set beforehand, "Show Shellby" first, and rebuilt every 15 s. Stock GNOME shows none without the AppIndicator extension | Done |
| Open at login | `~/.config/autostart/shellby.desktop`, pointing at the AppImage | Done |
| `shellby://`, the app menu | An AppImage writes its own `~/.local/share/applications/shellby.desktop` (and icon), rewritten when it moves, and claims the link with `xdg-mime` | Done |
| Screen locked, session ending | Electron says neither on Linux: `linux-session.js` listens to logind (`gdbus monitor`) and says `lock-screen` / `unlock-screen` on powerMonitor, and marks a shutdown as no crash | Done; parsing checked against real gdbus output |
| Secrets | `safeStorage` uses the keyring (libsecret, KWallet). With none, Electron 45 says encryption isn't available, so nothing is saved in plain text and the panel says why | Checked: no code needed |
| Notifications | Plain ones: the themed look is Windows' toast XML | Done |
| Terminal, ssh, the `shellby` command, Health | Linux paths and tools in place of the Windows ones | To do |
| Panel wording and Windows-only controls | `body.os-linux`, a Linux word table | To do |
| Packaging, updates, releases | AppImage, `latest-linux*.yml`, release-guard | To do |
| CI | `linux`: the unit tests. Packaging and `e2e-linux` (under Xvfb) to come | Started |

## Not on Linux (yet)

Hidden rather than shown broken (`.win-only`, hidden by `body.os-linux`):

- **Holding up a shutdown** while work is at risk. Linux asks for an inhibitor
  *before* a shutdown (logind), where Windows asks each app at the time.
- **Temperatures and fans, startup apps** in Health, **OpenRGB**, **Developer clutter**.
- **Push-to-talk** dictation (no system recognizer), **Typing along**.
- **Who has the microphone**: Windows' registry list; PipeWire could say.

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
without picom) the crab draws on a black box, and the log says so.

Override-redirect also means the window manager never moves, constrains or
focuses his windows, keeps them off the taskbar and on every workspace, and his
frame-by-frame moves go straight to the X server.

Unit tests never touch your desktop: `npm test` drops `DISPLAY`. The X11 tests run
on a display you name, an Xvfb of their own:

```bash
Xvfb :77 & SHELLBY_TEST_DISPLAY=:77 npm test -- test/xcb.test.js
```

Inside Electron, memory libxcb hands out belongs to Chromium's allocator, so it's
freed with the process's own `free` (`koffi.load(null)`), never glibc's by name:
that aborts at once with "free(): invalid size". Plain node can't show the
difference, so only a run of the real app catches it.
