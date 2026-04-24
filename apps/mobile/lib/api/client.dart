import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;

import '../config.dart';
import 'models.dart';

/// Thrown when the backend rejects our credentials. Callers should route back
/// to the pair flow.
class UnauthorizedException implements Exception {
  final String message;
  UnauthorizedException([this.message = 'unauthorized']);
  @override
  String toString() => 'UnauthorizedException: $message';
}

/// Generic API failure (non-2xx, non-401).
class ApiException implements Exception {
  final int statusCode;
  final String message;
  ApiException(this.statusCode, this.message);
  @override
  String toString() => 'ApiException($statusCode): $message';
}

/// HMAC-SHA256 signed HTTP client for the Second Brain backend.
///
/// Every authenticated request includes:
///   X-Device-Id: <device_id>
///   X-Timestamp: <unix_seconds>
///   Authorization: Bearer <hmac_hex>
///
/// Signing payload: `${ts}.${METHOD}.${path}.${body_digest}`, where
/// `body_digest` is `sha256_hex(utf8(body))`. `path` is the URL path only.
///
/// IMPORTANT: the secret is the base64url string as stored; its UTF-8 bytes
/// are used as the HMAC key (we do NOT base64-decode it).
class ApiClient {
  final BackendConfig config;
  final http.Client _http;
  final Duration timeout;

  ApiClient(this.config, {http.Client? httpClient, this.timeout = const Duration(seconds: 20)})
      : _http = httpClient ?? http.Client();

  void close() => _http.close();

  // ---------- endpoints ----------

  Future<Item> capture({
    String? url,
    String? title,
    String? text,
    List<String>? tags,
    String? source,
  }) async {
    final body = <String, dynamic>{};
    if (url != null && url.isNotEmpty) body['url'] = url;
    if (title != null && title.isNotEmpty) body['title'] = title;
    if (text != null && text.isNotEmpty) body['text'] = text;
    if (tags != null && tags.isNotEmpty) body['tags'] = tags;
    if (source != null && source.isNotEmpty) body['source'] = source;
    final json = await _request('POST', '/capture', body: body);
    return Item.fromJson(_asMap(json));
  }

  Future<List<Item>> recent({int limit = 20}) async {
    final json = await _request('GET', '/recent', query: {'limit': '$limit'});
    final list = _extractList(json);
    return list.whereType<Map>().map((m) => Item.fromJson(m.cast<String, dynamic>())).toList();
  }

  Future<Item> getItem(String id) async {
    final json = await _request('GET', '/items/${Uri.encodeComponent(id)}');
    return Item.fromJson(_asMap(json));
  }

  Future<void> deleteItem(String id) async {
    await _request('DELETE', '/items/${Uri.encodeComponent(id)}');
  }

  // ---------- pairing (unauthenticated) ----------

  /// Calls `POST <backend>/pair/confirm` with the QR-derived pair credentials.
  /// This is NOT signed — it bootstraps the device.
  static Future<BackendConfig> pairConfirm({
    required String backendUrl,
    required String pairId,
    required String pairSecret,
    required String deviceName,
    http.Client? httpClient,
    Duration timeout = const Duration(seconds: 20),
  }) async {
    final client = httpClient ?? http.Client();
    try {
      final uri = Uri.parse(_joinUrl(backendUrl, '/pair/confirm'));
      final resp = await client
          .post(
            uri,
            headers: {'content-type': 'application/json'},
            body: jsonEncode({
              'pair_id': pairId,
              'pair_secret': pairSecret,
              'device_name': deviceName,
            }),
          )
          .timeout(timeout);
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        throw ApiException(resp.statusCode, _errorMessage(resp.body));
      }
      final decoded = _decode(resp.body);
      final m = _asMap(decoded);
      final deviceId = m['device_id'];
      final secretKey = m['secret_key'];
      if (deviceId is! String || secretKey is! String) {
        throw ApiException(resp.statusCode, 'pair_confirm missing device_id or secret_key');
      }
      return BackendConfig(
        backendUrl: (m['backend_url'] as String?)?.trim().isNotEmpty == true
            ? (m['backend_url'] as String).trim()
            : backendUrl,
        deviceId: deviceId,
        secretKey: secretKey,
        name: m['name'] as String?,
      );
    } finally {
      if (httpClient == null) client.close();
    }
  }

  // ---------- internals ----------

  Future<Object?> _request(
    String method,
    String path, {
    Map<String, String>? query,
    Object? body,
  }) async {
    final bodyString = body == null ? '' : jsonEncode(body);
    final bodyDigest = sha256.convert(utf8.encode(bodyString)).toString();
    final ts = (DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000).toString();
    final signaturePayload = '$ts.${method.toUpperCase()}.$path.$bodyDigest';
    final sig = Hmac(sha256, utf8.encode(config.secretKey))
        .convert(utf8.encode(signaturePayload))
        .toString();

    final base = Uri.parse(_joinUrl(config.backendUrl, path));
    final uri = (query == null || query.isEmpty)
        ? base
        : base.replace(queryParameters: {...base.queryParameters, ...query});

    final headers = <String, String>{
      'accept': 'application/json',
      'x-device-id': config.deviceId,
      'x-timestamp': ts,
      'authorization': 'Bearer $sig',
      if (body != null) 'content-type': 'application/json',
    };

    http.Response resp;
    try {
      switch (method.toUpperCase()) {
        case 'GET':
          resp = await _http.get(uri, headers: headers).timeout(timeout);
          break;
        case 'DELETE':
          resp = await _http.delete(uri, headers: headers).timeout(timeout);
          break;
        case 'POST':
          resp = await _http.post(uri, headers: headers, body: bodyString).timeout(timeout);
          break;
        case 'PUT':
          resp = await _http.put(uri, headers: headers, body: bodyString).timeout(timeout);
          break;
        default:
          throw ArgumentError('unsupported method $method');
      }
    } on TimeoutException {
      throw ApiException(0, 'request timed out');
    }

    if (resp.statusCode == 401 || resp.statusCode == 403) {
      throw UnauthorizedException(_errorMessage(resp.body));
    }
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw ApiException(resp.statusCode, _errorMessage(resp.body));
    }
    if (resp.body.isEmpty) return null;
    return _decode(resp.body);
  }

  static Object? _decode(String s) {
    if (s.isEmpty) return null;
    try {
      return jsonDecode(s);
    } catch (_) {
      return null;
    }
  }

  static Map<String, dynamic> _asMap(Object? v) {
    if (v is Map<String, dynamic>) return v;
    if (v is Map) return v.cast<String, dynamic>();
    throw ApiException(0, 'expected JSON object, got ${v.runtimeType}');
  }

  /// Extract a list from either a raw JSON array or `{items: [...]}`.
  static List<dynamic> _extractList(Object? v) {
    if (v is List) return v;
    if (v is Map) {
      final items = v['items'];
      if (items is List) return items;
      final data = v['data'];
      if (data is List) return data;
    }
    return const [];
  }

  static String _errorMessage(String body) {
    if (body.isEmpty) return '';
    try {
      final d = jsonDecode(body);
      if (d is Map) {
        final m = d['error'] ?? d['message'];
        if (m is String) return m;
      }
    } catch (_) {}
    return body.length > 200 ? body.substring(0, 200) : body;
  }

  static String _joinUrl(String base, String path) {
    final b = base.endsWith('/') ? base.substring(0, base.length - 1) : base;
    final p = path.startsWith('/') ? path : '/$path';
    return '$b$p';
  }
}
