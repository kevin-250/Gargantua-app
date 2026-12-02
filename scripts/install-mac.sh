#!/bin/bash
# Installs (or updates) Argus on macOS from the latest GitHub release:
#   curl -fsSL https://raw.githubusercontent.com/kevin-250/Gargantua-app/main/scripts/install-mac.sh | bash
# Files fetched with curl get no quarantine flag, so the unsigned app opens without macOS's "damaged / unverified" block.
set -euo pipefail

REPO=kevin-250/Gargantua-app
case "$(uname -m)" in
  arm64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) echo "Unsupported Mac: $(uname -m)" >&2; exit 1 ;;
esac

URL=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" |
  grep -o "\"browser_download_url\": *\"[^\"]*darwin-$ARCH[^\"]*\.zip\"" | head -n 1 | sed 's/.*"\(https[^"]*\)"$/\1/')
[ -n "$URL" ] || { echo "The latest release has no macOS download yet." >&2; exit 1; }

# /Applications when we may write there, else the user's own Applications folder (no sudo).
DEST=/Applications
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $(basename "$URL")..."
curl -fL --progress-bar -o "$TMP/argus.zip" "$URL"
ditto -x -k "$TMP/argus.zip" "$TMP/app"
APP=$(find "$TMP/app" -maxdepth 1 -name '*.app' | head -n 1)
[ -n "$APP" ] || { echo "The download has no app inside." >&2; exit 1; }

NAME=$(basename "$APP")
rm -rf "${DEST:?}/$NAME"
mv "$APP" "$DEST/$NAME"
xattr -dr com.apple.quarantine "$DEST/$NAME" 2>/dev/null || true
echo "Installed $DEST/$NAME"
open "$DEST/$NAME"
