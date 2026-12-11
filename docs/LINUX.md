# Shellby on Linux

Shellby runs on Linux (x64 and arm64), from the same code as the Windows and Mac
apps. This page covers what's different on Linux, how each Windows-only piece was
carried over, and what's still left. [MAC.md](MAC.md) is the same page for the Mac.

## Three decisions

- **Shellby is an X11 app on Linux.** The crab's windows move themselves, sit under
  or over other apps, and let clicks through around him. Wayland lets an app do none
  of that, so on a Wayland desktop Shellby runs under XWayland
  (`--ozone-platform=x11`). The launcher, the .desktop files and the autostart entry
  pass the switch. A run started any other way restarts itself once with it
  (`src/main/linux-display.js`), before it takes the single-instance lock.
- **It ships as a .deb and an AppImage.** The .deb installs electron-builder's
  AppArmor profile, which Ubuntu 24.04+ needs before Chromium's sandbox can start.
  The AppImage runs anywhere and updates itself, but can't carry that profile, so on
  such a kernel its runtime starts it with `--no-sandbox` (Settings, the log and
  Report a problem say so, and why). It uses electron-builder's static AppImage
  runtime (`toolsets.appimage`), which needs no libfuse2.
- **Linux is its own third case.** "Not Windows" isn't "a Mac": code that differs by
  OS says which of the three it means (`src/main/platform.js`).

## What XWayland can't do

Under XWayland, X11 only sees other XWayland apps. On a Wayland desktop (GNOME's
default on Ubuntu and Fedora) the crab walks, climbs, sits on the desktop and can be
picked up, but perching and noticing a game mostly miss native Wayland apps, which
include most GNOME apps and browsers. On an X11 desktop everything works.

## How each part works on Linux

