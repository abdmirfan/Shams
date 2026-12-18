# Noor licensing (access codes, accounts, 2-device limit)

Sales model (Irfan, 2026-12-18): one-time payment, 25,000 IQD per licence; bulk orders
get a discount (default: 5 or more licences = 15% off; editable in the admin dashboard).
The buyer pays Irfan, Irfan generates an access code in the admin dashboard and sends it.
The user enters **email + access code** in Noor. One licence (= one code) can be active on
**2 devices at once**.

## Parts

| Part | Where | What |
|---|---|---|
| Licence server | `server/licence/` (Cloudflare Worker + D1 `noor-licence`) | Codes, orders, devices, signed tokens |
| Admin dashboard | same Worker, `GET /admin` | Generate codes (single or bulk), link to emails, revoke, free devices |
| App gate | `src-tauri/src/licence.rs` + `src/ui/licence.ts` | Activation screen, offline token check, sign out |

## Codes

Format `NOOR-XXXX-XXXX-XXXX`, alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no 0/O/1/I),
60 random bits. Input is normalised: upper-case, spaces/dashes ignored, `O`->`0` is NOT
done (0 is not in the alphabet). Server compares the normalised 12-char body.

A code is created with an email (linked) or without (bulk orders: the buyer hands codes
out). An unlinked code binds to the first email that activates it. After that only that
email can use it. Emails are compared trimmed + lower-case.

## Token (what the app stores)

`token = b64url(payload_json) + "." + b64url(ed25519_signature(payload_json_bytes))`

payload: `{"v":1,"email":"a@b.c","code":"NOOR-...","device":"<device id>","iat":<unix s>,"exp":<unix s>}`

`exp = iat + 14 days` (offline grace: Noor works offline until exp; every launch with
internet refreshes it). The public key is compiled into the app
(`src-tauri/src/licence.rs`, `PUBLIC_KEY_B64`); the private key is only a Worker secret
(`SIGNING_KEY`, PKCS8 base64).

Device id = hex SHA-256 of `"noor-device:" + Windows MachineGuid` (HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid).

## API (JSON over HTTPS POST, base URL in `licence.rs` `SERVER_URL`)

All answers: `{"ok":true,...}` or `{"ok":false,"error":"<code>", ...}` with HTTP 4xx.

- `POST /api/activate` `{email, code, device, device_name, app_version}`
  - ok -> `{ok, token, devices:[{id,name,last_seen,this}]}`
  - errors: `bad_request`, `bad_code` (no such code or email does not match), `revoked`,
    `device_limit` (+ `devices:[{id,name,last_seen}]`: the app offers "sign out that one")
  - re-activating an already registered device just returns a fresh token.
- `POST /api/refresh` `{token}` -> `{ok, token}` or `revoked` / `signed_out` / `bad_token`
  (`signed_out` = this device was removed, from another device or by the admin).
- `POST /api/release` `{email, code, device_id_row}` -> frees another device of this licence
  (when the limit is hit). Limited to 3 remote sign-outs per licence per 30 days
  (`error: too_many_releases`). Then the app retries activate.
- `POST /api/signout` `{token}` -> frees this device (the "Sign out this device" button).

## App behaviour

- Start: valid token (signature ok, device matches, not expired, clock not rolled back) -> app
  opens; refresh in the background when online. No/expired token -> activation screen.
- Refresh answer `revoked` or `signed_out` -> token deleted, activation screen.
- Network failure never logs out a user with a valid token.
- Settings > Licence: email, expiry of offline period, "Sign out this device".
- Browser dev mode (`npm run dev`, no Tauri) skips the gate.

## Admin dashboard

`https://<worker>/admin`; log in with the admin key (Worker secret `ADMIN_KEY`, kept by
Irfan in `D:\Shams\licence\admin-key.txt`). Generate single or bulk orders, see price
with discount, copy a ready-to-send message (Arabic + English), search, revoke/restore,
change a code's email, remove a device, audit log.

Limits: this stops casual sharing, not a determined cracker patching the exe.

## Status (2026-12-18)

PAUSED by Irfan before deployment. Done: this contract, D1 schema, Worker API + admin API
(`server/licence/src/index.ts`, `shared.ts`). Not done: `server/licence/src/admin.ts`
(dashboard page, imported by index.ts), tests, the app side (licence.rs, activation screen,
settings), key generation + deploy. The empty D1 database `noor-licence` exists on Irfan's
Cloudflare account (free tier). Do not merge until resumed.
