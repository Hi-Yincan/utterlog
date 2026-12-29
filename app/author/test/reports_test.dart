import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'support.dart';

Json summary() => {
  'zone': 'Asia/Shanghai',
  'asOf': nowSeconds,
  'mediaBytes': 753,
  'mediaLimit': 4096,
  'posts': 14,
  'moments': 17,
  'drafts': 7,
  'replies': 1,
  'pending': 3,
  'deferred': 1,
  'notifications': 0,
  'unexpected': 'deviceName',
  'days': [
    for (var i = 1; i <= 7; i++)
      {
        'date': '2026-12-0$i',
        'visits': i == 1
            ? null
            : i == 2
            ? 0
            : 31,
        'extra': 'private',
      },
  ],
};

void main() {
  late Directory root;
  late MemorySecrets keys;
  late Json row;
  bool unavailable = false;
  int calls = 0;
  Future<Shelf> open(String scope) async {
    final shelf = Shelf(
      await Archive.open(root, keys, scope),
      await authenticated((r) async {
        calls++;
        expect(r.url.path, '/api/v1/author/overview');
        if (unavailable) throw const Problem.network();
        return ok(row);
      }),
    );
    await shelf.restore();
    addTearDown(shelf.close);
    return shelf;
  }

  setUp(() async {
    root = await Directory.systemTemp.createTemp('utterlog-reports-');
    keys = MemorySecrets();
    row = summary();
    unavailable = false;
    calls = 0;
  });
  tearDown(() async => root.delete(recursive: true));

  test('并发读取只请求一次。换账号不复用摘要，原账号断网重开保留数据不足和真实零值', () async {
    final a = await open('owner-a');
    await Future.wait([a.reports.refresh(), a.reports.refresh()]);
    expect(calls, 1);
    final saved = await a.archive.load('summary_v1');
    expect(saved!.containsKey('unexpected'), isFalse);
    expect(saved['days'][2].containsKey('extra'), isFalse);
    expect((await open('owner-b')).reports.cached, isNull);
    unavailable = true;
    final b = await open('owner-a');
    await expectLater(b.reports.refresh(), throwsA(isA<Problem>()));
    expect(b.reports.cached!['asOf'], row['asOf']);
    expect(b.reports.cached!['days'][0]['visits'], isNull);
    expect(b.reports.cached!['days'][1]['visits'], 0);
  });

  test('缺失日期、乱序和异常计数不能覆盖已核实的结果', () async {
    final shelf = await open('test-site');
    final valid = await shelf.reports.refresh();
    for (final change in <void Function()>[
      () => row['days'].removeLast(),
      () => row['days'][2]['visits'] = -2,
      () => row['days'][2]['date'] = '2026-12-32',
      () => row['days'][3]['date'] = '2026-12-01',
      () => row['posts'] = '4',
      () => row['asOf'] = 0,
    ]) {
      row = summary();
      change();
      await expectLater(shelf.reports.refresh(), throwsA(isA<Problem>()));
      expect(shelf.reports.cached, valid);
    }
  });
  test('缓存损坏后应可继续加载，显示未知而非错误的零值', () async {
    final a = await open('cache');
    await a.archive.save('summary_v1', {'days': []});
    final b = await open('cache');
    expect(b.reports.cached, isNull);
    expect((await b.reports.refresh())['posts'], 14);
    b.reports.close();
    expect(b.reports.cached, isNull);
    await expectLater(b.reports.refresh(), throwsA(isA<Problem>()));
  });
}
