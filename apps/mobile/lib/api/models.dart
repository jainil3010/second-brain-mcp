import 'package:intl/intl.dart';

/// Item returned by `GET /recent` and `GET /items/:id`.
///
/// Backends may evolve the shape; we parse defensively.
class Item {
  final String id;
  final String? url;
  final String? title;
  final String? text;
  final String? imageUrl;
  final String? source;
  final List<String> tags;
  final DateTime createdAt;

  const Item({
    required this.id,
    required this.createdAt,
    this.url,
    this.title,
    this.text,
    this.imageUrl,
    this.source,
    this.tags = const [],
  });

  factory Item.fromJson(Map<String, dynamic> json) {
    final rawTags = json['tags'];
    final tags = <String>[];
    if (rawTags is List) {
      for (final t in rawTags) {
        if (t is String) tags.add(t);
      }
    }
    return Item(
      id: (json['id'] ?? '').toString(),
      url: json['url'] as String?,
      title: json['title'] as String?,
      text: json['text'] as String?,
      imageUrl: (json['image_url'] ?? json['thumbnail_url']) as String?,
      source: json['source'] as String?,
      tags: tags,
      createdAt: _parseDate(json['created_at']) ?? DateTime.now().toUtc(),
    );
  }

  /// Display-friendly title. Falls back to url, then truncated text, then "(untitled)".
  String displayTitle() {
    if (title != null && title!.trim().isNotEmpty) return title!.trim();
    if (url != null && url!.trim().isNotEmpty) return url!.trim();
    if (text != null && text!.trim().isNotEmpty) {
      final t = text!.trim();
      return t.length > 60 ? '${t.substring(0, 60)}...' : t;
    }
    return '(untitled)';
  }

  String relativeTime() {
    final now = DateTime.now().toUtc();
    final diff = now.difference(createdAt.toUtc());
    if (diff.inSeconds < 60) return 'just now';
    if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
    if (diff.inHours < 24) return '${diff.inHours}h ago';
    if (diff.inDays < 7) return '${diff.inDays}d ago';
    return DateFormat.yMMMd().format(createdAt.toLocal());
  }

  static DateTime? _parseDate(Object? v) {
    if (v == null) return null;
    if (v is String) {
      return DateTime.tryParse(v);
    }
    if (v is int) {
      // seconds or millis?
      if (v > 1000000000000) {
        return DateTime.fromMillisecondsSinceEpoch(v, isUtc: true);
      }
      return DateTime.fromMillisecondsSinceEpoch(v * 1000, isUtc: true);
    }
    return null;
  }
}
