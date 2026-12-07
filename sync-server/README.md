# Sync server

A single-file Cloudflare Worker that lets two devices share the workout log. It is not part of the app and is not cached by it.

## What it stores

One encrypted blob per sync code, under a key that is a SHA-256 hash of the code. Each blob is `{ "v": 1, "iv": "...", "data": "..." }`, where `data` is AES-GCM ciphertext made on the device. The server never receives the code or the encryption key, so it cannot read the workouts. It can see how big each blob is and when it changes. It keeps no logs of ids or bodies.

## API

- `GET /v1/<64 hex>`: the stored blob, or 404.
- `PUT /v1/<64 hex>`: replace the blob. The body must be JSON with exactly `v`, `iv` and `data`, at most 1 MB (400 or 413 otherwise).
- `OPTIONS`: CORS preflight. Only the origin in `ALLOWED_ORIGIN` gets CORS headers.

## Deploy (dashboard, no tools needed)

1. In the Cloudflare dashboard, open Workers KV and create a namespace (any name).
2. Create a Worker, open its code editor, paste in `worker.js`, and deploy.
3. In the Worker's settings:
   - Bindings: add a KV namespace binding named `BLOBS` pointing at the namespace from step 1.
   - Variables: add `ALLOWED_ORIGIN` set to the exact origin the app is served from (for example `https://example.github.io`, no trailing slash or path).
4. Copy the Worker's `https://` address into `DEFAULT_SERVER` in `src/sync.js`. The app then needs no address typed in.

The same can be done with the Cloudflare API (upload `worker.js` as an ES module with a KV binding named `BLOBS` and a plain-text variable `ALLOWED_ORIGIN`).

## Limits

- No rate limiting. Anyone who knows a store id can overwrite that blob; the app then refuses to use it ("wrong code or damaged data") and keeps its own data.
- One blob holds the whole log, capped at 1 MB.
- KV reads can lag writes by up to about a minute in other regions; the app's merge copes with that.
