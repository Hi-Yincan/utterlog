import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/storage/archive.dart';
import 'package:utterlog_author/storage/keychain.dart';
import 'package:utterlog_author/storage/secrets.dart';

/// Two separately built applications run this case on the same QA device.
/// The second build must not initialize an empty vault if the first vanished.
/// Uses only generated test records, in a namespace separate from all accounts.
void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  if (Platform.isMacOS) {
    setUpAll(() {
      binding.platformDispatcher.semanticsEnabledTestValue = true;
    });
    tearDownAll(binding.platformDispatcher.clearSemanticsEnabledTestValue);
  }
  const stage = String.fromEnvironment('UPDATE_STAGE');
  const sample = String.fromEnvironment('UPDATE_SAMPLE');
  testWidgets(
    '跨版本保存私有稿、图片、选区和待核实操作 ($stage)',
    (tester) async {
      expect(stage, anyOf('write', 'read'));
      expect(sample, matches(RegExp(r'^[a-z0-9]{12,40}$')));
      const keys = DeviceKeychain();
      const scope = 'update-test-$sample';
      final base = await getApplicationSupportDirectory();
      final directory = Directory('${base.path}/$scope');
      final name = 'utterlog.key.${await partition('utterlog/v1/$scope')}';
      final exists = await directory.exists();
      if (stage == 'write') {
        expect(exists, isFalse, reason: '每次演练请使用新的样本编号。');
        expect(await keys.read(name) == null, isTrue);
      } else {
        expect(exists, isTrue, reason: '更新不应移除本机稿件。');
        expect(await keys.read(name) != null, isTrue, reason: '更新后仍应能读取分区密钥。');
      }
      final shelf = Shelf(await Archive.open(directory, keys, scope), null);
      final image = base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      );
      final text =
          '山前，河边。\n\n${'纸上的树影轻轻晃了晃。\n\n' * 1100}终章[^1]\n\n[^1]: $sample';
      try {
        await shelf.restore();
        if (stage == 'write') {
          expect(shelf.drafts, isEmpty);
          final writer = Writer(shelf, Draft.fresh('post'));
          writer.edit(Content(title: '迁移样本', text: text));
          await writer.addImage(image);
          writer.position(5, 3, 61.5);
          await writer.close();
          final retry = Draft.fresh('moment');
          retry.content = const Content(text: '原操作仍待核实');
          retry.pending = Pending(retry.id, 0, retry.content);
          await shelf.persist(retry);
          expect(shelf.visible.length, 2);
        } else {
          expect(shelf.unreadable, 0);
          expect(shelf.visible.length, 2);
          final post = shelf.visible.singleWhere((d) => d.kind == 'post');
          expect(post.content.text == text, isTrue);
          expect(post.content.title, '迁移样本');
          expect((post.anchor, post.focus, post.scroll), (5, 3, 61.5));
          expect(
            await shelf.picture(post.content.photos.single.url),
            orderedEquals(image),
          );
          final retry = shelf.visible.singleWhere((d) => d.kind == 'moment');
          expect(retry.pending!.key, retry.id);
          expect(retry.pending!.snapshot.text, '原操作仍待核实');
          expect(retry.pending!.publishing, isFalse);
        }
      } finally {
        await shelf.close();
      }
      if (stage == 'read') {
        await directory.delete(recursive: true);
        await checkedWrite(keys, name, null);
        expect(await keys.read(name) == null, isTrue);
      }
    },
    skip: stage.isEmpty && sample.isEmpty,
    timeout: const Timeout(Duration(minutes: 2)),
  );
}
