import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'support.dart';

void main() {
  late Directory root;
  late MemorySecrets keys;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('utterlog-archive-');
    keys = MemorySecrets();
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });
  Future<Archive> open([String namespace = '$site/1']) =>
      Archive.open(root, keys, namespace);
  Future<List<File>> files() =>
      root.list(recursive: true).where((e) => e is File).cast<File>().toList();
  test('不同站点或账号不能看到本机稿件，重启可还原长稿、选区和图片', () async {
    final a = await open();
    final text = '雨后的石板路，${'笔记 · 你好\n' * 18000}终止标记';
    final draft = {
      'content': text,
      'cursor': text.length - 5,
      'end': text.length,
      'scroll': 1500,
    };
    final photo = Uint8List.fromList(List.generate(90000, (i) => i % 251));
    await a.save('draft_$docId', draft);
    await a.put('photo_$docId', photo);
    await a.close();
    expect((await files()).length, 2);
    for (final name in ['$site/2', 'https://other.example.test/1']) {
      final b = await open(name);
      expect(await b.names('draft_'), isEmpty);
      expect(await b.read('photo_$docId'), isNull);
      await b.close();
    }
    final again = await open();
    expect(await again.load('draft_$docId'), draft);
    expect(await again.read('photo_$docId'), photo);
    await again.close();
  });
  test('逐条写入不会因先前的保存晚到而覆盖新稿', () async {
    final a = await open();
    await Future.wait([
      a.save('d', {'v': '开头' * 60000}),
      for (int i = 1; i <= 15; i++) a.save('d', {'v': i}),
    ]);
    expect(await a.load('d'), {'v': 15});
    final encrypted = (await files()).single;
    final first = await encrypted.readAsBytes();
    await a.save('d', {'v': 15});
    expect(await encrypted.readAsBytes(), isNot(first));
    await a.close();
  });
  test('内容调换、损坏和缺失密钥均阻止误覆盖', () async {
    final a = await open();
    await a.save('first', {'s': 'secret-text-a'});
    await a.save('second', {'s': 'secret-text-b'});
    final data = await files();
    final src = data[0], dest = data[1];
    final target = dest.uri.pathSegments.last.split('.').first;
    final orig = await src.readAsBytes();
    expect(String.fromCharCodes(orig), isNot(contains('secret-text')));
    await src.copy(dest.path);
    await expectLater(a.load(target), throwsA(isA<Problem>()));
    orig.last ^= 1;
    await src.writeAsBytes(orig);
    await expectLater(
      a.load(src.uri.pathSegments.last.split('.').first),
      throwsA(isA<Problem>()),
    );
    await a.close();
    keys.values.clear();
    await expectLater(
      open(),
      throwsA(isA<Problem>().having((e) => e.code, 'code', 'NO_KEY')),
    );
    expect(keys.values, isEmpty);
    expect(await files(), hasLength(2));
  });
  test('锁定系统存储时不回退到明文，拒绝绝对或越界文件名', () async {
    keys.fail = true;
    await expectLater(open(), throwsA(isA<Problem>()));
    expect(await files(), isEmpty);
    keys.fail = false;
    final a = await open();
    await expectLater(a.save('../x', {}), throwsA(isA<Problem>()));
    expect(await files(), isEmpty);
    await a.close();
  });
}
