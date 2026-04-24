import 'package:flutter/material.dart';

import 'config.dart';
import 'services/share_handler.dart';
import 'ui/home_page.dart';
import 'ui/pair_page.dart';
import 'ui/theme.dart';

/// Root app widget. Decides between [PairPage] and [HomePage] based on whether
/// a [BackendConfig] has been persisted to secure storage.
class SecondBrainApp extends StatefulWidget {
  const SecondBrainApp({super.key});

  @override
  State<SecondBrainApp> createState() => _SecondBrainAppState();
}

class _SecondBrainAppState extends State<SecondBrainApp> {
  final GlobalKey<NavigatorState> _navKey = GlobalKey<NavigatorState>();
  ShareHandler? _shareHandler;
  Future<BackendConfig?>? _configFuture;

  @override
  void initState() {
    super.initState();
    _configFuture = BackendConfig.load();
  }

  @override
  void dispose() {
    _shareHandler?.dispose();
    super.dispose();
  }

  void _ensureShareHandler(BackendConfig config) {
    _shareHandler ??= ShareHandler(navigatorKey: _navKey, config: config)..start();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Second Brain',
      debugShowCheckedModeBanner: false,
      navigatorKey: _navKey,
      theme: buildLightTheme(),
      darkTheme: buildDarkTheme(),
      themeMode: ThemeMode.system,
      home: FutureBuilder<BackendConfig?>(
        future: _configFuture,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const _SplashScaffold();
          }
          final cfg = snap.data;
          if (cfg == null) {
            return const PairPage();
          }
          _ensureShareHandler(cfg);
          return HomePage(config: cfg);
        },
      ),
    );
  }
}

class _SplashScaffold extends StatelessWidget {
  const _SplashScaffold();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(child: CircularProgressIndicator()),
    );
  }
}
