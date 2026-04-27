import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api/client.dart';
import '../config.dart';
import 'home_page.dart';

/// First-run pair flow. Scans a QR code produced by the backend's web pair
/// page, or accepts a pasted JSON payload. On success, stores the config and
/// routes to [HomePage].
class PairPage extends StatefulWidget {
  const PairPage({super.key});

  @override
  State<PairPage> createState() => _PairPageState();
}

class _PairPageState extends State<PairPage> {
  final MobileScannerController _scanController = MobileScannerController(
    detectionSpeed: DetectionSpeed.normal,
    facing: CameraFacing.back,
  );
  final TextEditingController _pasteController = TextEditingController();
  bool _busy = false;
  bool _handledCode = false;
  String? _error;

  @override
  void dispose() {
    _scanController.dispose();
    _pasteController.dispose();
    super.dispose();
  }

  Future<void> _onDetect(BarcodeCapture cap) async {
    if (_handledCode || _busy) return;
    for (final b in cap.barcodes) {
      final raw = b.rawValue;
      if (raw == null || raw.isEmpty) continue;
      final payload = PairPayload.tryParse(raw);
      if (payload == null) continue;
      _handledCode = true;
      await _scanController.stop();
      await _confirm(payload);
      return;
    }
  }

  Future<void> _submitPaste() async {
    final raw = _pasteController.text;
    final payload = PairPayload.tryParse(raw);
    if (payload == null) {
      setState(() => _error = 'Could not parse payload. Paste the full JSON.');
      return;
    }
    await _confirm(payload);
  }

  Future<void> _confirm(PairPayload payload) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final deviceName = _defaultDeviceName();
      final config = await ApiClient.pairConfirm(
        backendUrl: payload.backendUrl,
        pairId: payload.pairId,
        pairSecret: payload.pairSecret,
        deviceName: deviceName,
      );
      await config.save();
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => HomePage(config: config)),
        (r) => false,
      );
    } on ApiException catch (e) {
      _handledCode = false;
      setState(() {
        _busy = false;
        _error = 'Pair failed (${e.statusCode}): ${e.message}';
      });
      await _scanController.start();
    } on Object catch (e) {
      _handledCode = false;
      setState(() {
        _busy = false;
        _error = 'Pair failed: $e';
      });
      await _scanController.start();
    }
  }

  String _defaultDeviceName() {
    try {
      if (Platform.isIOS) return 'iPhone';
      if (Platform.isAndroid) return 'Android phone';
    } catch (_) {}
    return 'Mobile device';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Pair with backend')),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
              child: Text(
                'Open your Second Brain backend in a browser and point the camera at the pair QR code.',
                style: theme.textTheme.bodyMedium,
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: AspectRatio(
                  aspectRatio: 1,
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        MobileScanner(
                          controller: _scanController,
                          onDetect: _onDetect,
                          errorBuilder: (ctx, err, _) => _ScannerError(error: err),
                        ),
                        IgnorePointer(
                          child: Container(
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: theme.colorScheme.primary.withValues(alpha: 0.9),
                                width: 3,
                              ),
                              borderRadius: BorderRadius.circular(16),
                            ),
                          ),
                        ),
                        if (_busy)
                          const ColoredBox(
                            color: Color(0x66000000),
                            child: Center(child: CircularProgressIndicator()),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(
                        _error!,
                        style: TextStyle(color: theme.colorScheme.error),
                      ),
                    ),
                  ExpansionTile(
                    tilePadding: EdgeInsets.zero,
                    title: const Text('Paste payload instead'),
                    children: [
                      TextField(
                        controller: _pasteController,
                        maxLines: 4,
                        decoration: const InputDecoration(
                          border: OutlineInputBorder(),
                          hintText:
                              '{"kind":"secondbrain-pair","version":1,"backend_url":"...","pair_id":"...","pair_secret":"..."}',
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          TextButton.icon(
                            onPressed: () async {
                              final data = await Clipboard.getData('text/plain');
                              if (data?.text != null) {
                                _pasteController.text = data!.text!;
                              }
                            },
                            icon: const Icon(Icons.content_paste),
                            label: const Text('Paste'),
                          ),
                          const Spacer(),
                          FilledButton.icon(
                            onPressed: _busy ? null : _submitPaste,
                            icon: const Icon(Icons.check),
                            label: const Text('Pair'),
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ScannerError extends StatelessWidget {
  final MobileScannerException error;
  const _ScannerError({required this.error});

  @override
  Widget build(BuildContext context) {
    return Container(
      color: Colors.black,
      alignment: Alignment.center,
      padding: const EdgeInsets.all(16),
      child: Text(
        'Camera unavailable: ${error.errorCode.name}\nUse "Paste payload" below.',
        textAlign: TextAlign.center,
        style: const TextStyle(color: Colors.white),
      ),
    );
  }
}
