# Noteprinter — Product Specification

**A web app that lets friends (and the public) send messages and photos to your thermal receipt printer from anywhere in the world.**

Someone visits your site, types a message or drops in a photo, enters the passcode, and a few seconds later a little receipt prints out wherever your printer lives. If the printer is offline, messages queue up and print automatically when it reconnects.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Frontend (Vercel)](#2-frontend-vercel)
3. [Print Server (Local)](#3-print-server-local)
4. [Cloudflare Tunnel](#4-cloudflare-tunnel)
5. [Auth & Rate Limiting](#5-auth--rate-limiting)
6. [Message Queue & Offline Caching](#6-message-queue--offline-caching)
7. [Image Processing & Dithering](#7-image-processing--dithering)
8. [ESC/POS Printing](#8-escpos-printing)
9. [Receipt Layout](#9-receipt-layout)
10. [Setup & Installation](#10-setup--installation)
11. [File Structure](#11-file-structure)
12. [Environment Variables](#12-environment-variables)
13. [API Reference](#13-api-reference)
14. [Error Handling](#14-error-handling)
15. [Design & UI Reference](#15-design--ui-reference)

---

## 1. Architecture Overview

```
┌──────────────────────┐        HTTPS         ┌──────────────────────┐
│                      │ ──────────────────▸  │                      │
│   Frontend (Vercel)  │                      │   Print Server       │
│   Next.js app        │ ◂──────────────────  │   (Mac/PC/RPi)       │
│                      │   Cloudflare Tunnel  │                      │
└──────────────────────┘                      └──────────┬───────────┘
                                                         │ USB
                                                         ▼
                                              ┌──────────────────────┐
                                              │  Epson TM-m30III     │
                                              │  (M363B)             │
                                              └──────────────────────┘
```

**Two deployments:**

1. **Frontend** — a Next.js app deployed to Vercel. Serves the UI and proxies print requests to the print server via Cloudflare Tunnel URL.
2. **Print Server** — a lightweight Node.js/TypeScript server that runs on any machine (Mac, PC, Raspberry Pi Zero) connected to the printer via USB. Exposed to the internet through a Cloudflare Tunnel.

The frontend never talks to the printer directly. It sends an HTTP POST to the print server's tunnel URL, which is stored as an environment variable on Vercel (`PRINT_SERVER_URL`).

---

## 2. Frontend (Vercel)

### Stack

- **Framework:** Next.js 14+ (App Router)
- **Language:** TypeScript
- **Styling:** Tailwind CSS
- **Deployment:** Vercel
- **No database.** The frontend is stateless. All persistence lives on the print server.

### Pages & Routes

#### `/ ` — Main page (the only page)

A single-page app with a form. No routing needed.

#### `/api/print` — API route (Next.js Route Handler)

A POST endpoint that acts as a proxy. It:
1. Receives the form submission from the client
2. Validates the passcode against `FRIEND_PASSCODE` and `PUBLIC_PASSCODE` env vars
3. Forwards the request to `PRINT_SERVER_URL/print`
4. Returns the print server's response to the client

This proxy exists so the Cloudflare Tunnel URL is never exposed to the browser. The passcode validation also happens server-side.

### UI Design: "Notebook" Aesthetic

The vibe is a torn-out notebook page. Playful, minimal, warm. Think: ruled paper background, slightly imperfect, handwritten energy.

**Visual details:**

- **Background:** Off-white / cream (`#FAF8F5`) with faint horizontal ruled lines (like notebook paper), spaced ~28px apart, drawn with CSS (`repeating-linear-gradient`). Optionally a faint left margin line in pink/red (`#E8B4B8`) at about 80px from the left edge.
- **Typography:** Use a clean sans-serif for form elements (Inter or system-ui), but the page title and submit button text should use a handwriting-style font. Use `Caveat` from Google Fonts (it's free, readable, and not too gimmicky). Fallback: `cursive`.
- **Page title:** "send me a note 📮" in Caveat, ~32px, centered, dark charcoal color (`#2C2C2C`).
- **Max width:** 480px, centered. Generous padding. The form should feel like it's sitting on a notepad.
- **Border:** Very subtle torn-paper edge effect on the container. Can be achieved with a CSS `filter: url(#torn)` SVG filter, or just a subtle `box-shadow` and slightly off-kilter `border-radius` (e.g., `2px 8px 4px 6px`). Keep it subtle.
- **Color palette:** Cream background, charcoal text, a single accent color for the submit button. Use a warm muted blue (`#5B7FA5`) or a soft terracotta (`#C67E5A`).

**Form fields (all within a `<form>`):**

1. **Name** — text input, placeholder "your name", optional but defaults to "anon" if blank. Styled with bottom-border-only (no box), like writing on a line.
2. **Message** — `<textarea>`, placeholder "write something...", max 1500 characters. Shows character count as `{count}/1500` in muted small text below the field, only visible once the user starts typing. Same underline styling. Auto-grows vertically as the user types (up to ~8 lines, then scrolls).
3. **Photo** — a drop zone / file input. Styled as a dashed-border rectangle with "📷 drop a photo or tap to upload" text. Accepts `image/*` only. Max file size: 5MB (validate client-side). When an image is selected, show a small thumbnail preview (120px wide) with an "✕" button to remove it. The photo is optional.
4. **Passcode** — text input (NOT password type so the user can see what they're typing), placeholder "passcode". Required. Styled as underline input like the others.
5. **Submit button** — "send it ✉️" in Caveat font. Solid background in the accent color, rounded corners, charcoal or white text. On hover: slight scale-up (`transform: scale(1.03)`). Disabled state: grayed out, no hover effect.

**States & feedback:**

- **Submitting:** Button text changes to "sending..." with a subtle pulse animation. Form inputs are disabled.
- **Success:** Button briefly turns green, text changes to "sent! 🎉" for 2 seconds, then resets. The form clears (name field persists via `localStorage` so the user doesn't have to re-enter it each time). Show a small toast at the top: "your note is on its way to the printer" that fades out after 3 seconds.
- **Rate limited:** If the user tries to submit within 3 seconds of the last submission, disable the button and show countdown text: "wait {n}s..." on the button. The countdown is client-side but also enforced server-side.
- **Error — bad passcode:** Show inline error text below the passcode field: "wrong passcode" in red/terracotta. Shake the passcode input (CSS `animation: shake 0.3s`).
- **Error — printer offline:** Show toast: "printer is sleeping — your note has been saved and will print when it wakes up 💤". This is a success from the user's perspective (the message was queued).
- **Error — server unreachable:** Show toast: "couldn't reach the printer server — try again in a minute".
- **Error — validation:** "message or photo required" if both are empty on submit.

**Other UI details:**

- Mobile-first responsive. On desktop, center the form with more whitespace.
- No header, no footer, no nav. Just the form.
- Subtle page load animation: the notebook "slides up" from the bottom with a slight fade-in (200ms, ease-out).
- The page `<title>` should be "noteprinter".
- Add a `<meta>` description: "send a note to my printer".
- Favicon: use the 📮 emoji as a favicon (use an SVG favicon trick: `<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📮</text></svg>">`).

---

## 3. Print Server (Local)

### Stack

- **Runtime:** Node.js 20+ (not Bun — wider compatibility across Mac/PC/RPi)
- **Language:** TypeScript (compiled with `tsx` for easy running)
- **HTTP framework:** Express.js (widely supported, simple)
- **Database:** SQLite via `better-sqlite3` (for the message queue / offline cache)
- **USB printing:** `usb` npm package for USB device access
- **Image processing:** `sharp` for resizing/grayscale, custom Floyd-Steinberg dithering
- **Process manager (optional):** `pm2` for production, or just `tsx watch` for development

### Server Behavior

The print server runs on port `3141` (configurable via `PORT` env var) and binds to `0.0.0.0`. It:

1. Accepts print jobs via `POST /print`
2. Validates the request (checks auth token, parses form data)
3. If the printer is connected: formats the message as ESC/POS commands and sends them to the printer via USB
4. If the printer is NOT connected: saves the message to SQLite queue with status `pending`
5. Periodically checks (every 30 seconds) if the printer is back online, and if so, processes the queue in FIFO order with a 2-second delay between prints to avoid overwhelming the printer

### Endpoints

See [Section 13: API Reference](#13-api-reference) for full details.

---

## 4. Cloudflare Tunnel

The Cloudflare Tunnel connects the local print server to the internet so the Vercel frontend can reach it.

### Setup (one-time)

1. Install `cloudflared` on the print server machine:
   - **Mac:** `brew install cloudflared`
   - **Linux/RPi:** `curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm -o cloudflared && chmod +x cloudflared && sudo mv cloudflared /usr/local/bin/`
   - **Windows:** Download from [Cloudflare releases](https://github.com/cloudflare/cloudflared/releases)
2. Authenticate: `cloudflared tunnel login`
3. Create the tunnel: `cloudflared tunnel create noteprinter`
4. Create a config file at `~/.cloudflared/config.yml`:
   ```yaml
   tunnel: noteprinter
   credentials-file: /home/<user>/.cloudflared/<tunnel-id>.json

   ingress:
     - hostname: noteprinter.<your-domain>.com
       service: http://localhost:3141
     - service: http_status:404
   ```
5. Route DNS: `cloudflared tunnel route dns noteprinter noteprinter.<your-domain>.com`
6. Run: `cloudflared tunnel run noteprinter`

If you don't have a custom domain, you can use Cloudflare's free `trycloudflare.com` quick tunnels instead:
```bash
cloudflared tunnel --url http://localhost:3141
```
This gives you a random `*.trycloudflare.com` URL. Less stable for long-term use, but fine for testing.

### Running as a Service

For always-on operation (especially on Raspberry Pi):

```bash
sudo cloudflared service install
sudo systemctl enable cloudflared
sudo systemctl start cloudflared
```

### Environment Variable

Once the tunnel is running, set `PRINT_SERVER_URL` on Vercel to the tunnel URL (e.g., `https://noteprinter.yourdomain.com`).

---

## 5. Auth & Rate Limiting

### Two-Tier Passcode System

There are two passcodes, both stored as environment variables on both Vercel and the print server:

| Passcode | Env Var | Purpose | Rate Limit |
|---|---|---|---|
| **Friends** | `FRIEND_PASSCODE` | Give to trusted friends. Less restrictive. | 3 seconds between submissions |
| **Public** | `PUBLIC_PASSCODE` | Share more broadly (social media, etc). More restrictive. | 10 seconds between submissions |

### How Auth Works

1. The user enters the passcode on the frontend.
2. The frontend's `/api/print` route handler checks it against `FRIEND_PASSCODE` and `PUBLIC_PASSCODE` env vars.
3. If it matches one, the request is forwarded to the print server with an `Authorization: Bearer <SERVER_AUTH_TOKEN>` header. The request body also includes a `tier` field (`friend` or `public`) so the print server knows which rate limit to apply.
4. The `SERVER_AUTH_TOKEN` is a shared secret between Vercel and the print server. It proves the request came through the legitimate frontend and already passed passcode validation. It is NOT the user's passcode.
5. The print server validates the `Authorization` header and rejects requests without it. This prevents anyone from hitting the tunnel URL directly.

### Rate Limiting

**Client-side (UX only, not security):**

- After a successful submission, disable the submit button for 3s (friends) or 10s (public) with a visible countdown.
- Store the last submission timestamp in component state.

**Server-side (on the print server):**

- Track last submission timestamp per IP address in memory (a simple `Map<string, number>`).
- If a request comes in within the rate limit window, respond with `429 Too Many Requests` and a `Retry-After` header.
- Clean up the IP map every 5 minutes to prevent memory leaks (delete entries older than 60 seconds).

### Rate Limit Values

| Tier | Minimum gap between prints | Max message length | Max image size |
|---|---|---|---|
| `friend` | 3 seconds | 1500 chars | 5 MB |
| `public` | 10 seconds | 500 chars | 3 MB |

---

## 6. Message Queue & Offline Caching

### SQLite Database

Located at `~/.noteprinter/queue.db` on the print server machine. Created automatically on first run.

### Schema

```sql
CREATE TABLE IF NOT EXISTS print_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT 'anon',
  message TEXT,
  image_data BLOB,            -- dithered PNG as binary, NULL if no image
  tier TEXT NOT NULL,          -- 'friend' or 'public'
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending', 'printing', 'printed', 'failed'
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  printed_at TEXT,
  error TEXT                   -- last error message if failed
);

CREATE INDEX IF NOT EXISTS idx_status ON print_queue(status);
CREATE INDEX IF NOT EXISTS idx_created ON print_queue(created_at);
```

### Queue Processing Logic

```
every 30 seconds:
  1. try to connect to printer (open USB device)
  2. if connection fails → log "printer offline", skip
  3. if connected:
     a. SELECT * FROM print_queue WHERE status = 'pending' ORDER BY created_at ASC
     b. for each job:
        - UPDATE status = 'printing'
        - attempt to print
        - if success: UPDATE status = 'printed', printed_at = now()
        - if failure: INCREMENT attempts, UPDATE error = <message>
          - if attempts >= 3: UPDATE status = 'failed'
          - else: UPDATE status = 'pending' (will retry next cycle)
        - wait 2 seconds between prints
```

### Incoming Request Flow

```
POST /print arrives
  → validate auth token
  → validate rate limit
  → process image (dither if present)
  → INSERT into print_queue with status = 'pending'
  → attempt to print immediately (don't wait for the polling cycle)
  → if print succeeds: update status = 'printed', respond 200
  → if printer offline: respond 200 with { "queued": true }
     (the user sees "your note has been saved and will print when it wakes up")
```

### Retention

- Keep `printed` jobs for 24 hours, then delete them (via a cleanup query that runs once per hour).
- Keep `failed` jobs indefinitely for debugging (manual deletion).

---

## 7. Image Processing & Dithering

When a user uploads an image, the print server processes it before converting to ESC/POS bitmap:

### Pipeline

```
1. Receive image (JPEG, PNG, WebP, HEIC accepted)
2. Resize: scale to 576px wide (the print width of 72mm at 203 DPI = 576 dots),
   maintaining aspect ratio. Max height: 1200px (crop if taller).
3. Convert to grayscale (via sharp)
4. Apply Floyd-Steinberg dithering (custom implementation, not sharp's built-in)
5. Output: 1-bit black-and-white PNG (576px wide)
6. Convert to ESC/POS raster bitmap for printing
```

### Floyd-Steinberg Dithering Implementation

```typescript
function floydSteinbergDither(
  grayscalePixels: Uint8Array,  // single-channel, 0-255
  width: number,
  height: number,
  threshold: number = 128
): Uint8Array {
  // Work on a copy with floats for error diffusion
  const pixels = new Float32Array(grayscalePixels);

  const output = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const oldPixel = pixels[i];
      const newPixel = oldPixel < threshold ? 0 : 255;
      output[i] = newPixel;
      const error = oldPixel - newPixel;

      // Distribute error to neighbors
      if (x + 1 < width)                    pixels[i + 1]         += error * 7 / 16;
      if (x > 0 && y + 1 < height)          pixels[i + width - 1] += error * 3 / 16;
      if (y + 1 < height)                   pixels[i + width]     += error * 5 / 16;
      if (x + 1 < width && y + 1 < height)  pixels[i + width + 1] += error * 1 / 16;
    }
  }

  return output;
}
```

### Image-to-ESC/POS Conversion

After dithering, convert the 1-bit image to ESC/POS raster bitmap format (`GS v 0`):

```
Command: 0x1D 0x76 0x30 0x00 xL xH yL yH [bitmap data]

- xL, xH: width in bytes (576 pixels / 8 = 72 bytes → xL=72, xH=0)
- yL, yH: height in pixels (little-endian)
- bitmap data: each byte = 8 horizontal pixels, MSB first
  - bit 1 = black dot, bit 0 = white (no print)
```

---

## 8. ESC/POS Printing

### USB Connection

The Epson TM-m30III (M363B) connects via USB. The print server uses the `usb` npm package to find and communicate with it.

**Printer identification:**
- Vendor ID: `0x04B8` (Epson)
- Look for interface class 7 (Printer) or 255 (Vendor Specific)

### Connection Management

```typescript
// Pseudocode for USB printer connection
class PrinterConnection {
  private device: USBDevice | null = null;
  private endpoint: USBEndpoint | null = null;

  async connect(): Promise<boolean> {
    // 1. List USB devices
    // 2. Find device with vendorId 0x04B8
    // 3. Open device
    // 4. Claim printer interface
    // 5. Find OUT endpoint (for sending data)
    // Return true if successful, false if printer not found
  }

  async isConnected(): Promise<boolean> {
    // Try to query the device; return false if it throws
  }

  async write(data: Buffer): Promise<void> {
    // Write ESC/POS buffer to the OUT endpoint
    // Retry once on EPIPE/ECONNRESET
  }

  close(): void {
    // Release interface and close device
  }
}
```

### ESC/POS Commands Used

| Command | Hex | Purpose |
|---|---|---|
| Initialize | `1B 40` | Reset printer to defaults |
| Align left | `1B 61 00` | Left-align text |
| Align center | `1B 61 01` | Center text |
| Bold on | `1B 45 01` | Enable bold |
| Bold off | `1B 45 00` | Disable bold |
| Text size | `1D 21 <n>` | Set character size (width/height magnification) |
| Print raster image | `1D 76 30 00 xL xH yL yH [data]` | Print bitmap |
| Feed + cut | `1D 56 41 00` | Feed paper and full cut |
| Line feed | `0A` | Newline |

### Character Encoding

The printer uses Code Page 437 by default. Normalize Unicode before sending:
- Replace smart quotes (`""''`) with ASCII quotes
- Replace em/en dashes (`—–`) with hyphens
- Replace ellipsis (`…`) with `...`
- Strip or replace any other non-ASCII characters

### Line Width

The TM-m30III at 203 DPI with 80mm paper has:
- **Font A (12x24):** 48 characters per line
- **Print width:** 72mm = 576 dots

All text wrapping should target 48 characters.

---

## 9. Receipt Layout

Each printed message follows this layout:

```
┌──────────────────────────────────────────────────┐
│                                                  │  ← 1 blank line
│  Mar 28, 2026, 3:45 PM                          │  ← bold, left-aligned
│  from: michael                                   │  ← bold, left-aligned
│                                                  │  ← 1 blank line
│  Hey, just wanted to say hi from the other       │  ← normal text, word-wrapped
│  side of the internet. Hope you're having a      │     at 48 chars
│  good day!                                       │
│                                                  │  ← 1 blank line
│  ┌────────────────────────────────────────────┐  │
│  │                                            │  │  ← dithered image
│  │           (photo if included)              │  │     576px wide
│  │                                            │  │
│  └────────────────────────────────────────────┘  │
│                                                  │
│                  · · ·                            │  ← centered separator
│              noteprinter                         │  ← centered, small text
│                                                  │  ← 3 blank lines for spacing
│  ═══════════════════════╸ CUT                    │  ← auto-cut
└──────────────────────────────────────────────────┘
```

### ESC/POS Sequence (pseudocode)

```
INIT
NEWLINE × 1
ALIGN LEFT
BOLD ON
TEXT "{formatted date}"
NEWLINE
TEXT "from: {name}"
BOLD OFF
NEWLINE × 2
ALIGN LEFT
TEXT "{word-wrapped message}"    // only if message is non-empty
NEWLINE × 2                      // only if message is non-empty
IMAGE {dithered bitmap}          // only if image is present
NEWLINE × 1
ALIGN CENTER
TEXT "· · ·"
NEWLINE
SIZE 1,1 (normal)
TEXT "noteprinter"
NEWLINE × 4
CUT
```

---

## 10. Setup & Installation

The project should include a comprehensive `README.md` with setup instructions. The setup experience should be as painless as possible on all three target platforms.

### Print Server Setup

#### Prerequisites
- Node.js 20+ installed
- USB cable connected between printer and computer
- **Linux (Raspberry Pi):** `sudo apt-get install build-essential libudev-dev` (for the `usb` npm package)
- **Linux:** User must be in the `lp` group for USB access: `sudo usermod -a -G lp $USER` (then log out and back in). Alternatively, create a udev rule:
  ```bash
  # /etc/udev/rules.d/99-epson-printer.rules
  SUBSYSTEM=="usb", ATTR{idVendor}=="04b8", MODE="0666"
  ```
  Then: `sudo udevadm control --reload-rules && sudo udevadm trigger`
- **macOS:** No special permissions needed for USB HID devices via the `usb` package. If permission errors occur, the server logs should include troubleshooting steps.

#### Install & Run

```bash
git clone <repo>
cd noteprinter/server
npm install

# Copy the example env file
cp .env.example .env
# Edit .env with your values (see Section 12)

# Development (auto-restart on changes):
npm run dev

# Production:
npm run build
npm start

# Or with pm2 for auto-restart on crash / boot:
npm install -g pm2
pm2 start npm --name noteprinter -- start
pm2 save
pm2 startup   # follow the instructions it prints
```

### Frontend Setup

```bash
cd noteprinter/web
npm install
cp .env.example .env.local
# Set PRINT_SERVER_URL, FRIEND_PASSCODE, PUBLIC_PASSCODE, SERVER_AUTH_TOKEN

# Development:
npm run dev

# Deploy to Vercel:
vercel
# Set env vars in Vercel dashboard or via CLI:
vercel env add PRINT_SERVER_URL
vercel env add FRIEND_PASSCODE
vercel env add PUBLIC_PASSCODE
vercel env add SERVER_AUTH_TOKEN
```

---

## 11. File Structure

```
noteprinter/
├── README.md
│
├── web/                            # Frontend (Vercel)
│   ├── package.json
│   ├── tsconfig.json
│   ├── tailwind.config.ts
│   ├── next.config.js
│   ├── .env.example
│   ├── public/
│   │   └── (empty — favicon is inline SVG)
│   └── src/
│       └── app/
│           ├── layout.tsx          # Root layout, Google Fonts (Caveat, Inter)
│           ├── page.tsx            # Main UI with the form
│           ├── globals.css         # Tailwind + notebook ruled lines
│           └── api/
│               └── print/
│                   └── route.ts    # POST handler — validates passcode, proxies to print server
│
├── server/                         # Print Server (local machine)
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example
│   └── src/
│       ├── index.ts                # Express app entry point
│       ├── printer.ts              # USB connection management, ESC/POS command builder
│       ├── queue.ts                # SQLite queue: insert, dequeue, status updates, cleanup
│       ├── image.ts                # sharp resize + Floyd-Steinberg dithering + ESC/POS bitmap
│       ├── formatter.ts            # Compose ESC/POS buffer for a complete receipt
│       └── types.ts                # Shared TypeScript interfaces
│
└── .gitignore
```

---

## 12. Environment Variables

### Frontend (`web/.env.local` / Vercel Dashboard)

```bash
# The Cloudflare Tunnel URL pointing to your print server
PRINT_SERVER_URL=https://noteprinter.yourdomain.com

# Passcodes — the frontend validates these before forwarding
FRIEND_PASSCODE=changeme_friend
PUBLIC_PASSCODE=changeme_public

# Shared secret with the print server — proves request is from the real frontend
SERVER_AUTH_TOKEN=a-long-random-string-generate-with-openssl-rand-hex-32
```

### Print Server (`server/.env`)

```bash
# Port the print server listens on (default: 3141)
PORT=3141

# Shared auth token — must match the frontend's SERVER_AUTH_TOKEN
SERVER_AUTH_TOKEN=a-long-random-string-generate-with-openssl-rand-hex-32

# SQLite database path (default: ~/.noteprinter/queue.db)
DB_PATH=~/.noteprinter/queue.db

# Printer connection type: 'usb' or 'network'
PRINTER_TYPE=usb

# If PRINTER_TYPE=network, the printer's IP address
# PRINTER_IP=192.168.1.100

# Queue poll interval in seconds (default: 30)
QUEUE_POLL_INTERVAL=30
```

---

## 13. API Reference

### Frontend API: `POST /api/print`

Called by the browser. Validates passcode, proxies to print server.

**Request:** `multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | No | Defaults to "anon". Max 50 chars. |
| `message` | string | Conditional | Required if no image. Max 1500 (friend) or 500 (public) chars. |
| `image` | File | Conditional | Required if no message. JPEG/PNG/WebP/HEIC. Max 5MB (friend) or 3MB (public). |
| `passcode` | string | Yes | Must match either FRIEND_PASSCODE or PUBLIC_PASSCODE. |

**Responses:**

| Status | Body | Meaning |
|---|---|---|
| `200` | `{ "status": "printed" }` | Printed immediately |
| `200` | `{ "status": "queued" }` | Printer offline, message saved to queue |
| `400` | `{ "error": "..." }` | Validation error (missing content, too long, bad file type, etc.) |
| `401` | `{ "error": "invalid passcode" }` | Wrong passcode |
| `429` | `{ "error": "rate limited", "retryAfter": <seconds> }` | Too many requests |
| `502` | `{ "error": "print server unreachable" }` | Cloudflare Tunnel down or server not running |

### Print Server API: `POST /print`

Called by the Vercel frontend only.

**Request:** `multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | No | Defaults to "anon" |
| `message` | string | Conditional | Required if no image |
| `image` | File | Conditional | Raw image file (dithering happens server-side) |
| `tier` | string | Yes | `"friend"` or `"public"` — used for rate limiting |

**Headers:**

| Header | Value |
|---|---|
| `Authorization` | `Bearer <SERVER_AUTH_TOKEN>` |

**Responses:**

| Status | Body |
|---|---|
| `200` | `{ "status": "printed" }` or `{ "status": "queued" }` |
| `400` | `{ "error": "..." }` |
| `401` | `{ "error": "unauthorized" }` |
| `429` | `{ "error": "rate limited", "retryAfter": <seconds> }` |

### Print Server API: `GET /health`

Returns printer and queue status. No auth required (useful for monitoring).

**Response:**

```json
{
  "printer": "online" | "offline",
  "queue": {
    "pending": 3,
    "failed": 0
  },
  "uptime": 84321
}
```

---

## 14. Error Handling

### Frontend Errors

| Scenario | User sees |
|---|---|
| Empty message + no image | Inline validation: "write a message or add a photo" |
| Message too long | Character counter turns red, submit disabled |
| Image too large | Inline error: "image must be under 5MB" |
| Bad file type | Inline error: "only images are allowed" |
| Wrong passcode | Inline error below passcode field: "wrong passcode" + shake animation |
| Rate limited | Button shows countdown: "wait {n}s..." |
| Server unreachable | Toast: "couldn't reach the printer server — try again in a minute" |
| Printer offline (queued) | Toast: "your note has been saved and will print when it wakes up 💤" |

### Print Server Errors

| Scenario | Behavior |
|---|---|
| Printer not found on USB | Log warning, set printer status to "offline", queue incoming messages |
| Printer disconnects mid-print | Mark job as failed (will retry up to 3 times), set printer offline |
| USB permission denied | Log with clear instructions for the user's OS |
| Image processing fails | Log error, print the message without the image, add "[image failed]" note |
| SQLite error | Log and respond 500 |
| Out of paper | The printer will report an error status; log it, set printer offline, queue messages |

---

## 15. Design & UI Reference

### Colors

```
Background:     #FAF8F5  (warm cream)
Text:           #2C2C2C  (dark charcoal)
Muted text:     #8B8680  (warm gray)
Accent:         #5B7FA5  (muted blue) — submit button, links
Accent hover:   #4A6B8E  (darker blue)
Error:          #C0543A  (terracotta red)
Success:        #5A8F5A  (muted green)
Ruled lines:    #E8E4DF  (very faint warm gray)
Margin line:    #E8B4B8  (faint pink)
```

### Typography

```
Headings/button: 'Caveat', cursive     (Google Fonts, weight 600)
Body/inputs:     'Inter', system-ui    (Google Fonts, weight 400/500)
```

### Animations

```css
/* Shake for wrong passcode */
@keyframes shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-6px); }
  75% { transform: translateX(6px); }
}

/* Toast fade in/out */
@keyframes toast {
  0% { opacity: 0; transform: translateY(-10px); }
  10% { opacity: 1; transform: translateY(0); }
  90% { opacity: 1; transform: translateY(0); }
  100% { opacity: 0; transform: translateY(-10px); }
}

/* Page load slide up */
@keyframes slideUp {
  from { opacity: 0; transform: translateY(20px); }
  to { opacity: 1; transform: translateY(0); }
}
```

---

## Appendix A: NPM Dependencies

### Frontend (`web/package.json`)

```json
{
  "dependencies": {
    "next": "^14.2.0",
    "react": "^18.3.0",
    "react-dom": "^18.3.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "@types/react": "^18.3.0",
    "autoprefixer": "^10.4.0",
    "postcss": "^8.4.0",
    "tailwindcss": "^3.4.0",
    "typescript": "^5.4.0"
  }
}
```

### Print Server (`server/package.json`)

```json
{
  "dependencies": {
    "better-sqlite3": "^11.0.0",
    "express": "^4.19.0",
    "multer": "^1.4.5-lts.1",
    "sharp": "^0.33.0",
    "usb": "^2.13.0",
    "dotenv": "^16.4.0",
    "pngjs": "^7.0.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0",
    "@types/express": "^4.17.0",
    "@types/multer": "^1.4.0",
    "tsx": "^4.0.0",
    "typescript": "^5.4.0"
  }
}
```

---

## Appendix B: Quick Start Commands for Claude Code

When implementing this project, build it in this order:

1. **Server first:** Get `server/` working with a mock/test print (log to console instead of USB) so you can test the full flow without a physical printer.
2. **Add USB printing:** Wire up the `usb` package to actually send ESC/POS commands.
3. **Add image processing:** Implement the sharp + dithering pipeline.
4. **Add SQLite queue:** Implement offline caching and queue processing.
5. **Frontend:** Build the Next.js app with the form and API route.
6. **Connect:** Set up the Vercel → Cloudflare Tunnel → print server flow.

Include a `test-print` npm script in the server that prints a test receipt (the classic "Hello from noteprinter! 📮" with the current timestamp) to verify the USB connection works.

---

## Appendix C: Network Printing Fallback

The print server should also support network (TCP) printing for printers connected via Ethernet instead of USB. If `PRINTER_TYPE=network` and `PRINTER_IP` is set, use a TCP socket connection to port 9100 instead of USB:

```typescript
import net from 'net';

async function sendToNetworkPrinter(ip: string, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    socket.setTimeout(10000);
    socket.connect(9100, ip, () => {
      socket.write(data, (err) => {
        if (err) reject(err);
        else {
          socket.end();
          resolve();
        }
      });
    });
    socket.on('error', reject);
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Connection timed out'));
    });
  });
}
```

This is useful for the Raspberry Pi setup where the printer might be on the local network via Ethernet rather than USB.
