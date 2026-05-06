#!/bin/bash

# Start the print server in a new Terminal tab
osascript -e 'tell application "Terminal"
    activate
    do script "cd ~/Documents/ClaudeCode/print/server && npm run dev"
end tell'

# Small delay so tabs don't collide
sleep 1

# Start the Cloudflare tunnel in another tab
osascript -e 'tell application "Terminal"
    do script "cloudflared tunnel run pneuma"
end tell'
