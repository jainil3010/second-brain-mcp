import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:receive_sharing_intent/receive_sharing_intent.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api/client.dart';
import '../config.dart';
import '../ui/capture_toast.dart';
import '../ui/pair_page.dart';

/// Listens for incoming OS-level shares (ACTION_SEND on Android, Share
/// Extension on iOS) and POSTs them to /capture.
///
/// Handles both cold start ([getInitialMedia]) and warm delivery
/// ([getMediaStream]). On 401 it routes the user back to [PairPage]. On
/// network failure it queues the item locally in shared_preferences.
class ShareHandler {
  final GlobalKey<NavigatorState> navigatorKey;
  final BackendConfig config;

  StreamSubscription<List<SharedMediaFile>>? _sub;
  bool _started = false;

  ShareHandler({required this.navigatorKey, required this.config});

  static const _kQueueKey = 'sb.share_queue_v1';
  static final _urlRegex = RegExp(
    r'https?:\/\/[^\s<>"]+',
    caseSensitive: false,
  );

  void start() {
    if (_started) return;
    _started = true;

    // Warm stream.
    _sub = ReceiveSharingIntent.instance.getMediaStream().listen(
      _handleShared,
      onError: (Object err, StackTrace st) {
        debugPrint('share stream error: $err');
      },
    );

    // Cold start: any share that launched the app.
    ReceiveSharingIntent.instance.getInitialMedia().then((items) {
      if (items.isNotEmpty) {
        _handleShared(items);
        // Tell the package we consumed the initial intent so it isn't
        // re-delivered on subsequent cold launches.
        ReceiveSharingIntent.instance.reset();
      }
    }).catchError((Object err) {
      debugPrint('share initial error: $err');
    });

    // Try to flush any queued shares left over from a prior offline session.
    unawaited(_flushQueue());
  }

  void dispose() {
    _sub?.cancel();
    _sub = null;
  }

  // ---------- private ----------

  Future<void> _handleShared(List<SharedMediaFile> items) async {
    if (items.isEmpty) return;
    for (final item in items) {
      await _captureOne(item);
    }
  }

  Future<void> _captureOne(SharedMediaFile item) async {
    // receive_sharing_intent delivers text / URL shares with the payload in
    // `path` and a non-file type. Image/video shares set `path` to a file
    // URI — we don't upload binary blobs in v0.1, so skip non-text.
    final typeName = item.type.name.toLowerCase();
    final isTextual = typeName == 'text' || typeName == 'url';
    if (!isTextual) {
      debugPrint('ignoring non-text share: ${item.type}');
      return;
    }
    final raw = item.path.trim();
    if (raw.isEmpty) return;

    final match = _urlRegex.firstMatch(raw);
    String? url;
    String? text;
    if (match != null) {
      url = match.group(0);
      // If text is JUST a URL, leave `text` null. Otherwise preserve the
      // surrounding note.
      final without = raw.replaceFirst(_urlRegex, '').trim();
      if (without.isNotEmpty) text = raw;
    } else {
      text = raw;
    }

    final client = ApiClient(config);
    try {
      await client.capture(url: url, text: text, source: 'share');
      _showToast('Saved to Second Brain');
    } on UnauthorizedException {
      await _handleUnauthorized();
    } on Object catch (err) {
      debugPrint('capture failed, queueing: $err');
      await _enqueue({'url': url, 'text': text, 'source': 'share'});
      _showToast('Saved offline. Will retry on next launch.');
    } finally {
      client.close();
    }
  }

  void _showToast(String msg) {
    final ctx = navigatorKey.currentContext;
    if (ctx == null) return;
    showCaptureToast(ctx, msg);
  }

  Future<void> _handleUnauthorized() async {
    await BackendConfig.clear();
    final nav = navigatorKey.currentState;
    if (nav == null) return;
    _showToast('Device revoked. Please re-pair.');
    await nav.pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const PairPage()),
      (r) => false,
    );
  }

  // ---------- offline queue ----------

  Future<void> _enqueue(Map<String, dynamic> payload) async {
    final prefs = await SharedPreferences.getInstance();
    final current = prefs.getStringList(_kQueueKey) ?? <String>[];
    current.add(jsonEncode(payload));
    await prefs.setStringList(_kQueueKey, current);
  }

  Future<void> _flushQueue() async {
    final prefs = await SharedPreferences.getInstance();
    final current = prefs.getStringList(_kQueueKey) ?? <String>[];
    if (current.isEmpty) return;
    final remaining = <String>[];
    final client = ApiClient(config);
    try {
      for (final raw in current) {
        try {
          final m = jsonDecode(raw) as Map<String, dynamic>;
          await client.capture(
            url: m['url'] as String?,
            text: m['text'] as String?,
            title: m['title'] as String?,
            source: (m['source'] as String?) ?? 'share',
          );
        } on UnauthorizedException {
          // Keep the rest queued so we retry after re-pair.
          remaining.add(raw);
          await _handleUnauthorized();
          break;
        } on Object catch (err) {
          debugPrint('queue flush failed: $err');
          remaining.add(raw);
        }
      }
    } finally {
      client.close();
    }
    await prefs.setStringList(_kQueueKey, remaining);
  }
}
