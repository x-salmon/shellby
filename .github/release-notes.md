### Install
1. Install Claude Code and sign in: `npm install -g @anthropic-ai/claude-code`, then `claude auth login`
2. Download **Shellby-Setup-x.y.z.exe** below (or the portable exe). On a Mac: **Shellby-x.y.z-arm64.dmg** for Apple silicon, **Shellby-x.y.z-x64.dmg** for Intel, then drag him to Applications. On Linux: **Shellby-x.y.z-amd64.deb** for Ubuntu and Debian (`sudo apt install ./Shellby-*.deb`), or **Shellby-x.y.z-x86_64.AppImage** for any distro (both also for arm64)

Existing installs update themselves.

> Builds are code-signed by **Jacob Barford**. If Windows SmartScreen still appears (it can for new releases), check the publisher and click **More info → Run anyway**. The Mac build isn't signed by Apple yet: the first time, allow it in **System Settings › Privacy & Security › Open Anyway**, and download new versions from here. The Linux builds aren't OS-signed (Linux has no such thing): check them against **SHA256SUMS-linux.txt**, or with `gh attestation verify <file> -R x-salmon/shellby`. These files are built by GitHub Actions from this tag.

See [CHANGELOG.md](https://github.com/x-salmon/shellby/blob/main/CHANGELOG.md) for what's new.

*Unofficial. Not affiliated with or endorsed by Anthropic.*
