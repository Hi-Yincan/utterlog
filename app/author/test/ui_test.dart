import 'dart:async';
import 'dart:io';
import 'dart:ui' show AppExitResponse;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:utterlog_author/main.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/ui/desk.dart';

import 'support.dart';
import 'ui_helpers.dart';

class WaitingSecrets extends MemorySecrets {
  final nextRead = Completer<String?>();
  @override
  Future<String?> read(String name) =>
      nextRead.isCompleted ? super.read(name) : nextRead.future;
}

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

  testWidgets('Mac 等待钥匙串时说明原因，拒绝后保留原稿并重新开放入口', (t) async {
    await start(t);
    await create(t, 'post');
    await t.enterText(key('title'), '留在本机的稿件');
    await t.enterText(key('body'), '再解锁就能看见这一行');
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('留在本机的稿件'));
    await t.pumpWidget(const SizedBox.shrink());

    final locked = WaitingSecrets();
    locked.values.addAll(secrets.values);
    await t.pumpWidget(AuthorApp(secrets: locked, base: () async => root));
    await t.pump(const Duration(seconds: 3));
    expect(find.textContaining('钥匙串'), findsOneWidget);
    expect(
      t.widget<TextButton>(find.widgetWithText(TextButton, '先在本机写作')).onPressed,
      isNull,
    );
    locked.nextRead.completeError(StateError('unavailable'));
    await t.pumpAndSettle();
    expect(find.textContaining('钥匙串'), findsOneWidget);
    expect(locked.values, equals(secrets.values));
    expect(
      t.widget<TextButton>(find.widgetWithText(TextButton, '先在本机写作')).onPressed,
      isNotNull,
    );
    await tap(t, find.text('先在本机写作'));
    await expectPage(t, find.text('留在本机的稿件'));
    await tap(t, find.text('留在本机的稿件'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, '再解锁就能看见这一行');
    expect(locked.values, equals(secrets.values));
    await t.pumpWidget(const SizedBox.shrink());
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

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

  testWidgets('分栏写作保存后同步更新左侧摘要，清空未同步新稿后恢复空列表', (t) async {
    await start(t, size: const Size(1280, 850));
    await nav(t, 1);
    await expectPage(t, find.text('暂无内容'));
    await create(t, 'moment');
    for (final value in ['春分初雨', '惊蛰的第一场雨', '']) {
      await t.enterText(key('body'), value);
      await t.pump(const Duration(milliseconds: 350));
      await expectPage(t, find.text('仅本机'));
      if (value.isEmpty) {
        expect(find.text('暂无内容'), findsOneWidget);
      } else {
        expect(find.text('暂无内容'), findsNothing);
        expect(find.text(value), findsNWidgets(2));
      }
      if (value != '春分初雨') expect(find.text('春分初雨'), findsNothing);
    }
    await t.enterText(key('body'), '新的说说');
    await tap(t, find.byTooltip('保存到本机'));
    await expectPage(t, find.text('已保存在本机'));
    expect(find.text('新的说说'), findsNWidgets(2));
    await t.pumpWidget(const SizedBox());
    await t.pumpAndSettle();
  });

  testWidgets('读屏能辨认操作按钮、已有文字的标题和正文，新稿可直接键入', (t) async {
    await start(t, size: const Size(1280, 850));
    await create(t, 'post');
    final title = t.widget<TextField>(key('title'));
    await t.pumpAndSettle();
    expect(title.focusNode?.hasFocus, isTrue);
    await t.enterText(key('title'), '潮声');
    await t.enterText(key('body'), '听潮');
    await t.pump(const Duration(milliseconds: 350));
    await expectPage(t, find.text('仅本机'));
    expect(find.text('潮声'), findsNWidgets(2));
    expect(find.bySemanticsLabel('文章标题'), findsOneWidget);
    expect(find.bySemanticsLabel('文章正文'), findsOneWidget);
    expect(find.bySemanticsLabel('保存到本机'), findsOneWidget);
    expect(find.bySemanticsLabel('返回列表'), findsOneWidget);
    await create(t, 'moment');
    await t.pumpAndSettle();
    expect(t.widget<TextField>(key('body')).focusNode?.hasFocus, isTrue);
    await t.enterText(key('body'), '一阵潮声');
    await t.pump(const Duration(milliseconds: 350));
    await expectPage(t, find.text('仅本机'));
    expect(find.bySemanticsLabel('说说正文'), findsOneWidget);
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('一阵潮声'));
    await t.pumpWidget(const SizedBox());
    await t.pumpAndSettle();
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets('正常退出先写入最后一次编辑。输入法未提交、磁盘不可用时取消退出', (t) async {
    Future<AppExitResponse> exit() async {
      AppExitResponse? response;
      t.binding.handleRequestAppExit().then((value) => response = value);
      await pumpUntil(t, () => response != null, reason: '收到退出决定');
      return response!;
    }

    await start(t, size: const Size(1120, 780));
    await create(t, 'post');
    await t.showKeyboard(key('body'));
    t.testTextInput.updateEditingValue(
      const TextEditingValue(
        text: '最后一hang',
        composing: TextRange(start: 3, end: 7),
        selection: TextSelection.collapsed(offset: 7),
      ),
    );
    await t.pump();
    expect(await exit(), AppExitResponse.cancel);
    expect(input(t, 'body').value.composing.isCollapsed, isFalse);
    await t.enterText(key('body'), '最后一行');
    final shelf = t.widget<Desk>(find.byType(Desk)).shelf;
    expect(await exit(), AppExitResponse.exit);
    final file = shelf.drafts.values.single.file;
    final disk = await t.runAsync(() => shelf.archive.load(file));
    expect(Draft.read(disk!).content.text, '最后一行');
    await t.runAsync(shelf.archive.close);
    await t.enterText(key('body'), '最后一行还没写完');
    expect(await exit(), AppExitResponse.cancel);
    expect(input(t, 'body').text, '最后一行还没写完');
    await t.pumpWidget(const SizedBox());
    await t.pumpAndSettle();
  });

  testWidgets('原生菜单按当前页面启用，新建时外部快捷键无法穿透弹窗', (t) async {
    const channel = MethodChannel('org.utterlog.author/commands');
    final messenger = t.binding.defaultBinaryMessenger;
    var enabled = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'enable') enabled = List<String>.from(call.arguments);
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    Future<void> invoke(String name) async {
      await messenger.handlePlatformMessage(
        channel.name,
        channel.codec.encodeMethodCall(MethodCall('run', name)),
        null,
      );
      await t.pump();
    }

    await start(t, size: const Size(1280, 850));
    expect(enabled, containsAll(['create', 'search', 'site', 'sidebar']));
    expect(enabled, isNot(contains('preview')));
    await invoke('create');
    await expectPage(t, key('new-post'));
    expect(enabled, isEmpty);
    await invoke('create');
    await invoke('search');
    expect(key('new-post'), findsOneWidget);
    await tap(t, key('new-post'));
    await expectPage(t, key('body'));
    expect(enabled, containsAll(['save', 'preview']));
    await t.enterText(key('body'), '窗前');
    await invoke('preview');
    await expectPage(t, find.textContaining('本机文本校阅'));
    expect(enabled, isEmpty);
    await invoke('site');
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    expect(enabled, contains('save'));
    await invoke('search');
    await expectPage(t, find.text('搜索标题和正文'));
    expect(enabled, isNot(contains('preview')));
    await t.pumpWidget(const SizedBox());
    await t.pumpAndSettle();
    expect(enabled, isEmpty);
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

  testWidgets('Mac 标准粘贴只替换所选，预览、返回与重开均保留中文段落和脚注', (t) async {
    const paste = '窗台上停了一只麻雀。\n\n[^1]: 尾注';
    const result = '开头\n$paste\n结尾';
    var reads = 0;
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.getData') {
        reads++;
        return {'text': paste};
      }
      if (call.method == 'Clipboard.hasStrings') return {'value': true};
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );

    await start(t, size: const Size(1120, 780));
    await create(t, 'post');
    await t.enterText(key('title'), '粘贴验证');
    await t.enterText(key('body'), '开头\n代换\n结尾');
    input(t, 'body').selection = const TextSelection(
      baseOffset: 5,
      extentOffset: 3,
    );
    await t.pump();
    await t.sendKeyDownEvent(LogicalKeyboardKey.metaLeft, platform: 'macos');
    await t.sendKeyEvent(
      LogicalKeyboardKey.keyV,
      platform: 'macos',
      character: 'v',
    );
    await t.sendKeyUpEvent(LogicalKeyboardKey.metaLeft, platform: 'macos');
    await t.pumpAndSettle();
    expect(reads, 1);
    expect(input(t, 'body').text, result);
    await tap(t, find.byTooltip('预览'));
    await expectPage(t, find.textContaining('本机文本校阅'));
    expect(find.textContaining('窗台上停了一只麻雀', findRichText: true), findsWidgets);
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, result);
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('粘贴验证'));
    await t.pumpWidget(const SizedBox.shrink());
    await start(t, first: false);
    await tap(t, find.text('粘贴验证'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, result);
    expect(t.takeException(), isNull);
  }, variant: TargetPlatformVariant.only(TargetPlatform.macOS));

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
