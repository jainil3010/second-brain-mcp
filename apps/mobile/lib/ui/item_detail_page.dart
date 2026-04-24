import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/client.dart';
import '../api/models.dart';
import '../config.dart';

/// Detail view for a single captured item. Supports opening the source URL
/// and deleting. Body text renders as markdown.
class ItemDetailPage extends StatefulWidget {
  final BackendConfig config;
  final Item item;
  const ItemDetailPage({super.key, required this.config, required this.item});

  @override
  State<ItemDetailPage> createState() => _ItemDetailPageState();
}

class _ItemDetailPageState extends State<ItemDetailPage> {
  late ApiClient _client;
  late Item _item;
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    _client = ApiClient(widget.config);
    _item = widget.item;
    // Re-fetch to get full text body (GET /recent may return a summary).
    _refetch();
  }

  @override
  void dispose() {
    _client.close();
    super.dispose();
  }

  Future<void> _refetch() async {
    try {
      final full = await _client.getItem(_item.id);
      if (!mounted) return;
      setState(() => _item = full);
    } on UnauthorizedException {
      // Let the home page handle re-pair on the next poll.
    } on ApiException catch (e) {
      debugPrint('item refetch failed: ${e.message}');
    }
  }

  Future<void> _openUrl() async {
    final url = _item.url;
    if (url == null || url.isEmpty) return;
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  Future<void> _delete() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete item?'),
        content: Text(_item.displayTitle(),
            maxLines: 3, overflow: TextOverflow.ellipsis),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    setState(() => _loading = true);
    try {
      await _client.deleteItem(_item.id);
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Delete failed: ${e.message}')),
      );
    } on UnauthorizedException {
      if (!mounted) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Unauthorized — please re-pair.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final hasUrl = _item.url != null && _item.url!.isNotEmpty;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Item'),
        actions: [
          if (hasUrl)
            IconButton(
              tooltip: 'Open in browser',
              icon: const Icon(Icons.open_in_new),
              onPressed: _openUrl,
            ),
          IconButton(
            tooltip: 'Delete',
            icon: const Icon(Icons.delete_outline),
            onPressed: _loading ? null : _delete,
          ),
        ],
      ),
      body: Stack(
        children: [
          ListView(
            padding: const EdgeInsets.all(20),
            children: [
              if (_item.imageUrl != null && _item.imageUrl!.isNotEmpty) ...[
                ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Image.network(
                    _item.imageUrl!,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                  ),
                ),
                const SizedBox(height: 16),
              ],
              Text(
                _item.displayTitle(),
                style: theme.textTheme.headlineSmall,
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Icon(Icons.schedule,
                      size: 14, color: theme.colorScheme.onSurfaceVariant),
                  const SizedBox(width: 4),
                  Text(
                    _item.relativeTime(),
                    style: theme.textTheme.bodySmall,
                  ),
                  if (_item.source != null) ...[
                    const SizedBox(width: 12),
                    Icon(Icons.share_outlined,
                        size: 14, color: theme.colorScheme.onSurfaceVariant),
                    const SizedBox(width: 4),
                    Text(_item.source!, style: theme.textTheme.bodySmall),
                  ],
                ],
              ),
              if (hasUrl) ...[
                const SizedBox(height: 12),
                InkWell(
                  onTap: _openUrl,
                  child: Text(
                    _item.url!,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.primary,
                      decoration: TextDecoration.underline,
                    ),
                  ),
                ),
              ],
              if (_item.tags.isNotEmpty) ...[
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final t in _item.tags)
                      Chip(label: Text(t), visualDensity: VisualDensity.compact),
                  ],
                ),
              ],
              if (_item.text != null && _item.text!.isNotEmpty) ...[
                const SizedBox(height: 20),
                const Divider(),
                const SizedBox(height: 8),
                MarkdownBody(
                  data: _item.text!,
                  selectable: true,
                  onTapLink: (text, href, title) async {
                    if (href == null) return;
                    final uri = Uri.tryParse(href);
                    if (uri == null) return;
                    await launchUrl(uri,
                        mode: LaunchMode.externalApplication);
                  },
                ),
              ],
              const SizedBox(height: 48),
            ],
          ),
          if (_loading)
            const Positioned.fill(
              child: ColoredBox(
                color: Color(0x33000000),
                child: Center(child: CircularProgressIndicator()),
              ),
            ),
        ],
      ),
    );
  }
}
