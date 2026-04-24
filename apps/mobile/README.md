# Second Brain Mobile

Flutter client for the self-hosted Second Brain MCP. Share a URL or note from
any app and it lands in your brain, HMAC-signed against your own backend.

## Features (v0.1)

- One-time QR-code pair flow (or paste payload fallback)
- HMAC-SHA256 signed requests with 300s skew tolerance
- Android share-sheet integration (`ACTION_SEND` for text/plain and images)
- Feed of recent items with pull-to-refresh, tap-to-open, swipe-to-delete
- Markdown-rendered item detail view with "open URL" and delete
- Offline queue: captures made while offline are retried on next launch
- Material 3, light + dark themes, seed color tailwind blue-500

## Platform status

| Platform | Share sheet | Notes |
|---|---|---|
| Android | yes | Min SDK 23, target SDK 34 |
| iOS | v0.2 | Requires native Swift share extension + App Group — see `ios/README.md` |

## Quickstart

Prereqs: Flutter 3.19+ (stable channel).

```bash
cd apps/mobile

# 1) Materialize the platform scaffolding that's too large to check in
#    (Gradle wrapper, Xcode project, launcher icons, etc.). flutter create
#    preserves the files we DID commit (pubspec.yaml, AndroidManifest.xml,
#    Info.plist, lib/, etc.).
flutter create . --project-name secondbrain --org com.secondbrain --platforms=android,ios

# 2) Install dart + native deps
flutter pub get
# iOS only:
cd ios && pod install && cd ..

# 3) Run against a connected device / emulator
flutter run
```

## Pairing

1. Start your backend (see the root README for `packages/mcp-server`).
2. On your laptop, open the backend's pair page in a browser. It displays
   a QR code (and the raw JSON payload below it for copy-paste).
3. Launch the mobile app. On first run it routes straight to the pair page.
4. Point the camera at the QR. The app calls `POST /pair/confirm` and,
   on success, stores `device_id` + `secret_key` in the OS keychain /
   encrypted shared prefs.
5. You're in. Try sharing a URL from Safari / Chrome / Instagram.

## Backend contract

See [`packages/mcp-server`](../../packages/mcp-server) for the canonical
schema. Summary for mobile:

**Pair payload (QR body, JSON):**
```json
{
  "kind": "secondbrain-pair",
  "version": 1,
  "backend_url": "https://brain.example.com",
  "pair_id": "01HXXX...",
  "pair_secret": "base64url..."
}
```

**Pair confirm response (POST /pair/confirm):**
```json
{
  "device_id": "dev_01HXXX",
  "secret_key": "base64url-raw-string",
  "name": "iPhone",
  "backend_url": "https://brain.example.com"
}
```

**HMAC signing (every authenticated request):**

```
ts             = unix seconds
body_digest    = sha256_hex(utf8(body))     # '' body digest for empty body
payload        = `${ts}.${METHOD}.${path}.${body_digest}`
signature      = hmac_sha256_hex(utf8(secret_key), payload)

Headers:
  X-Device-Id:   <device_id>
  X-Timestamp:   <ts>
  Authorization: Bearer <signature>
```

`secret_key` is used as a UTF-8 string; we do **not** base64-decode it
before feeding it to HMAC.

## Development

- Dart entry: `lib/main.dart` → `SecondBrainApp` in `lib/app.dart`.
- Share ingestion: `lib/services/share_handler.dart` (handles cold + warm).
- API + signing: `lib/api/client.dart`.
- Config + pair payload parser: `lib/config.dart`.

### Testing against a local backend

The easiest path: run the backend on your laptop, expose it via
[ngrok](https://ngrok.com) or [tailscale funnel](https://tailscale.com/kb/1223/funnel),
and paste that HTTPS URL into the QR payload. Plain HTTP against a LAN
address works too, but requires
`android:usesCleartextTraffic="true"` on the `<application>` tag and an
`NSAppTransportSecurity` exception in `Info.plist` — neither of which is
enabled here by default.

### Known gaps

- No iOS share extension. iOS users can paste text into the app manually,
  or use a Shortcuts automation that hits `POST /capture` directly.
- No image upload. The Android manifest registers `image/*` so we show up
  in the share sheet, but `ShareHandler` ignores non-text payloads for
  v0.1. Wire this up once the backend has a media endpoint.
- No local full-text search. The feed is just the 20 most recent items.
- `flutter create . ...` is a required step before first run — see above.
