# Pneuma

*Greek: πνεῦμα — "breath, spirit"*

A web app that lets anyone send messages and photos to your thermal receipt printer from anywhere in the world. Someone visits your site, types a note, and a few seconds later a little receipt curls out of the printer wherever it lives.

If the printer is offline, messages queue up and print automatically when it reconnects.

Compatible Wi-Fi Epson printers, including the TM-m50, support **direct cloud printing**:
Vercel stores notes privately and the printer fetches them over HTTPS. Your
Mac can be off. See [always-on printing setup](docs/always-on-printing.md).
The local-server instructions below describe the optional legacy mode.

```
    visitor types a note
           │
           ▼
    ┌─────────────┐       HTTPS        ┌─────────────┐
    │   Frontend   │ ───────────────▸  │   Print     │        USB
    │   (Vercel)   │   Cloudflare      │   Server    │ ─────▸ 🖨️
    │   Next.js    │ ◂─── Tunnel ────  │   (local)   │
    └─────────────┘                    └─────────────┘
```

---

![Printed Pneuma receipts spread across a wooden floor](docs/assets/pneuma-receipts.jpg)

## How It Works

In direct cloud mode, the web app validates submissions, converts photos and
stores receipts privately. The printer polls over HTTPS and confirms delivery.
Unconfirmed jobs remain in the queue or archive, and no local server is required.

The optional legacy mode works as follows:

1. A visitor goes to your site and writes a message (text, photo, or both)
2. They enter a passcode and hit send
3. The frontend (hosted on Vercel) validates the passcode and forwards the request through a Cloudflare Tunnel
4. Your local print server receives it, dithers any photos with Floyd-Steinberg, formats everything as ESC/POS commands, and sends it to the printer over USB
5. A receipt prints out

If the printer is off or disconnected, messages are saved to a SQLite queue and print in order when the printer comes back online.

## Features

- **Text + photo printing** — messages are word-wrapped to 48 characters; photos are resized to 576px wide and dithered to 1-bit black-and-white
- **Offline queue** — SQLite-backed message queue with automatic retry (up to 3 attempts) and crash recovery
- **Two-tier passcode system** — separate passcodes for friends (relaxed limits) and public sharing (stricter limits) with per-IP rate limiting
- **USB + network printing** — connect via USB or TCP port 9100 over Ethernet
- **Auto-reconnect** — detects USB attach/detach events and reconnects automatically
- **Cloudflare Tunnel** — no port forwarding or static IP needed; the tunnel connects your local machine to the internet

## Stack

| Component | Technology |
|-----------|-----------|
| Frontend | Next.js 15, React 19, Tailwind CSS 4 |
| Print server | Node.js, Express, TypeScript |
| Database | SQLite via better-sqlite3 (WAL mode) |
| Image processing | sharp + custom Floyd-Steinberg dithering |
| USB communication | `usb` npm package, ESC/POS commands |
| Fonts | EB Garamond, Work Sans |

---

## Getting Started

For printing without a local computer, follow the
[direct cloud setup](docs/always-on-printing.md). The steps below set up the
optional local server and tunnel.

### Prerequisites

- Node.js 22+
- An Epson TM-m30III (or compatible ESC/POS printer) connected via USB
- A Cloudflare account (free tier works) for the tunnel
- A Vercel account for the frontend

### Print Server

```bash
cd server
npm install
cp .env.example .env
# Edit .env — set SERVER_AUTH_TOKEN (generate one: openssl rand -hex 32)

# Test the printer connection:
npm run test-print

# Start the server:
npm run dev
```

The server runs on port 3141 by default.

### Frontend

```bash
cd web
npm install
cp .env.example .env.local
# Edit .env.local — set PRINT_SERVER_URL, passcodes, and SERVER_AUTH_TOKEN

npm run dev
```

Visit `http://localhost:3000`.

### Cloudflare Tunnel

```bash
brew install cloudflared          # macOS
cloudflared tunnel login
cloudflared tunnel create pneuma
cloudflared tunnel route dns pneuma printer.yourdomain.com
cloudflared tunnel run pneuma
```

Set `PRINT_SERVER_URL` in your Vercel environment variables to the tunnel URL.

### Deploy

```bash
# Frontend to Vercel
cd web
vercel --prod

# Print server — run as a background service (optional)
npm install -g pm2
cd server && npm run build
pm2 start npm --name pneuma -- start
pm2 save && pm2 startup
```

---

## Environment Variables

### Frontend (`web/.env.local`)

| Variable | Description |
|---|---|
| `PRINT_SERVER_URL` | Cloudflare Tunnel URL (e.g. `https://printer.yourdomain.com`) |
| `FRIEND_PASSCODE` | Passcode for friends (less restrictive rate limits) |
| `PUBLIC_PASSCODE` | Passcode for public sharing (more restrictive) |
| `SERVER_AUTH_TOKEN` | Shared secret with the print server |

