# Printing without an always-on computer

Pneuma supports Epson Server Direct Print on compatible printers, including
the TM-m50. The printer fetches receipts over HTTPS and confirms each result.
Vercel handles submissions, photo conversion, a private queue and the archive.

```text
Visitor -> your HTTPS site -> private cloud queue
                                    ^
                                    |
                           Epson polls over HTTPS
                           and confirms each result
```

Keep the printer powered on, connected to Wi-Fi and stocked with paper. Notes
submitted while it is offline remain queued until it checks in. Neither the
local `server/` application nor a Cloudflare tunnel is required in direct mode.

## Cloud setup

1. Deploy `web/` to Vercel using Node.js 22 or later.
2. Create a **private** Vercel Blob store and set its credential as
   `PRINTER_BLOB_READ_WRITE_TOKEN` in the deployment environment.
3. Set `PRINT_DELIVERY_MODE=direct` and choose a `PRINTER_ID`.
4. Generate a separate machine credential with `openssl rand -hex 15` and
   store it as `PRINTER_AUTH_PASSWORD`. The tested firmware accepts at most
   30 characters. This credential is separate from the printer admin login.
5. Set unique `FRIEND_PASSCODE`, `PUBLIC_PASSCODE`, `ADMIN_PASSWORD` and
   `SERVER_AUTH_TOKEN` values. The latter can be generated with
   `openssl rand -hex 32`.
6. Redeploy after setting environment variables.

Use `web/.env.example` as a variable reference. Keep actual credentials in
your deployment's secret settings or ignored local env files. Never put env
files, account configuration or queue exports in `web/public/`.

## Printer setup

Open your printer's Web Config interface from its local network address.
Use your device's manual for initial access, then choose a unique administrator
password. Keep its address, serial number and login information private.

Configure the following on supported firmware:

- Enable ePOS-Print and Server Direct Print.
- Set the destination to `https://yourdomain.com/api/printer`.
- Set the polling interval to 10 seconds.
- Match the ID and password to `PRINTER_ID` and `PRINTER_AUTH_PASSWORD`.
- Enable HTTPS server certificate verification and install the appropriate
  trusted root certificate for your site's certificate chain.
- Enable time synchronization so certificate validation can work correctly.

Pneuma uses SDP version 2.00, Digest authentication and `PrintResponse`
callbacks. Consult Epson's
[Server Direct Print manual](https://files.support.epson.com/pdf/pos/bulk/server_direct_print_um_en_revk.pdf)
and your model's technical reference for firmware-specific settings.

## Delivery and archive

Conditional storage writes prevent concurrent submissions from overwriting
one another and prevent simultaneous polls from claiming the same receipt.
A receipt is marked printed after a successful callback. Duplicate results
are safe. Paper and cover errors wait for recovery. If confirmation is lost,
the job is retained as uncertain rather than automatically printed again.

The archive at `/archive` requires `ADMIN_PASSWORD`. Receipts and queue state
stay in private storage. Preview and development environments use separate
queue namespaces. The legacy `/api/queue` returns no jobs in direct mode,
preventing an old local worker from consuming native printer jobs.

## Migration and rollback

Before switching from the local server, finish all pending local jobs. The
`web/scripts/migratePrinterQueue.ts` helper can import completed SQLite
history from a private JSON snapshot and migrate legacy Blob queue entries.
Keep snapshots outside the repository and public assets. If a legacy Redis
queue is configured, drain it through the old worker before switching.

For rollback, disable Server Direct Print first, set
`PRINT_DELIVERY_MODE=legacy`, deploy, then start the local server and tunnel.
Pending native jobs remain in private storage and need deliberate migration
before the legacy worker can deliver them.

See [cloud-printing-validation.md](cloud-printing-validation.md) for local
checks and the scope of the original hardware validation.
