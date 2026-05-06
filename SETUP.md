# Pneuma — Setup & Usage Guide

Pneuma lets people send messages and photos to your thermal receipt printer from a public web URL.

---

## How It Works

```
Visitor goes to your Pneuma site (hosted on Vercel)
    → types a message, enters one of your passcodes
    → Vercel forwards it through a Cloudflare Tunnel
    → your Mac receives it and prints it on the Epson printer
```

Three things need to be running on your Mac:

1. **The print server** — receives messages and talks to the printer
2. **The Cloudflare tunnel** — connects your Mac to the internet
3. **The printer** — plugged in via USB

---

## Day-to-Day Usage (once everything is set up)

### Starting everything

Open Terminal (press `Cmd + Space`, type "Terminal", press Enter), then run:

```
cd /path/to/pneuma/server
npm run dev
```

In a **second** Terminal tab (`Cmd + T`):

```
cloudflared tunnel run pneuma
```

That's it. Leave both running. The website is hosted by Vercel; these two commands just keep your local printer connected.

### Stopping everything

Press `Ctrl + C` in each terminal tab, or just close Terminal.

### Testing the printer

```
cd /path/to/pneuma/server
npm run test-print
```

If a test receipt prints, everything works.

### Checking if the printer is reachable

Visit your print server health URL in your browser:

```
https://printer.yourdomain.com/health
```

You should see something like:
```json
{"printer":"online","queue":{"pending":0,"failed":0},"uptime":1234}
```

If it says "online", you're good. If it errors, the tunnel or server isn't running.

---

## Auto-Start on Login (so you don't have to remember)

To make everything start automatically when you log in to your Mac, run these once:

```
cp /path/to/pneuma/com.pneuma.cloudflared.plist ~/Library/LaunchAgents/
cp /path/to/pneuma/com.pneuma.server.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.pneuma.cloudflared.plist
launchctl load ~/Library/LaunchAgents/com.pneuma.server.plist
```

After this, both the tunnel and server will start every time you log in. You can check the logs at:

```
cat /tmp/pneuma-server.log
cat /tmp/pneuma-cloudflared.log
```

To **stop** the auto-start:

```
launchctl unload ~/Library/LaunchAgents/com.pneuma.cloudflared.plist
launchctl unload ~/Library/LaunchAgents/com.pneuma.server.plist
```

---

## First-Time Setup (if starting from scratch)

### Prerequisites

- macOS with Homebrew installed
- Node.js 20+ installed (check with `node --version`)
- The Epson TM-m30III printer plugged in via USB
- A Cloudflare account with a domain you control

### 1. Install dependencies

```
# Install cloudflared (the tunnel)
brew install cloudflared

# Install server dependencies
cd /path/to/pneuma/server
npm install

# Install frontend dependencies
cd /path/to/pneuma/web
npm install
```

### 2. Set up the server env file

```
cd /path/to/pneuma/server
cp .env.example .env
```

Edit `server/.env` and set:
- `SERVER_AUTH_TOKEN` — must match the value in Vercel. Generate a new value with `openssl rand -hex 32`.

### 3. Set up Cloudflare Tunnel

```
cloudflared tunnel login
cloudflared tunnel create pneuma
cloudflared tunnel route dns pneuma printer.yourdomain.com
```

Then copy the config:

```
cp /path/to/pneuma/cloudflared-config.yml ~/.cloudflared/config.yml
```

### 4. Deploy the frontend to Vercel

```
cd /path/to/pneuma/web
vercel --prod
```

The env vars on Vercel are:
- `PRINT_SERVER_URL` = `https://printer.yourdomain.com`
- `FRIEND_PASSCODE` = a private passcode for trusted users
- `PUBLIC_PASSCODE` = a separate passcode for broader sharing
- `SERVER_AUTH_TOKEN` = (same as server/.env)

### 5. Printer setup on macOS

- Plug in the Epson TM-m30III via USB
- When macOS asks "Allow accessories to connect?" — click **Allow**
- The printer should be in **Vendor Class mode** (use Epson TM Utility app to check/switch)

---

## Passcodes

| Who | Passcode | Limits |
|-----|----------|--------|
| Friends | your private friend passcode | 3s cooldown, 1500 chars, 4MB images |
| Public | your public sharing passcode | 10s cooldown, 500 chars, 3MB images |

To change passcodes, update them in both places:
1. `server/.env` — no, passcodes are only on Vercel
2. Vercel dashboard → your Pneuma project → Settings → Environment Variables

---

## Troubleshooting

### "Can't reach the printer server"
- Is the print server running? → `cd /path/to/pneuma/server && npm run dev`
- Is the tunnel running? → `cloudflared tunnel run pneuma`
- Check health: visit `https://printer.yourdomain.com/health`

### Printer says "offline"
- Is the printer plugged in and powered on?
- Is the USB cable connected?
- Run `npm run test-print` to check

### Messages queued but not printing
- The printer was probably offline when messages came in
- They'll print automatically when the printer comes back online
- Check the queue: `https://printer.yourdomain.com/health`

### Website not loading
- The website is on Vercel — it should always be up
- Check the Vercel dashboard for your project
- DNS might need time to propagate (up to an hour)

---

## Key URLs

| What | URL |
|------|-----|
| Website (public) | `https://pneuma.yourdomain.com` |
| Vercel dashboard | your Vercel project dashboard |
| Printer health | `https://printer.yourdomain.com/health` |
| GitHub repo | your repository URL |
| Cloudflare dashboard | https://dash.cloudflare.com |

---

## File Locations

```
/path/to/pneuma/
├── server/              ← print server (runs on your Mac)
│   ├── src/             ← server source code
│   └── .env             ← server secrets (auth token)
├── web/                 ← frontend (deployed to Vercel)
│   ├── src/app/         ← Next.js pages and API routes
│   └── .env.local       ← local dev secrets
├── cloudflared-config.yml   ← tunnel config (copied to ~/.cloudflared/)
├── com.pneuma.*.plist       ← auto-start configs (copied to ~/Library/LaunchAgents/)
├── SETUP.md             ← this file
└── README.md            ← technical docs
```

---

## Making Changes

### Update the website design
Edit files in `web/src/app/`, then deploy:
```
cd /path/to/pneuma/web
vercel --prod
```

### Update the print server
Edit files in `server/src/`, then restart:
```
# If running manually, just Ctrl+C and re-run npm run dev
# If using auto-start, restart the service:
launchctl unload ~/Library/LaunchAgents/com.pneuma.server.plist
launchctl load ~/Library/LaunchAgents/com.pneuma.server.plist
```

### Push changes to GitHub
```
cd /path/to/pneuma
git add -A
git commit -m "description of changes"
git push origin main
```