### Print Server (`server/.env`)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3141` | Server port |
| `SERVER_AUTH_TOKEN` | *(required)* | Must match the frontend's token |
| `DB_PATH` | `~/.noteprinter/queue.db` | SQLite database location |
| `PRINTER_TYPE` | `usb` | `usb` or `network` |
| `PRINTER_IP` | — | Required if `PRINTER_TYPE=network` |
| `QUEUE_POLL_INTERVAL` | `30` | Seconds between queue drain checks |

---

## Receipt Layout

Each message prints as a formatted receipt:

```
  Apr 2, 2026, 3:45 PM              ← bold
  from: michael                      ← bold

  Hey, just wanted to say hi from
  the other side of the internet.    ← word-wrapped at 48 chars
  Hope you're having a good day!

  ┌──────────────────────────────┐
  │     (dithered photo)         │   ← 576px wide, Floyd-Steinberg
  └──────────────────────────────┘

              · · ·
             pneuma
                                     ← auto-cut
```

---

## Printer & Paper Guide

### Recommended Printer

The **Epson TM-m50** supports native Server Direct Print over Wi-Fi and has
been tested with direct cloud delivery. Other ESC/POS printers can use the
legacy local-server mode below.

### Other Compatible Printers

Any ESC/POS thermal printer should work with minor adjustments. Some options:

| Printer | Notes |
|---------|-------|
| **Epson TM-m30III** | Recommended. Compact cube form factor, USB + Ethernet, auto-cutter |
| **Epson TM-T20III** | Budget-friendly workhorse, USB + serial |
| **Epson TM-T88VI** | Faster printing, higher throughput, more expensive |
| **Epson TM-m30II** | Previous generation, often available refurbished for less |

Look for Epson models with USB connectivity and an auto-cutter. The `usb` npm package identifies Epson printers by vendor ID `0x04B8`.

### Paper

Standard **80mm thermal paper rolls** work. Look for BPA-free / BPS-free paper — thermal paper contains chemical coatings and the BPA-free versions are better for handling.

| Paper | Notes |
|-------|-------|
| **80mm x 80m thermal rolls** | Standard size, fits all printers above |
| **BPA-free rolls** | Healthier for frequent handling — search "BPA free thermal paper 80mm" |

Most thermal paper is cheap and widely available. A box of 50 rolls will last a very long time.

### macOS Printer Setup

The Epson TM-m30III must be in **Vendor Class** mode (not the default Printer Class) for USB communication to work. Use the [Epson TM Utility](https://download.epson-biz.com/modules/pos/index.php?page=single_soft&cid=9145&scat=31&pcat=3) app to switch it. When first connected, macOS will prompt "Allow accessories to connect?" — click Allow.

### Linux / Raspberry Pi

```bash
sudo apt-get install build-essential libudev-dev
sudo usermod -a -G lp $USER   # then log out and back in
```

---

## API

### `POST /api/print` (Frontend)

Multipart form: `name`, `message`, `image`, `passcode`. The frontend validates the passcode, determines the tier (friend/public), and proxies to the print server with a `Bearer` token.

### `GET /health` (Print Server)

No auth required. Returns printer status and queue depth.

```json
{ "printer": "online", "queue": { "pending": 0, "failed": 0 }, "uptime": 3600 }
```

### Rate Limits

| Tier | Cooldown | Max Message | Max Image |
|------|----------|-------------|-----------|
| Friend | 3 seconds | 1,500 chars | 4 MB |
| Public | 10 seconds | 500 chars | 3 MB |

---

## Project Structure

```
pneuma/
├── server/                   # Print server (runs locally)
│   └── src/
│       ├── index.ts          # Express app, rate limiting, queue worker
│       ├── printer.ts        # USB + network printer connection
│       ├── formatter.ts      # ESC/POS command builder, receipt layout
│       ├── image.ts          # sharp resize + Floyd-Steinberg dithering
│       ├── queue.ts          # SQLite queue with crash recovery
│       ├── types.ts          # Shared types and constants
│       └── test-print.ts     # Printer test script
│
├── web/                      # Frontend (deployed to Vercel)
│   └── src/app/
│       ├── page.tsx          # Main form UI
│       ├── layout.tsx        # Root layout, fonts
│       ├── globals.css       # Tailwind theme, animations
│       └── api/print/
│           └── route.ts      # Passcode validation, proxy to print server
│
├── cloudflared-config.yml    # Cloudflare Tunnel config template
├── Start Pneuma.command      # macOS double-click launcher
└── SETUP.md                  # Detailed setup & usage guide
```

---

## Inspiration

This project is based on [Henry Zoo's receipt printer gist](https://gist.github.com/hzoo/8e778dfeabc90b7443235f463ebdb720) — the idea of a distributed network of thermal printers that people can own and send messages to from anywhere. Pneuma takes that concept and wraps it in a self-hosted web app with offline queuing, image dithering, and a passcode system.

---

## License

MIT
