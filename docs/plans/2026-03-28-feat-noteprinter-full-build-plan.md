---
title: "feat: Build Noteprinter — Thermal Receipt Printer Web App"
type: feat
status: completed
date: 2026-03-28
---

# Build Noteprinter — Thermal Receipt Printer Web App

## Overview

Build a two-part system that lets anyone send messages and photos to a thermal receipt printer from anywhere in the world:

1. **Frontend** — Next.js 15 app on Vercel. Single-page form with a notebook/ruled-paper aesthetic.
2. **Print Server** — Node.js/Express/TypeScript server running locally, connected to an Epson TM-m30III via USB. Exposed through a Cloudflare Tunnel.

The full specification lives in `printSPEC.md`. This plan adapts it for **Next.js 15 + Tailwind v4** and addresses gaps identified during SpecFlow analysis.

## Problem Statement / Motivation

Friends and the public should be able to visit a URL, type a message or drop in a photo, enter a passcode, and have a little receipt print out on a thermal printer. If the printer is offline, messages queue up and print when it reconnects.

## Proposed Solution

Follow the architecture from `printSPEC.md` with these adaptations and gap fixes:

### Spec Adaptations for Latest Versions

**Next.js 15 (React 19):**
- Use `next.config.ts` (TypeScript config, new in 15)
- `await` calls to `headers()` in the route handler (async API change in 15)
- `fetch()` to the print server is uncached by default (correct behavior for a proxy — no config needed)
- Turbopack is the default dev bundler (free speedup)
- Google Fonts via `next/font/google` — unchanged API

**Tailwind CSS v4:**
- No `tailwind.config.ts` — all config in CSS via `@theme` directive
- Replace `@tailwind base/components/utilities` with `@import "tailwindcss"`
- Custom colors via `--color-*` namespace in `@theme`
- Custom fonts via `--font-*` namespace in `@theme`
- Custom animations via `--animate-*` + `@keyframes` inside `@theme`
- PostCSS: use `@tailwindcss/postcss` only (replaces both tailwindcss plugin and autoprefixer)
- `postcss.config.mjs` (ESM)
- Shadow scale shifted: bare `shadow` → now `shadow-sm`, old `shadow-sm` → `shadow-xs`
- Bare `border` defaults to `currentColor` (not gray-200) — must set border color explicitly
- Content detection is automatic (no `content` array needed)

### Gap Fixes (from SpecFlow Analysis)

**Critical — Must Fix:**

1. **Print concurrency (Gaps 2.1–2.3):** All print jobs go through the SQLite queue. The "immediate print" path inserts into the queue and notifies a **single serial worker** — it does NOT bypass the queue. The worker uses an atomic `UPDATE ... SET status = 'printing' WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1 RETURNING *` pattern to prevent duplicate processing.

2. **Startup recovery (Gaps 5.2–5.3):** On server start, reset all `status = 'printing'` jobs back to `pending`. Log a warning if any were found.

3. **Vercel body size limit (Gap 8.3):** Vercel Hobby plan limits request bodies to 4.5MB. Reduce friend-tier max image to **4MB** (from 5MB) to account for multipart overhead. Public tier stays at 3MB.

4. **ESC/POS injection prevention (Gap 1.5):** Strip all bytes in the `0x00–0x1F` range (control characters) and `0x7F–0xFF` range from name and message fields before formatting ESC/POS commands. Only allow printable ASCII after Unicode normalization.

5. **SQLite WAL mode (Gap 5.6):** Enable WAL mode on database open for crash resilience. Critical for Raspberry Pi deployments with SD cards.

6. **USB Vendor Class mode (from USB research):** Document that the printer **must** be switched to Vendor Class mode for USB access on macOS. The macOS kernel driver claims the device in Printer Class mode, blocking libusb. Use the Epson TM Utility to switch. Alternatively, support network printing via TCP port 9100 as a fallback (`PRINTER_TYPE=network`).

**Important — Should Fix:**

7. **Tier in response (Gaps 6.1, 6.4):** Include `{ tier, cooldownSeconds }` in the 200 response so the frontend can set the correct rate limit countdown and adjust the character counter retroactively.

8. **Queue depth limit (Gap 3.1):** Cap at 100 pending messages. Return `{ error: "queue full" }` with status 503 when exceeded.

9. **EXIF auto-rotation (Gap 4.2):** Call `sharp(buffer).rotate()` (parameter-less = auto-rotate from EXIF) before resizing.

