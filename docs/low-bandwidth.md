# Working on 2G and patchy networks

Many patients reach the hospital over 2G/EDGE (about 50–250 kbps, 300–1000 ms latency) or
lose signal entirely inside the building. The patient app and API are built for that.

## API

- **Compression.** JSON and text answers over 1 KB are compressed: brotli if the phone
  accepts it, otherwise gzip (`apps/api/src/middleware/compression.ts`, Node's built-in
  zlib). Typical lists shrink 5–10×. Streamed files and images are left alone.
- **ETags.** Every answer carries a strong ETag. The app sends it back with `If-None-Match`;
  if nothing changed the server answers `304 Not Modified` with no body (a few hundred bytes).
- Answers still carry `Cache-Control: no-store`: shared proxies never keep patient data.
  Only the patient's own phone keeps a copy (below).

## Patient app

- **Timeouts and retries** (`src/lib/api.ts`). Reads give up after 25 s, writes after 40 s,
  with a clear "The network is very slow" message. Reads are retried twice (1.5 s, 3 s) after a
  dropped connection, timeout or 502/503/504. Writes are retried only when they carry an
  idempotency key, so a booking or payment can never happen twice.
- **Saved copies** (`src/lib/cache.ts`, `src/lib/useCached.ts`). Home, appointments, records,
  prescriptions, lab and imaging reports, bills, hospital stays, notifications, the profile,
  and on the ABHA side the profile, ABHA card and QR, linked hospitals and fetched records open
  instantly from the copy saved on the phone and then refresh. With no signal the copy stays on
  screen with "No internet. Showing what was saved 2 h ago".
  - Stored in the app's private documents folder; deleted at sign-out (ABHA copies when that
    ABHA profile signs out).
  - A copy the server says is gone or no longer allowed (403/404/410) is deleted at once.
    ABDM records past the consent's end date are never shown, even offline.
- **Staying signed in.** If the token refresh fails only because there is no network, the
  session is kept (it used to sign the patient out). The app opens offline on saved copies and
  reconnects later.
- **Outbox** (`src/lib/outbox.ts`). Marking notifications read, cancelling an appointment and
  turning on notifications work offline: they are queued and sent when the app comes back to
  the foreground or any request gets through. Each has an idempotency key. If the hospital
  refuses one later (e.g. the appointment already started) the patient is told. Bookings,
  payments, consent decisions and ABHA sign-in are never queued: they need a live answer.
- **Less polling.** Waiting for ABDM answers (linking, Scan & Share) checks every 2–8 s
  instead of every 0.6–3 s; each check is tiny.

## Testing on a slow network

Android emulator: `emulator -avd <name> -netspeed edge -netdelay edge` (or Extended controls →
Cellular → Network type EDGE, Signal strength poor). iOS: Settings → Developer → Network Link
Conditioner → "Edge" or "Very Bad Network". Check that each screen is usable within about 5 s,
and that turning on airplane mode keeps saved screens readable.

## Not done yet

- Paging and slimmer list fields for very long histories (lists are already limited on the
  server).
- SMS fallback for the OPD token and Scan & Share.
- Optional encryption of the saved copies with a key from the keystore (they are already in the
  app's private storage).