| Area | Windows | Linux |
|---|---|---|
| The native layer | `native-windows.js` (user32 through koffi) | `native-linux.js` behind the same names: processes from `/proc`; windows in `x11-windows.js` over `xcb.js`, a small libxcb client. XCB, not Xlib: a failed request is a null answer, where Xlib's default error handler ends the process |
| His windows | Owned by the desktop's window | `focusable: false` makes them override-redirect, so the window manager never manages them and ignores requests about them. They're stacked directly (`ConfigureWindow`) against each app's frame: just above the desktop's icons (or the bottom), just above the frame he's on, or over every app, with a light watch that puts him back and leaves other apps' menus alone |
| Click-through | Electron's `forward` | Linux has no `forward`, so a click-through window heard nothing and he couldn't be picked up again. `desktop/mouse-through.js` polls the cursor while a window ignores the mouse and hands the page the moves it would have had |
| Perching | Win32 window list | `_NET_CLIENT_LIST_STACKING`, frames from `_NET_FRAME_EXTENTS` (less a GTK app's shadow), state from `_NET_WM_STATE`, workspaces from `_NET_WM_DESKTOP` |
| Pixels | Physical, converted by Electron | Physical, divided by the screen's one scale factor (`desktop/units.js`) |
| Tray | Click and right-click | A StatusNotifierItem says neither: the menu is set beforehand, "Show Shellby" first, and rebuilt every 15 s. Stock GNOME needs the AppIndicator extension |
| Open at login, links, app menu | The registry | `.desktop` files Shellby writes (`linux-desktop.js`): XDG autostart, and for an AppImage its own launcher, icon and `shellby://` handler, rewritten when it moves |
| Screen locked, session ending | Electron's events | logind's, through `gdbus monitor` (`linux-session.js`), said as powerMonitor's `lock-screen` / `unlock-screen`; a shutdown is marked as no crash |
| Lock the screen | `LockWorkStation` | `loginctl lock-session`, then `xdg-screensaver lock` |
| Secrets | Windows' data protection | The keyring (libsecret, KWallet). With none, Electron says it can't encrypt, so nothing is saved in plain text |
| Temp files | A temp folder per user | `/tmp` is everyone's: files shared with Claude Code (status line, hooks marker) go in `$XDG_RUNTIME_DIR` (`platform.sharedTmp()`), terminal scripts in a private folder that's checked before use |
| Continue in terminal | Windows Terminal | The Mac's self-deleting script, opened in your terminal: `$TERMINAL`, `xdg-terminal-exec`, Ptyxis, GNOME Terminal, Konsole and more in turn |
| ssh | Windows' OpenSSH and its service | `/usr/bin/ssh` and the session's agent (`SSH_AUTH_SOCK`). Passphrases are asked in the panel through a bash helper (its own `/dev/tcp`, no curl), as on a Mac |
| The `shellby` command | User PATH in the registry | `~/.local/share/Shellby/bin`, on PATH through a marked line in `~/.profile` |
| PATH | The user's | A menu launch adopts your login shell's (nvm, `~/.local/bin`), as on a Mac |
| Open in VS Code | `code.cmd` | `code`, `code-insiders`, `cursor`, `codium` on PATH, then snap and flatpak installs |
| Health | PowerShell, LHM | Processes from `ps` (Linux's session processes protected), the system disk and `/home`, nvidia-smi from PATH |
| Ending a task | Job objects | `posix-job.js`, as on a Mac. Your browser or editor is kept when it's installed for the system; a test's headless browser under `~/.cache` or `node_modules` is still ended |
| Dev servers | netstat, PowerShell | `/proc/net/tcp` and each socket's owner in `/proc/<pid>/fd` (`devservers/proc-ports.js`) |
| Updates | NSIS | The AppImage updates itself (staged, like Windows); a .deb or any other copy doesn't, and the panel says so |
| Words | "this PC", "Windows" | "this computer", "Linux", "your keyring", "your terminal", in the panel's and the tray's own text |

## The pieces that were Windows-only

- **Holding up a shutdown** (`src/main/linux-inhibit.js`): while work is at risk,
  Shellby keeps a logind *block* inhibitor with the reason, re-checked every 15 s.
  GNOME's and KDE's log out and shut down dialogs list it and let you go anyway.
  It's held by `systemd-inhibit … cat` on a pipe Shellby holds, so it can't outlive
  him. polkit grants it to the desktop's own user; an ssh session is refused, and
  then he stops asking.
- **Temperatures and fans** (`src/main/health/hwmon.js`): the kernel's own
  `/sys/class/hwmon` (CPU package, AMD/Intel/nouveau GPUs, NVMe and SATA drives,
  fans) and `/sys/class/power_supply` (battery). No helper app; nvidia-smi still
  reads an NVIDIA card.
- **Starts at login** (`src/main/health/startup-linux.js`): the XDG autostart
  entries, yours and everyone's. Switching one of everyone's off writes a
  `Hidden=true` file of yours with the same name (the XDG rule); switching it back
  removes only that file. Nothing in `/etc` is touched, no password asked.
- **Developer clutter**: Docker as everywhere, and the caches where Linux keeps
  them (`~/.cache`, `~/.npm`, `~/.cargo`…).
- **Desk lighting**: OpenRGB from PATH (the distro's) or Flathub's, started with
  its SDK server; "install it for me" uses `flatpak install --user` (no root).
  Reaching USB and motherboard lighting needs OpenRGB's udev rules once, which is
  an administrator's job: the install dialog says so.
- **Push-to-talk dictation** (`src/main/dictation-linux.js`): Linux has no speech
  recognizer of its own, so it's whisper.cpp (`sudo apt install whisper.cpp`) and a
  model (`ggml-base.en.bin`, ~140 MB, in `~/.local/share/whisper.cpp/models` or
  `SHELLBY_WHISPER_MODEL`), recording with `pw-record` (or `arecord`). Offline: the
  audio never leaves the computer. Switching it on without them says what to install.
- **Typing along** (`src/main/keystrokes.js`): the X server's keymap, read 40 times
  a second; a key that was down and isn't counts once. Never which key, and no
  hook in any other app. Under Wayland it hears only while an X11 app is in front.
- **Who has the microphone** (`surroundings.js` `micUsersLinux`): PipeWire's
  `pw-dump`, running input streams by program, minus Shellby, level meters and
  speaker recordings.
- **Now playing**: MPRIS over D-Bus (`src/main/media-linux.js`), which every Linux
  player speaks.

## Building

```bash
npm ci
npm run dist:linux        # AppImage and .deb for x64 and arm64 (the arm64 build needs koffi's arm64 part beside it, as release.yml adds)
npx electron-builder --linux AppImage --x64    # just the one
node scripts/smoke.js dist/Shellby-x.y.z-x86_64.AppImage   # does it start (in a temp home)
```

Never start a packaged build by hand to try it: it ignores `SHELLBY_USER_DATA`, so
it's a real install, with your real profile and, for an AppImage, your app menu and
`shellby://` handler. `scripts/smoke.js` gives it a home of its own.

## Developing on Linux

```bash
npm ci
npm run setup      # says what this machine is missing
npm test
npm run dev:crab
```

- `npm run setup` warns when Electron's sandbox can't start (Ubuntu 24.04+ blocks the
  user namespaces it needs, so the dev copy's `chrome-sandbox` needs to be setuid
  root: setup prints the two commands), and when there's no X display.
- Transparent windows need a compositor: on a bare window manager (i3, Openbox
  without picom) the crab sits on a black box, and the log says so.
- Unit tests never touch your desktop: `npm test` drops `DISPLAY`. The X11 tests run
  on a display you name: `Xvfb :77 & SHELLBY_TEST_DISPLAY=:77 npm test -- test/xcb.test.js`.
- The e2e checks run under Xvfb with no window manager: `xvfb-run -a npm run e2e:ci`.
- Inside Electron, memory libxcb hands out belongs to Chromium's allocator, so it's
  freed with the process's own `free` (`koffi.load(null)`), never glibc's by name:
  that aborts at once. Plain node can't show the difference: only the real app does.

## CI

- **linux:** the unit tests, the X11 layer against Xvfb, and the AppImage built and
  started (`scripts/smoke.js`).
- **e2e-linux:** the UI suite under Xvfb, in three shards, report-only
  (`continue-on-error`) until it's green there, as e2e-mac is.
- **Release:** the `linux` job builds both packages for both architectures onto the
  draft, starts their rollout, and uploads `SHA256SUMS-linux.txt` and provenance;
  `release-guard.js` won't publish without them (`LINUX_BUILT`). See
  [SIGNING.md](SIGNING.md#linux).
