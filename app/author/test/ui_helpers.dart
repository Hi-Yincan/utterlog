import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Finder key(String id) => find.byKey(ValueKey(id));

Future<void> pumpUntil(
  WidgetTester tester,
  bool Function() ready, {
  String? reason,
}) async {
  bool loaded() =>
      ready() &&
      !tester
          .widgetList<LinearProgressIndicator>(
            find.byType(LinearProgressIndicator),
          )
          .any((p) => p.value == null);
  for (int i = 0; i < 250; i++) {
    await tester.pump(const Duration(milliseconds: 30));
    if (loaded()) {
      await tester.pump(const Duration(milliseconds: 360));
      await tester.pump();
      if (loaded()) return;
    }
    // File operations and native plugins complete on the real event loop.
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 8)),
    );
  }
  final labels = tester
      .widgetList<Text>(find.byType(Text))
      .map((v) => v.data)
      .whereType<String>()
      .where((s) => s.length < 90)
      .take(25)
      .join(', ');
  expect(loaded(), isTrue, reason: '$reason ; visible $labels');
}

Future<void> expectPage(WidgetTester tester, Finder finder) => pumpUntil(
  tester,
  () => finder.evaluate().isNotEmpty,
  reason: finder.toString(),
);
Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump(const Duration(milliseconds: 320));
  await tester.tap(finder);
  await tester.pump();
}

Future<void> nav(WidgetTester t, int i) => tap(t, key('nav-$i'));
Future<void> create(WidgetTester tester, String kind) async {
  await nav(tester, 2);
  await expectPage(tester, key('new-$kind'));
  await tap(tester, key('new-$kind'));
  await expectPage(tester, key('body'));
}

TextEditingController input(WidgetTester tester, String name) =>
    tester.widget<TextField>(key(name)).controller!;
