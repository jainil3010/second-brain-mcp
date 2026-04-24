import 'package:flutter/material.dart';

/// Lightweight "Saved!" overlay shown when a share is captured while the app
/// is foregrounded. Uses the overlay pinned above the root navigator rather
/// than a SnackBar so it survives across route pushes.
void showCaptureToast(BuildContext context, String message) {
  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  if (overlay == null) return;

  final entry = OverlayEntry(builder: (ctx) => _CaptureToast(message: message));
  overlay.insert(entry);
  Future.delayed(const Duration(seconds: 2, milliseconds: 200), () {
    if (entry.mounted) entry.remove();
  });
}

class _CaptureToast extends StatefulWidget {
  final String message;
  const _CaptureToast({required this.message});

  @override
  State<_CaptureToast> createState() => _CaptureToastState();
}

class _CaptureToastState extends State<_CaptureToast>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  late final Animation<double> _fade;
  late final Animation<Offset> _slide;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 220),
    )..forward();
    _fade = CurvedAnimation(parent: _ctrl, curve: Curves.easeOut);
    _slide = Tween(begin: const Offset(0, 0.2), end: Offset.zero)
        .animate(CurvedAnimation(parent: _ctrl, curve: Curves.easeOutCubic));
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final mq = MediaQuery.of(context);
    return Positioned(
      left: 0,
      right: 0,
      top: mq.padding.top + 12,
      child: IgnorePointer(
        child: FadeTransition(
          opacity: _fade,
          child: SlideTransition(
            position: _slide,
            child: Center(
              child: Material(
                color: Colors.transparent,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.inverseSurface,
                    borderRadius: BorderRadius.circular(999),
                    boxShadow: const [
                      BoxShadow(
                        blurRadius: 16,
                        color: Colors.black26,
                        offset: Offset(0, 4),
                      ),
                    ],
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.check_circle,
                          size: 18,
                          color: theme.colorScheme.onInverseSurface),
                      const SizedBox(width: 8),
                      Text(
                        widget.message,
                        style: TextStyle(
                          color: theme.colorScheme.onInverseSurface,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
