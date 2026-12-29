import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/platform.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'support.dart';

void main() {
  final png = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  );
  late Directory base;
  late MemorySecrets store;
  late PickerRecovery picker;
  late Shelf local, remote;
  int calls = 0;
  Future<Shelf> offline() async {
    final s = Shelf(await Archive.open(base, store, 'local-only'), null);
    await s.restore();
    return s;
  }

  Future<List<XFile>> selected() async {
    calls++;
    return [XFile.fromData(png, name: 'photo.png')];
  }

  setUp(() async {
    calls = 0;
    base = await Directory.systemTemp.createTemp('utterlog-media-');
    store = MemorySecrets();
    picker = PickerRecovery(store);
    local = await offline();
    remote = Shelf(
      await Archive.open(base, store, '$site/1'),
      await authenticated((_) async => fail('禁止自动上传')),
    );
  });
  tearDown(() async {
    await local.close();
    await remote.close();
    await base.delete(recursive: true);
  });
  test('系统回收进程后恢复空白说说的首张图，重启不会重复领取', () async {
    final before = Writer(local, Draft.fresh('moment'));
    await picker.begin(before);
    await before.close();
    await local.close();
    local = await offline();
    expect(local.drafts, isEmpty);
    final result = await picker.recover(local, selected);
    expect(result?.id, before.draft.id);
    expect(result?.content.photos, hasLength(1));
    expect(result?.dirty, isTrue);
    expect(await picker.recover(local, selected), isNull);
    expect(calls, 1);
    expect(await local.picture(result!.content.photos.single.url), png);
  });
  test('相册中断后没有可取回的文件，提示重新选择并结束本次请求', () async {
    final a = Writer(local, Draft.fresh('moment'))
      ..edit(const Content(text: '保留这一行'));
    await picker.begin(a);
    await a.close();
    await expectLater(
      picker.recover(local, () async => []),
      throwsA(isA<Problem>().having((e) => e.message, '提示', contains('重新选择'))),
    );
    expect(a.draft.content.text, '保留这一行');
    expect(await picker.recover(local, selected), isNull);
    expect(calls, 0);
  });

  testWidgets('相册盖在应用上时不提前读数据，前台可接收异步返回的图片', (tester) async {
    final binding = tester.binding;
    binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    List<XFile>? result;
    readPickerResult(() async {
      if (calls == 0) {
        calls++;
        return <XFile>[];
      }
      return selected();
    }).then((files) => result = files);
    await tester.pump(const Duration(seconds: 10));
    expect(calls, 0);
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    for (var i = 0; i < 10 && result == null; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(result, hasLength(1));
    expect(await result!.single.readAsBytes(), png);
    expect(calls, 2);
  });

  test('系统选图属于最后一次请求，另一工作区不能取走或清除结果', () async {
    final a = Writer(local, Draft.fresh('post'))
      ..edit(const Content(title: '本机'));
    final b = Writer(remote, Draft.fresh('post'))
      ..edit(const Content(title: '站点'));
    await picker.begin(a);
    await picker.begin(b);
    await a.close();
    await b.close();
    expect(await picker.recover(local, selected), isNull);
    expect(calls, 0);
    final recovered = await picker.recover(remote, selected);
    expect(recovered?.id, b.draft.id);
    expect(recovered?.content.photos, hasLength(1));
    expect(a.draft.content.photos, isEmpty);
    expect(calls, 1);
  });
  test('稿件修改或领取已过期，不将相册中的结果附到另一版', () async {
    final a = Writer(local, Draft.fresh('post'))
      ..edit(const Content(title: '昨晚'));
    await picker.begin(a);
    a.draft.revision = 2;
    await a.close();
    await expectLater(picker.recover(local, selected), throwsA(isA<Problem>()));
    final b = Writer(local, Draft.fresh('moment'));
    await picker.begin(b);
    await b.close();
    final marker = object(await local.archive.load('picker'));
    await local.archive.save('picker', {
      ...marker,
      'started': nowSeconds - 90000,
    });
    expect(await picker.recover(local, selected), isNull);
    expect(calls, 0);
  });
  test('手动导入只复制指定稿件与图片，密钥和编号分开，两边均不自动同步', () async {
    final a = Writer(local, Draft.fresh('post'))
      ..edit(const Content(title: '窗台', text: '一盆金桔。'));
    await attach(a, await selected());
    await a.close();
    final b = Writer(local, Draft.fresh('post'))
      ..edit(const Content(title: '留在本机'));
    await b.close();
    final original = a.draft.content.photos.single;
    expect(remote.visible, isEmpty);
    final copy = await remote.importLocal(local, a.draft);
    expect(copy.id, isNot(a.draft.id));
    expect(copy.content.text, a.draft.content.text);
    expect(copy.dirty, isTrue);
    expect(copy.revision, 0);
    final imported = copy.content.photos.single;
    expect(imported.pending, isNot(original.pending));
    expect(await remote.picture(imported.url), png);
    await expectLater(remote.picture(original.url), throwsA(isA<Problem>()));
    final editor = Writer(remote, copy);
    await editor.removePhoto(0);
    await editor.close();
    expect(remote.visible, hasLength(1));
    expect(await local.picture(original.url), png);
    expect(local.visible, hasLength(2));
  });
}
