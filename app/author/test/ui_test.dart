import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:utterlog_author/main.dart';
import 'package:utterlog_author/ui/desk.dart';

import 'support.dart';
import 'ui_helpers.dart';

void main() {
  late Directory root;
  late MemorySecrets secrets;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('utterlog-widget-');
    secrets = MemorySecrets();
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });

  Future<void> start(
    WidgetTester tester, {
    Size size = const Size(375, 760),
    bool first = true,
  }) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = size;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    await tester.pumpWidget(
      AuthorApp(key: UniqueKey(), secrets: secrets, base: () async => root),
    );
    if (first) {
      await expectPage(tester, find.text('先在本机写作'));
      await tap(tester, find.text('先在本机写作'));
    }
    await expectPage(tester, key('nav-0'));
  }

  testWidgets('本机新建文章、中文候选词、换行、预览返回、切后台、重启恢复', (t) async {
    await start(t);
    await create(t, 'post');
    await t.enterText(key('title'), '窗前的银杏');
    await t.showKeyboard(key('body'));
    t.testTextInput.updateEditingValue(
      const TextEditingValue(
        text: '第一行\nnihao',
        composing: TextRange(start: 4, end: 9),
        selection: TextSelection.collapsed(offset: 9),
      ),
    );
    await t.pump();
    expect(input(t, 'body').value.composing.isCollapsed, isFalse);
    final editor = t.widget<Desk>(find.byType(Desk)).shelf.drafts;
    if (editor.isNotEmpty) {
      expect(editor.values.first.content.text, isNot(contains('nihao')));
    }
    t.testTextInput.updateEditingValue(
      const TextEditingValue(
        text: '第一行\n你好\n第二行',
        selection: TextSelection(baseOffset: 4, extentOffset: 6),
      ),
    );
    await t.pump();
    await tap(t, find.byTooltip('加粗'));
    await t.pumpAndSettle();
    expect(input(t, 'body').text, '第一行\n**你好**\n第二行');
    await tap(t, find.byTooltip('预览'));
    await expectPage(t, find.textContaining('本机文本校阅'));
    expect(find.text('发布'), findsNothing);
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    expect(
      input(t, 'body').selection,
      const TextSelection(baseOffset: 6, extentOffset: 8),
    );
    await t.enterText(key('body'), '回到地铁上\n正文与脚注[^2]\n\n[^2]: 山水');
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await pumpUntil(
      t,
      () => editor.values.any((d) => d.content.text.endsWith('山水')),
    );
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await t.pump();
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('窗前的银杏'));
    await t.pumpWidget(const SizedBox.shrink());
    await start(t, first: false);
    await tap(t, find.text('窗前的银杏'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, '回到地铁上\n正文与脚注[^2]\n\n[^2]: 山水');
    expect(input(t, 'title').text, '窗前的银杏');
    expect(t.takeException(), isNull);
  });

  testWidgets('桌面快捷键、切换横竖与分栏，输入内容保持一致', (t) async {
    await start(t, size: const Size(1280, 850));
    await tap(t, find.byTooltip('收起侧栏'));
    await t.pumpAndSettle();
    await t.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await t.sendKeyEvent(LogicalKeyboardKey.keyN);
    await t.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await expectPage(t, key('new-moment'));
    await tap(t, key('new-moment'));
    await expectPage(t, key('body'));
    expect(key('title'), findsNothing);
    await t.enterText(key('body'), '只是一条说说。');
    for (final size in [
      const Size(320, 568),
      const Size(740, 350),
      const Size(768, 1024),
      const Size(1280, 850),
    ]) {
      t.view.physicalSize = size;
      await t.pumpAndSettle();
      expect(input(t, 'body').text, '只是一条说说。');
      expect(t.takeException(), isNull);
    }
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('只是一条说说。'));
    await nav(t, 1);
    await expectPage(t, find.text('搜索标题和正文'));
    expect(find.text('只是一条说说。'), findsOneWidget);
  });
}
