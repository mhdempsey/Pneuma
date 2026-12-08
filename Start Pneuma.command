#!/bin/bash

# Use the repository beside this launcher, without a machine-specific path.
PNEUMA_SERVER_DIR="$(cd "$(dirname "$0")/server" && pwd)" || exit 1
osascript - "$PNEUMA_SERVER_DIR" <<'APPLESCRIPT'
on run argv
    tell application "Terminal"
        activate
        do script "cd " & quoted form of (item 1 of argv) & " && npm run dev"
        delay 1
        do script "cloudflared tunnel run pneuma"
    end tell
end run
APPLESCRIPT
