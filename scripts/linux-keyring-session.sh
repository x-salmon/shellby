#!/bin/sh
# Run a command with a throwaway, unlocked keyring, as a Linux desktop has one:
# Shellby keeps tokens and keys there (safeStorage), so the e2e checks that sign
# in need it. Use inside its own bus:
#   dbus-run-session -- scripts/linux-keyring-session.sh xvfb-run -a npm run e2e:ci
# The keyring's files go in a temp folder that's removed afterwards.
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export XDG_DATA_HOME="$dir"
printf 'shellby-e2e' | gnome-keyring-daemon --unlock --components=secrets >/dev/null
"$@"