10. **Image crop anchor (Gap 4.3):** Crop from the bottom (keep top of image) for tall images exceeding 1200px. Preserves faces in portrait photos.

11. **Brute-force protection (Gap 1.2):** Track failed passcode attempts per IP. After 5 failures in 15 minutes, block that IP with a 429.

12. **Image failure feedback (Gap 4.6):** Return `{ status: "printed", warning: "image could not be processed" }` and surface a toast to the user.

13. **Proxy timeout (Gap 5.4):** Set a 25-second timeout on the Vercel-to-print-server fetch. Vercel Hobby functions timeout at 30s.

**Nice-to-Have (implement if time allows):**

14. Animated image handling — extract first frame silently
15. HEIC support caveat — document that RPi may need `libheif`
16. Admin `GET /queue` endpoint behind auth
17. Basic accessibility (ARIA labels on form fields, focus management)
18. Muted text color contrast check (#8B8680 on #FAF8F5 — likely fails WCAG AA)

## Technical Considerations

### USB Printer on macOS

- The `usb` npm package (v2.17+) ships prebuilt binaries for macOS arm64 (Apple Silicon).
- **Printer must be in Vendor Class mode** — use Epson TM Utility to switch from the factory-default Printer Class mode. Otherwise macOS kernel driver claims the device exclusively.
- Handle macOS USB Restricted Mode: on first connection, macOS prompts "Allow accessories to connect?" — must click Allow.
- Handle sleep/wake re-enumeration: the USB device disappears and reappears. Use `usb.on('attach')`/`usb.on('detach')` events.
- Send ESC/POS `0x1B 0x40` (initialize) before each receipt to clear any stale state from partial writes.

### Network Printing Fallback

The TM-m30III has built-in Ethernet. If USB proves problematic, switch to `PRINTER_TYPE=network` with TCP port 9100. This eliminates all macOS USB driver issues. The ESC/POS commands are identical — only the transport layer changes.

### Architecture Impact

- No database on the frontend — fully stateless
- SQLite on the print server — single file, no external DB dependency
- Print server is the only stateful component
- Cloudflare Tunnel is the only networking dependency

### Performance

- Image dithering is CPU-bound. On a Raspberry Pi Zero, a 5MP photo could take several seconds. The 25s proxy timeout accounts for this.
- Sharp uses libvips (C library) — fast even on constrained hardware.
- SQLite with WAL mode handles concurrent reads/writes efficiently for this scale.

### Security

- Passcode validation happens on Vercel (server-side) — never exposed to browser
- `SERVER_AUTH_TOKEN` proves requests came through the legitimate frontend
- Cloudflare Tunnel URL is never exposed to the browser
- CORS on print server: reject all browser-origin requests (only Vercel server-side proxy calls it)
- Rate limiting enforced both client-side (UX) and server-side (security)
- Input sanitization strips ESC/POS control characters

## Implementation Phases

### Phase 1: Print Server Core

**Goal:** Express server that receives a POST and prints a text receipt via USB.

Files to create:
- `server/package.json` — dependencies: express, usb, better-sqlite3, sharp, multer, dotenv, pngjs, tsx, typescript, types
- `server/tsconfig.json`
- `server/.env.example`
- `server/src/types.ts` — shared interfaces (PrintJob, PrinterStatus, Tier)
- `server/src/printer.ts` — USB connection management (connect, disconnect, write, isConnected, hotplug events). Also network printer support via TCP 9100.
- `server/src/formatter.ts` — ESC/POS command builder: initialize, text, bold, align, size, newline, cut, raster image. Unicode normalization. Word wrapping at 48 chars. Full receipt layout per Section 9.
- `server/src/index.ts` — Express app: `POST /print` (auth, rate limit, queue insert, notify worker), `GET /health`. Startup recovery (reset `printing` → `pending`). CORS rejection.

**Acceptance:**
- `npm run dev` starts the server on port 3141
- `POST /print` with valid auth token prints a text receipt on the Epson TM-m30III via USB
- Receipt layout matches Section 9 (date, name, message, separator, footer, cut)
- `GET /health` returns printer status and queue counts
- Test print script: `npm run test-print`

### Phase 2: Print Server Features

**Goal:** Add image processing, SQLite queue, rate limiting, and all error handling.

Files to create/modify:
- `server/src/image.ts` — sharp resize (576px wide, max 1200px tall, crop from bottom), grayscale, EXIF auto-rotate, Floyd-Steinberg dithering (custom implementation per spec), 1-bit PNG to ESC/POS raster bitmap conversion (`GS v 0`)
- `server/src/queue.ts` — SQLite setup (WAL mode, schema from Section 6), insert, dequeue (atomic status transition), status updates, cleanup (24h printed retention, hourly), queue depth check (max 100), startup recovery

Modify:
- `server/src/index.ts` — wire up queue, rate limiting (in-memory IP map with 5-min cleanup), brute-force protection (5 failures / 15 min), multer for multipart form data, image processing pipeline, single serial print worker with 30s poll interval + immediate notify, 2s delay between prints

**Acceptance:**
- Photo uploads are resized, dithered, and printed as bitmaps
- Messages queue when printer is offline, drain in FIFO when it reconnects
- Rate limiting works per-tier (3s friend, 10s public)
- Failed jobs retry up to 3 times
- Queue capped at 100 pending
- Server startup resets any `printing` jobs to `pending`

### Phase 3: Frontend

**Goal:** Next.js 15 app with Tailwind v4, notebook aesthetic, form, and API proxy.

Files to create:
- `web/package.json` — next, react, react-dom, tailwindcss, @tailwindcss/postcss, typescript, types
- `web/tsconfig.json`
- `web/next.config.ts` — minimal config
- `web/postcss.config.mjs` — `@tailwindcss/postcss` only
- `web/.env.example`
- `web/src/app/globals.css` — `@import "tailwindcss"` + `@theme` block with all custom colors (`--color-cream`, `--color-charcoal`, `--color-muted`, `--color-accent`, `--color-accent-hover`, `--color-error`, `--color-success`, `--color-ruled`, `--color-margin`), fonts (`--font-caveat`, `--font-inter`), animations (`--animate-shake`, `--animate-toast`, `--animate-slide-up` with their `@keyframes`), notebook ruled lines via `repeating-linear-gradient`
- `web/src/app/layout.tsx` — root layout, Google Fonts (Caveat weight 600, Inter weight 400/500), favicon (📮 SVG), meta description, page title "noteprinter"
- `web/src/app/page.tsx` — single-page form: name input (underline-only, localStorage persist), textarea (auto-grow, char counter showing after typing, max 1500), photo drop zone (drag-and-drop + tap-to-upload, 4MB limit client-side, thumbnail preview with remove button), passcode input (visible text, not password), submit button ("send it ✉️" in Caveat). All states: submitting (pulse), success (green + "sent!" + toast), rate limited (countdown on button), error-passcode (inline + shake), error-offline (toast with queued message), error-unreachable (toast). Mobile-first responsive, 480px max-width centered. Slide-up entrance animation.
- `web/src/app/api/print/route.ts` — POST handler: parse multipart form data, validate passcode against `FRIEND_PASSCODE` / `PUBLIC_PASSCODE` env vars, determine tier, forward to `PRINT_SERVER_URL/print` with `Authorization: Bearer <SERVER_AUTH_TOKEN>` and `tier` field. 25s fetch timeout. Return print server response with tier/cooldown info. Handle all error codes (400, 401, 429, 502).

**Acceptance:**
- `npm run dev` starts the frontend on localhost:3000
- Form submits to `/api/print`, which proxies to the print server
- All UI states work (success, error, rate limit, offline queue)
- Notebook aesthetic matches Section 15 design spec
- Mobile and desktop responsive
- Name persists in localStorage across submissions
- Character counter appears on typing, turns red near limit
- Photo upload shows thumbnail preview with remove button

### Phase 4: Integration & Infrastructure

**Goal:** Cloudflare Tunnel connects everything. End-to-end flow works.

Steps:
1. Install `cloudflared` (`brew install cloudflared` on Mac)
2. `cloudflared tunnel login`
3. `cloudflared tunnel create noteprinter`
4. Create `~/.cloudflared/config.yml` per Section 4
5. Route DNS: `cloudflared tunnel route dns noteprinter noteprinter.<domain>.com`
6. Run tunnel: `cloudflared tunnel run noteprinter`
7. Set `PRINT_SERVER_URL` on Vercel to the tunnel URL
8. Set all env vars on Vercel (PRINT_SERVER_URL, FRIEND_PASSCODE, PUBLIC_PASSCODE, SERVER_AUTH_TOKEN)

Additional files:
- `README.md` — setup instructions for all platforms (Mac, Linux/RPi, Windows)
- `.gitignore` — node_modules, .env, .env.local, dist, *.db

**Acceptance:**
- User visits Vercel URL → types message → enters passcode → receipt prints on the Epson TM-m30III
- Photo upload → dithered image prints on receipt
- Printer unplugged → message queues → plug back in → receipt prints
- Wrong passcode → shake animation + inline error
- Rate limiting enforced end-to-end
- `GET /health` accessible via tunnel URL

## System-Wide Impact

- **Interaction graph:** Browser form → Vercel `/api/print` route handler → Cloudflare Tunnel → Express `POST /print` → SQLite queue insert → serial print worker → USB/TCP → printer
- **Error propagation:** Printer errors → queue retry (up to 3x) → failed status. Network errors → Vercel returns 502 → frontend toast. Validation errors → 400/401 → inline UI feedback.
- **State lifecycle risks:** `status = 'printing'` is the risky state. Mitigated by startup recovery (reset to pending) and single-worker serialization.
- **API surface parity:** Two API surfaces: browser → Vercel (passcode auth), Vercel → print server (Bearer token auth). Both documented in Sections 13.

## Acceptance Criteria

### Functional
- [x] Text messages print with correct receipt layout (date, name, message, separator, footer, cut)
- [x] Photos print as dithered black-and-white bitmaps, 576px wide
- [x] Messages with both text and photo print both
- [x] Two-tier passcode system works (friend: 3s/1500chars/4MB, public: 10s/500chars/3MB)
- [x] Wrong passcode shows inline error with shake animation
- [x] Offline printer queues messages; they print when it reconnects
- [x] Rate limiting enforced client-side and server-side
- [x] `GET /health` returns printer and queue status
- [x] Test print script works (`npm run test-print`)
- [ ] Cloudflare Tunnel connects frontend to print server

### Non-Functional
- [x] Print server runs on macOS with USB-connected Epson TM-m30III
- [x] Frontend deploys to Vercel
- [x] SQLite database uses WAL mode
- [x] Input sanitized against ESC/POS injection
- [x] CORS rejects browser-origin requests on print server
- [x] Brute-force protection on passcode attempts

### Quality
- [x] TypeScript strict mode, no `any` types
- [x] All env vars documented in `.env.example` files
- [x] README with setup instructions

## Success Metrics

- End-to-end: visit URL → message prints on receipt printer within 5 seconds
- Offline resilience: queue drains correctly within 60 seconds of printer reconnecting
- Image quality: dithered photos are recognizable and aesthetically pleasing on thermal paper

## Dependencies & Risks

| Dependency | Risk | Mitigation |
|---|---|---|
| USB access on macOS | Kernel driver claims device in Printer Class mode | Switch to Vendor Class mode via Epson TM Utility; fallback to network printing |
| Cloudflare Tunnel | URL changes on quick tunnel restart | Use named tunnel with custom domain; document in README |
| Vercel body size limit | 4.5MB cap on Hobby plan | Reduced friend-tier image max to 4MB |
| `usb` npm package | Native module compilation on some platforms | Prebuilt binaries available; document build-essential requirement for RPi |
| Sharp on RPi | HEIC support may need libheif | Document as optional; most uploads will be JPEG/PNG |
| SQLite on SD card | Power loss corruption | WAL mode + startup integrity check |

## Sources & References

### Specification
- `printSPEC.md` — full product specification (this plan's primary source)

### Framework Documentation
- [Next.js 15 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-15) — async request APIs, caching defaults
- [Tailwind CSS v4 Upgrade Guide](https://tailwindcss.com/docs/upgrade-guide) — CSS-first config, @theme, shadow scale shift
- [Tailwind CSS v4 with Next.js](https://tailwindcss.com/docs/guides/nextjs) — @tailwindcss/postcss setup

### USB & Printing
- [node-usb GitHub](https://github.com/node-usb/node-usb) — USB device access from Node.js
- [Epson ESC/POS Command Reference](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/index.html)
- [Epson TM-m30III Technical Reference](https://files.support.epson.com/pdf/pos/bulk/tm-m30iii_trg_en_revb.pdf)

### Key Technical Decisions
- **Single serial print worker** over direct-print path — prevents race conditions and duplicate prints
- **Vendor Class mode** required for macOS USB access — documented in setup instructions
- **4MB image cap** (down from 5MB) — accommodates Vercel Hobby plan body limit
- **Tailwind v4 @theme** over tailwind.config.ts — CSS-first is the v4 standard
- **WAL mode** for SQLite — crash resilience on SD cards
