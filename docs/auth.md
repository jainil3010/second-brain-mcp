# Authentication

Second Brain uses a **device-paired HMAC-SHA256 bearer token** scheme. No
OAuth, no accounts, no cloud identity provider. Every authenticated request
is individually signed with a short replay window.

## The flow in 3 steps

### 1. Pair request

The backend exposes a public, rate-limited `GET /pair` endpoint. It returns:

```json
{
  "pair_id": "<uuid>",
  "pair_secret": "<base64url 32-byte random>",
  "backend_url": "http://localhost:8467",
  "qr_data_url": "data:image/png;base64,...",
  "qr_payload": "{\"kind\":\"secondbrain-pair\",\"version\":1,...}",
  "expires_in_seconds": 300
}
```

The pair request is valid for 5 minutes. Its `sha256(pair_secret)` is stored
in `pair_requests.secret_hash` — the cleartext `pair_secret` never hits disk.

### 2. Pair confirm

The mobile app (or CLI) scans the QR, then:

```
POST /pair/confirm
Content-Type: application/json

{
  "pair_id": "<from QR>",
  "pair_secret": "<from QR>",
  "device_name": "My Pixel 8"
}
```

Backend verifies `sha256(pair_secret)` matches the stored hash, marks the
pair request consumed, mints a new `devices` row, and returns **once**:

```json
{
  "device_id": "<uuid>",
  "secret_key": "<base64url 32-byte random>",
  "name": "My Pixel 8",
  "backend_url": "http://localhost:8467"
}
```

The `secret_key` is stored on the device (Flutter `flutter_secure_storage`,
iOS Keychain / Android Keystore backing). The backend stores it in
`devices.secret_key` for HMAC verification — protect the DB file.

### 3. Signed requests

Every authenticated request carries three headers and an HMAC signature.

```
X-Device-Id: <device_id>
X-Timestamp: <unix seconds>
Authorization: Bearer <hex hmac>
```

Signature payload:

```
timestamp + "." + METHOD + "." + PATH + "." + sha256_hex(body_utf8)
```

- `timestamp` — current unix seconds. 5-minute skew tolerance.
- `METHOD` — uppercase HTTP verb (`GET`, `POST`, `DELETE`, …).
- `PATH` — URL path only, **no query string, no host, no scheme**.
- `body_utf8` — raw request body bytes. Empty body = sha256 of empty string
  (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).

HMAC key: the `secret_key` string interpreted as **UTF-8 bytes** (NOT base64
decoded). This is important — clients in other languages need to match.

Signature: `HMAC-SHA256(key, payload)` hex-encoded.

### Reference — Node

```javascript
import { createHash, createHmac } from "node:crypto";

function sign(secretKey, method, path, body = "") {
  const ts = Math.floor(Date.now() / 1000);
  const digest = createHash("sha256").update(body).digest("hex");
  const payload = `${ts}.${method.toUpperCase()}.${path}.${digest}`;
  const sig = createHmac("sha256", Buffer.from(secretKey, "utf8"))
    .update(payload).digest("hex");
  return { "X-Timestamp": String(ts), "Authorization": `Bearer ${sig}` };
}
```

### Reference — Dart

```dart
import 'dart:convert';
import 'package:crypto/crypto.dart';

Map<String, String> sign(String secretKey, String method, String path, [String body = '']) {
  final ts = (DateTime.now().millisecondsSinceEpoch ~/ 1000).toString();
  final digest = sha256.convert(utf8.encode(body)).toString();
  final payload = '$ts.${method.toUpperCase()}.$path.$digest';
  final sig = Hmac(sha256, utf8.encode(secretKey)).convert(utf8.encode(payload)).toString();
  return {
    'X-Timestamp': ts,
    'Authorization': 'Bearer $sig',
  };
}
```

### Reference — curl

```bash
TS=$(date +%s)
BODY='{"url":"https://example.com"}'
DIGEST=$(echo -n "$BODY" | shasum -a 256 | cut -d' ' -f1)
PAYLOAD="$TS.POST./capture.$DIGEST"
SIG=$(echo -n "$PAYLOAD" | openssl dgst -sha256 -hmac "$SECRET_KEY" -hex | cut -d' ' -f2)

curl -X POST http://localhost:8467/capture \
  -H "content-type: application/json" \
  -H "x-device-id: $DEVICE_ID" \
  -H "x-timestamp: $TS" \
  -H "authorization: Bearer $SIG" \
  -d "$BODY"
```

## Revocation

A device's access can be revoked via:

```bash
secondbrain-cli revoke --device-id <id>
# or
curl -X DELETE http://localhost:8467/devices/<id> <signed_headers>
```

Revoked devices get `401 {"error":"unknown_device"}` on every request. Their
row stays in the DB with `revoked_at` set so historical `device_id`
references on items remain resolvable.

## Error responses

| Response | Reason |
|---|---|
| `401 {"error":"missing_auth"}` | Missing `X-Device-Id`, `X-Timestamp`, or `Authorization: Bearer`. |
| `401 {"error":"bad_timestamp"}` | `X-Timestamp` isn't an integer. |
| `401 {"error":"timestamp_skew"}` | Timestamp more than 5 minutes out of current server time. |
| `401 {"error":"unknown_device"}` | `X-Device-Id` not in DB, or device revoked. |
| `401 {"error":"bad_signature"}` | HMAC doesn't match. |

The backend logs the failure mode but doesn't leak details to the client
(same error shape for "wrong device" vs "bad signature" to avoid oracles).

## Unauthenticated paths

- `GET /` — backend info
- `GET /health` — liveness
- `GET /pair` — issue pair request
- `POST /pair/confirm` — complete pair flow

Everything else requires HMAC.
