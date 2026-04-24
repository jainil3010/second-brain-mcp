import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Persistent backend config stored in [FlutterSecureStorage].
///
/// `secretKey` is the base64url string returned by the backend. We store it as
/// a string and pass its UTF-8 bytes to HMAC (see `ApiClient._sign`). Do NOT
/// base64-decode before signing.
class BackendConfig {
  final String backendUrl;
  final String deviceId;
  final String secretKey;
  final String? name;

  const BackendConfig({
    required this.backendUrl,
    required this.deviceId,
    required this.secretKey,
    this.name,
  });

  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
  );

  static const _kBackendUrl = 'sb.backend_url';
  static const _kDeviceId = 'sb.device_id';
  static const _kSecretKey = 'sb.secret_key';
  static const _kName = 'sb.name';

  Map<String, dynamic> toJson() => {
        'backend_url': backendUrl,
        'device_id': deviceId,
        'secret_key': secretKey,
        'name': name,
      };

  static Future<BackendConfig?> load() async {
    final backendUrl = await _storage.read(key: _kBackendUrl);
    final deviceId = await _storage.read(key: _kDeviceId);
    final secretKey = await _storage.read(key: _kSecretKey);
    if (backendUrl == null || deviceId == null || secretKey == null) {
      return null;
    }
    final name = await _storage.read(key: _kName);
    return BackendConfig(
      backendUrl: backendUrl,
      deviceId: deviceId,
      secretKey: secretKey,
      name: name,
    );
  }

  Future<void> save() async {
    await _storage.write(key: _kBackendUrl, value: backendUrl);
    await _storage.write(key: _kDeviceId, value: deviceId);
    await _storage.write(key: _kSecretKey, value: secretKey);
    if (name != null) {
      await _storage.write(key: _kName, value: name);
    } else {
      await _storage.delete(key: _kName);
    }
  }

  static Future<void> clear() async {
    await _storage.delete(key: _kBackendUrl);
    await _storage.delete(key: _kDeviceId);
    await _storage.delete(key: _kSecretKey);
    await _storage.delete(key: _kName);
  }
}

/// A pair payload produced by the backend web UI, rendered as a QR code or
/// pasted as text. Shape:
/// {"kind":"secondbrain-pair","version":1,"backend_url":"...","pair_id":"...",
///  "pair_secret":"..."}
class PairPayload {
  final String backendUrl;
  final String pairId;
  final String pairSecret;

  const PairPayload({
    required this.backendUrl,
    required this.pairId,
    required this.pairSecret,
  });

  static PairPayload? tryParse(String raw) {
    try {
      final decoded = jsonDecode(raw.trim());
      if (decoded is! Map) return null;
      if (decoded['kind'] != 'secondbrain-pair') return null;
      final backendUrl = decoded['backend_url'];
      final pairId = decoded['pair_id'];
      final pairSecret = decoded['pair_secret'];
      if (backendUrl is! String || pairId is! String || pairSecret is! String) {
        return null;
      }
      return PairPayload(
        backendUrl: backendUrl.trim(),
        pairId: pairId,
        pairSecret: pairSecret,
      );
    } catch (_) {
      return null;
    }
  }
}
