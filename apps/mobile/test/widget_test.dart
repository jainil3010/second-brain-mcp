// Smoke test: app boots without throwing and renders a MaterialApp.
// We don't try to exercise the pair / capture flow here — those need
// a running backend, which lives outside the unit test boundary.
//
// For real integration testing, run `flutter drive` against an emulator
// pointed at a local backend instance. See apps/mobile/README.md.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:secondbrain/app.dart';

void main() {
  testWidgets('SecondBrainApp boots and renders MaterialApp', (tester) async {
    await tester.pumpWidget(const SecondBrainApp());

    // Allow async config-load + initial route to settle.
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byType(MaterialApp), findsOneWidget);
  });
}
