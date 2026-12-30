#!/bin/sh
# Renders card.html to the 1200x630 share image the site serves at /og.png.
# Needs chrome-headless-shell. Install it with `npx playwright install chromium-headless-shell`,
# or point CHROME at your own copy.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../apps/worker/public/og.png"
if [ -z "$CHROME" ]; then
  CHROME="$(find "$HOME/Library/Caches/ms-playwright" "$HOME/.cache/ms-playwright" \
    -type f \( -name chrome-headless-shell -o -name headless_shell \) 2>/dev/null | sort | tail -1)"
fi
[ -n "$CHROME" ] || { echo 'chrome-headless-shell not found. Set CHROME to its path.' >&2; exit 1; }
profile="$(mktemp -d)"
trap 'rm -rf "$profile"' EXIT
"$CHROME" --headless --disable-gpu --hide-scrollbars --user-data-dir="$profile" \
  --allow-file-access-from-files --force-device-scale-factor=1 --window-size=1200,630 \
  --virtual-time-budget=3000 --screenshot="$out" "file://$here/card.html"
