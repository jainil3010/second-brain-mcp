import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../config.dart';
import 'pair_page.dart';

/// Shows the currently-paired backend URL + device info and offers an unpair
/// action (clears secure storage and routes back to [PairPage]).
class SettingsPage extends StatelessWidget {
  final BackendConfig config;
  const SettingsPage({super.key, required this.config});

  Future<void> _unpair(BuildContext context) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Unpair this device?'),
        content: const Text(
          'You will need to scan the pair QR code again from your backend to reconnect.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Unpair'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    await BackendConfig.clear();
    if (!context.mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const PairPage()),
      (r) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        children: [
          const SizedBox(height: 8),
          const _SectionHeader(text: 'Backend'),
          _CopyTile(
            title: 'Backend URL',
            value: config.backendUrl,
            icon: Icons.cloud_outlined,
          ),
          _CopyTile(
            title: 'Device ID',
            value: config.deviceId,
            icon: Icons.smartphone_outlined,
          ),
          if (config.name != null)
            _CopyTile(
              title: 'Device name',
              value: config.name!,
              icon: Icons.badge_outlined,
            ),
          const Divider(),
          const _SectionHeader(text: 'Danger zone'),
          ListTile(
            leading: Icon(Icons.link_off, color: theme.colorScheme.error),
            title: Text(
              'Unpair',
              style: TextStyle(color: theme.colorScheme.error),
            ),
            subtitle: const Text('Remove credentials from this device'),
            onTap: () => _unpair(context),
          ),
          const SizedBox(height: 24),
          Center(
            child: Text(
              'Second Brain v0.1.0',
              style: theme.textTheme.bodySmall,
            ),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  final String text;
  const _SectionHeader({required this.text});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
      child: Text(
        text.toUpperCase(),
        style: theme.textTheme.labelSmall?.copyWith(
          color: theme.colorScheme.primary,
          letterSpacing: 0.8,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _CopyTile extends StatelessWidget {
  final String title;
  final String value;
  final IconData icon;
  const _CopyTile({
    required this.title,
    required this.value,
    required this.icon,
  });

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: Icon(icon),
      title: Text(title),
      subtitle: Text(value, maxLines: 2, overflow: TextOverflow.ellipsis),
      trailing: const Icon(Icons.copy, size: 18),
      onTap: () async {
        await Clipboard.setData(ClipboardData(text: value));
        if (!context.mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('$title copied')),
        );
      },
    );
  }
}
