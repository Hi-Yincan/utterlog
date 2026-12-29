import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:uuid/uuid.dart';
import 'package:utterlog_author/main.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/platform.dart';
import 'package:utterlog_author/storage/keychain.dart';
import 'package:utterlog_author/storage/secrets.dart';
import 'package:utterlog_author/ui/desk.dart';

import '../test/ui_helpers.dart';

class _Sandbox implements Secrets {
  final prefix = 'qa.${const Uuid().v4()}.';
  final _store = const DeviceKeychain();
  final keys = <String>{};
  @override
  Future<String?> read(String name) => _store.read('$prefix$name');
  @override
  Future<void> write(String name, String? value) {
    keys.add(name);
    return _store.write('$prefix$name', value);
  }

  Future<void> close() async {
    for (final k in keys) {
      await _store.write('$prefix$k', null);
    }
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('系统安全存储、中文长稿、相册字节、预览取消、重建与选区', (t) async {
    final keys = _Sandbox();
    final cache = await getTemporaryDirectory();
    await cache.create(recursive: true);
    final root = await cache.createTemp('utterlog-author-qa-');
    addTearDown(() async {
      await keys.close();
      await root.delete(recursive: true);
    });
    await checkedWrite(keys, 'probe', 'fixture');
    expect(await keys.read('probe'), 'fixture');
    Future<void> launch() async {
      await t.pumpWidget(
        AuthorApp(key: UniqueKey(), secrets: keys, base: () async => root),
      );
      await t.pumpAndSettle();
    }

    await launch();
    await tap(t, find.text('先在本机写作'));
    await expectPage(t, key('nav-0'));
    await create(t, 'post');
    await t.enterText(key('title'), '窗外，一场雨');
    final text =
        '第一段的树影\n${'春雨落在石板路上。清晨，钟声很远。\n\n' * 1100}保留尾注[^n]\n\n[^n]: 树影';
    await t.enterText(key('body'), text);
    await t.pump();
    final controller = input(t, 'body');
    controller.selection = const TextSelection(baseOffset: 4, extentOffset: 6);
    await t.pumpAndSettle();
    final page = t.state<DeskState>(find.byType(Desk));
    final Writer writer = page.writer!;
    final bytes = Uint8List.fromList([255, 216, 255, 224, 0, 16]);
    // The same XFile path used after the OS chooser returns, without
    // requiring a user's photo, actual camera or album permissions.
    await attach(writer, [XFile.fromData(bytes, name: 'fixture.jpg')]);
    expect(writer.draft.content.photos, hasLength(1));
    final ref = writer.draft.content.photos.single.url;
    await writer.removePhoto(0);
    await page.persist();
    expect(await writer.shelf.archive.names('photo_'), isEmpty);
    expect(ref, startsWith('local:'));
    // AppKit may report an occluded window on a CI runner. Explicitly
    // exercise the hidden and visible transitions inside the test binding.
    final binding = t.binding;
    if (binding.lifecycleState == AppLifecycleState.resumed) {
      binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    }
    if (binding.lifecycleState == AppLifecycleState.inactive) {
      binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    }
    if (binding.lifecycleState == AppLifecycleState.hidden) {
      await t.pump();
      expect(find.byIcon(Icons.lock_outline), findsWidgets);
      binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await t.pump();
    }
    await tap(t, find.byTooltip('预览'));
    await expectPage(t, find.textContaining('本机文本校阅'));
    expect(find.text('发布'), findsNothing);
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, text);
    await tap(t, find.byTooltip('返回列表'));
    await expectPage(t, find.text('窗外，一场雨'));
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpAndSettle();
    await launch();
    await expectPage(t, find.text('窗外，一场雨'));
    await tap(t, find.text('窗外，一场雨'));
    await expectPage(t, key('body'));
    expect(input(t, 'title').text, '窗外，一场雨');
    expect(input(t, 'body').text == text, isTrue);
    expect(
      input(t, 'body').selection,
      const TextSelection(baseOffset: 4, extentOffset: 6),
    );
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpAndSettle();
  });
}
