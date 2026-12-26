#!/bin/sh
set -eu

if [ "$(uname -sm)" != "Linux x86_64" ]; then
	echo "These binaries are for Linux x86_64." >&2
	exit 1
fi

Bin=${1:?Pass a destination folder}
Temp=$(mktemp -d)
trap 'rm -rf -- "$Temp"' EXIT
mkdir -p "$Bin"

Download() {
	curl -fsSL --retry 3 "https://github.com/$1" -o "$Temp/archive.zip"
	printf '%s  %s\n' "$2" "$Temp/archive.zip" | sha256sum -c -
	unzip -oq "$Temp/archive.zip" -d "$Temp"
}

Download oven-sh/bun/releases/download/bun-v1.5.0/bun-linux-x64.zip \
	a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e
install -m 755 "$Temp/bun-linux-x64/bun" "$Bin/bun"

Download luau-lang/luau/releases/download/0.751/luau-ubuntu.zip \
	5078ded062b0fbc9a9250974b4bcaa6cd10886c24ca4cefa75ef6ab6bd4af1e9
install -m 755 "$Temp/luau-compile" "$Bin/luau-compile"

if [ "${2:-}" = "--test" ]; then
	install -m 755 "$Temp/luau" "$Temp/luau-analyze" "$Bin"
	Download lune-org/lune/releases/download/v0.10.5/lune-0.10.5-linux-x86_64.zip \
		1fb5dee6a1afa1d300092805c6e660fe06144d29dd68c45cf6956f040667f791
	install -m 755 "$Temp/lune" "$Bin/lune"
fi
