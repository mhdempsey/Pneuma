# Cloud printing validation

## Local checks

Use Node.js 22 or later. From `web/`:

```sh
npm ci
npm test
npx tsc --noEmit --incremental false
npm run build
npm audit
```

The build first checks that `public/` contains no env files, account
configuration, private keys or database files.

From `server/`, run `npm ci`, `npm run build` and `npm audit` to verify the
optional local delivery path. The legacy `npm run lint` command has no ESLint
configuration and is not a completed lint check.

Tests cover printer Digest authentication, XML command injection, callback
validation, receipt image conversion, queue capacity, cooldowns, exclusive
claims, lost confirmations, duplicate results, recoverable printer errors
and migration deduplication.

## Optional private storage check

Run `web/scripts/verifyCloudQueue.ts` with a private env file containing a
private Blob store credential. It uses a disposable namespace and verifies
concurrent enqueues, exclusive claims and durable confirmation, then removes
its test queue. It does not use the production printer queue.

Queue state downloads disable compression and caching so strong ETags can be
used for conditional writes. Conflicting writes retry with bounded backoff.

## Original hardware validation

The direct printing implementation was tested with an Epson TM-m50 in October
2026. With the local server and tunnel stopped, text and photo jobs were
fetched over HTTPS and confirmed by authenticated printer callbacks. A queued
note survived a printer restart. Completed local history was imported without
printing it again, and the archive remained accessible after authentication.

Physical paper-out and cover-open states were tested in the queue state
machine; they were not induced on hardware. The host computer remained on
during validation, with its local print service stopped.

Deployment URLs, account identifiers, device addresses, credentials and
private archive contents are intentionally excluded from this public guide.
