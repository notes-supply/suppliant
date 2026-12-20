#!/bin/sh
set -eu

repo="notes-supply/suppliant"
target="ardia"
from=""

usage() {
	cat <<'EOF'
Install Suppliant.

  install.sh               install the Ardia plugin from the latest release
  install.sh --chromium    install the Chromium extension from the latest release
  install.sh --from DIR    install a plugin or extension folder you built

Settings are read from ~/.config/suppliant/config.json and theme.json
(or Omarchy's theme). Ardia picks up edits live; rerun with --chromium
after editing them to refresh the Chromium copy.
EOF
}

while [ $# -gt 0 ]; do
	case "$1" in
	--chromium) target="chromium" ;;
	--from)
		[ $# -ge 2 ] || { usage >&2; exit 2; }
		from="$2"
		shift
		;;
	-h | --help) usage; exit 0 ;;
	*) echo "install.sh: unknown option $1" >&2; usage >&2; exit 2 ;;
	esac
	shift
done

config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
state_home="${XDG_STATE_HOME:-$HOME/.local/state}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -n "$from" ]; then
	[ -d "$from" ] || { echo "install.sh: $from isn't a folder" >&2; exit 1; }
	src="$from"
	[ -f "$src/plugin.json" ] || target="chromium"
else
	command -v curl >/dev/null || { echo "install.sh: needs curl" >&2; exit 1; }
	command -v unzip >/dev/null || { echo "install.sh: needs unzip" >&2; exit 1; }
	asset="suppliant-$target.zip"
	curl -fsSL "https://github.com/$repo/releases/latest/download/$asset" -o "$work/$asset"
	unzip -q "$work/$asset" -d "$work/unpacked"
	src="$work/unpacked"
	[ "$target" = "ardia" ] && src="$work/unpacked/suppliant"
fi

if [ "$target" = "ardia" ]; then
	[ -f "$src/plugin.json" ] || { echo "install.sh: $src has no plugin.json" >&2; exit 1; }
	dest="$config_home/ardia/plugins/suppliant"
	mkdir -p "$config_home/suppliant"
else
	[ -f "$src/manifest.json" ] || { echo "install.sh: $src has no manifest.json" >&2; exit 1; }
	dest="${XDG_DATA_HOME:-$HOME/.local/share}/suppliant/chromium"
fi

parent="$(dirname "$dest")"
staging="$(dirname "$parent")/.suppliant-install-$$"
mkdir -p "$parent"
rm -rf "$staging"
cp -R "$src" "$staging"

if [ "$target" = "chromium" ]; then
	[ -f "$config_home/suppliant/config.json" ] && cp "$config_home/suppliant/config.json" "$staging/config.json"
	for theme in "$config_home/suppliant/theme.json" "$state_home/omarchy/current/theme/suppliant-theme.json"; do
		if [ -f "$theme" ]; then
			cp "$theme" "$staging/theme.json"
			break
		fi
	done
fi

if [ -e "$dest" ]; then
	mv "$dest" "$staging.old"
fi
mv "$staging" "$dest"
rm -rf "$staging.old"

version="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$dest/$([ "$target" = "ardia" ] && echo plugin.json || echo manifest.json)" | head -n 1)"
if [ "$target" = "ardia" ]; then
	echo "Installed Suppliant $version into $dest."
	echo "Turn it on in Ardia: Settings › Plugins › Suppliant."
else
	echo "Installed Suppliant $version into $dest."
	echo "Load it with --load-extension=$dest (for example in ~/.config/chromium-flags.conf),"
	echo "or in chrome://extensions with Developer mode › Load unpacked."
fi
