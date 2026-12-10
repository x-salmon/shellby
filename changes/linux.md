### New
- **Shellby runs on Linux.** An AppImage for any distro, and a .deb for Ubuntu and Debian, for x64 and arm64. He walks, climbs and lives on your desktop under your windows, perches on them on an X11 desktop, and has a tray menu, open at login and `shellby://` links. On a Wayland desktop he runs under XWayland. What's different is in [Installing Shellby](docs/INSTALL.md#on-linux).

### Fixed
- **On a Mac, perch stats were never kept,** so he never had a favourite app to sit on.
- **On a Mac, a time-tracking notification arrived empty.**
- **On a Mac, an organisation's managed Claude Code settings were ignored.** They're read from where Claude Code keeps them now.
- **On a Mac, a passphrase ssh asked for never reached the panel.** It's asked there now, as on Windows.
- **On a Mac, the tray menu said "Lock the PC".**
