import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/reply.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'support.dart';

void main() {
  const post = ThreadId('post', 2);
  const moment = ThreadId('moment', 2);
  late Directory home;
  late Shelf shelf;
  late Map<String, Json> items;
  late List<String> writes;
  bool interrupted = false, wrong = false;
  Json? committed;

  setUp(() async {
    home = await Directory.systemTemp.createTemp('utterlog-discussion-');
    writes = [];
    committed = null;
    interrupted = wrong = false;
    items = {
      for (final kind in ['post', 'moment'])
        kind: {
          'kind': kind,
          'id': 2,
          'draft': '',
          'title': '文章名称',
          'content': '私人读者留言',
          'name': '虚构访客',
          'version': 'a' * 64,
          'status': 'pending',
          'deferred': false,
          'mayReply': true,
        },
    };
    final session = await authenticated((r) async {
      if (r.url.path.contains('/operations/')) {
        return ok({'state': 'committed', 'receipt': committed});
      }
      final data = items[r.url.pathSegments[4]]!;
      if (r.method == 'GET') return ok(data);
      writes.add(r.url.pathSegments.last);
      expect(r.headers['if-match'], '"comment.${data['version']}"');
      final body = object(jsonDecode(utf8.decode(r.bodyBytes)));
      switch (r.url.pathSegments.last) {
        case 'draft':
          data['draft'] = body['content'];
          data['deferred'] = body['deferred'];
          data['version'] = 'b' * 64;
          return ok({
            'action': 'draftReply',
            'operationKey': r.headers['idempotency-key'],
            'commentId': 2,
            'kind': data['kind'],
            'version': data['version'],
          });
        case 'preview':
          return ok({
            ...body,
            'target': wrong ? items['moment'] : data,
            'site': site,
            'expiresAt': nowSeconds + 240,
            'confirmation': docId,
          });
        case 'commit':
          expect(body['confirmation'], docId);
          committed = {
            'action': ['reply', 'notify'].contains(body['action'])
                ? body['action']
                : 'moderate',
            if (['reply', 'notify'].contains(body['action'])) 'replyId': 30,
            if (body['notify'] == true) 'noticeId': docId,
            'operationKey': r.headers['idempotency-key'],
            'commentId': 2,
            'kind': data['kind'],
            'state': 'approved',
          };
          if (interrupted) throw const Problem.network();
          return ok(committed);
        default:
          fail('unsupported');
      }
    });
    shelf = Shelf(
      await Archive.open(home, MemorySecrets(), 'owner/1'),
      session,
    );
  });
  tearDown(() async {
    await shelf.close();
    await home.delete(recursive: true);
  });

  test('不同来源相同编号不串稿，只保存作者输入和版本', () async {
    final a = await Reply.open(shelf, post);
    a.edit('写给文章的回复');
    await a.close();
    final b = await Reply.open(shelf, moment);
    expect(b.text, '');
    b.edit('写给说说的回复');
    await b.close();
    expect((await Reply.open(shelf, post)).text, '写给文章的回复');
    expect((await Reply.open(shelf, moment)).text, '写给说说的回复');
    final record = jsonEncode(await shelf.archive.load(post.file));
    for (final s in ['私人读者留言', '虚构访客', '文章名称', '说说的回复']) {
      expect(record, isNot(contains(s)));
    }
    expect(writes, isEmpty);
  });
  test('暂存并搁置，不发送。预览时不默认发通知，取消后原草稿仍在', () async {
    final entry = await Reply.open(shelf, post);
    entry.edit('谢谢你');
    await entry.save(deferred: true);
    expect(entry.item['deferred'], isTrue);
    final plan = await entry.preview('reply');
    expect(plan['notify'], isFalse);
    entry.cancel();
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    expect(writes, ['draft', 'preview']);
    expect(entry.text, '谢谢你');
    await entry.close();
  });
  test('确认中断保留查证编号，重启后只能读回执，不重复回复', () async {
    final a = await Reply.open(shelf, post);
    a.edit('明年见');
    final plan = await a.preview('reply');
    interrupted = true;
    await expectLater(a.confirm(plan), throwsA(isA<Problem>()));
    await a.close();
    final data = await shelf.archive.load(post.file);
    expect(jsonEncode(data), isNot(contains(docId)));
    final b = await Reply.open(shelf, post);
    expect(b.pending, isTrue);
    await expectLater(b.preview('reply'), throwsA(isA<Problem>()));
    await b.check();
    expect(b.receipt?['action'], 'reply');
    expect(await shelf.archive.load(post.file), isNull);
    expect(writes, ['draft', 'preview', 'commit']);
    await b.close();
  });
  test('一条回执应同时匹配批准结果、回复编号与通知选择，错配时只能核对', () async {
    final entry = await Reply.open(shelf, post);
    entry.edit('再会');
    final plan = await entry.preview('reply', email: true);
    interrupted = true;
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    final valid = committed!;
    await entry.close();
    final again = await Reply.open(shelf, post);
    for (final broken in [
      {...valid, 'state': 'pending'},
      {...valid, 'replyId': 0},
      {...valid}..remove('noticeId'),
      {...valid, 'noticeId': 'not-a-notice'},
    ]) {
      committed = broken;
      await expectLater(again.check(), throwsA(isA<Problem>()));
      expect(again.receipt, isNull);
      expect(again.pending, isTrue);
      expect(await shelf.archive.load(post.file), isNotNull);
    }
    committed = valid;
    await again.check();
    expect(again.receipt?['replyId'], 30);
    expect(writes, ['draft', 'preview', 'commit']);
    await again.close();
  });

  test('移入回收站不能误认仅通过的回执。确认回执后保留未发送的回复', () async {
    final entry = await Reply.open(shelf, moment);
    entry.edit('只写草稿');
    final plan = await entry.preview('trash');
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    expect(entry.receipt, isNull);
    expect(entry.pending, isTrue);
    committed!['state'] = 'trash';
    await entry.check();
    expect(entry.receipt?['state'], 'trash');
    expect(items['moment']?['draft'], '只写草稿');
    expect(writes, ['draft', 'preview', 'commit']);
    await entry.close();
  });

  test('旧版待查操作不含通知开关，仍能核对，查询进度拒绝其他邮件记录', () async {
    final entry = await Reply.open(shelf, post);
    entry.edit('暂存一行');
    final plan = await entry.preview('reply', email: true);
    interrupted = true;
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    await entry.close();
    final record = (await shelf.archive.load(post.file))!;
    object(record['pending']).remove('notify');
    await shelf.archive.save(post.file, record);
    final restored = await Reply.open(shelf, post);
    await restored.check();
    expect(restored.receipt?['noticeId'], docId);
    items['post']!['delivery'] = {
      'id': '21223344-5566-4488-abcd-ddeeff002244',
      'status': 'sent',
    };
    await expectLater(restored.refreshDelivery(), throwsA(isA<Problem>()));
    expect(restored.deliveryStatus, isNull);
    items['post']!['delivery'] = {'id': docId, 'status': 'sending'};
    await restored.refreshDelivery();
    expect(restored.deliveryStatus, 'sending');
    expect(writes, ['draft', 'preview', 'commit']);
    await restored.close();
  });

  test('删除本机待查记录时发生存储错误，已核实的回执仍会显示', () async {
    final entry = await Reply.open(shelf, post);
    final plan = await entry.preview('approve');
    interrupted = true;
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    await shelf.archive.close();
    await entry.check();
    expect(entry.localError, isTrue);
    expect(entry.receipt?['state'], 'approved');
    expect(entry.pending, isFalse);
    await expectLater(entry.confirm(plan), throwsA(isA<Problem>()));
    expect(writes, ['preview', 'commit']);
  });

  test('版本变化需要手动决定，预览来源错配不能确认', () async {
    final a = await Reply.open(shelf, post);
    a.edit('本机');
    await a.close();
    items['post']!['draft'] = '另一台设备';
    items['post']!['version'] = 'd' * 64;
    final b = await Reply.open(shelf, post);
    expect(b.changed, isTrue);
    await expectLater(b.save(), throwsA(isA<Problem>()));
    await b.choose(true);
    wrong = true;
    await expectLater(b.preview('reply'), throwsA(isA<Problem>()));
    expect(writes, ['draft', 'preview']);
    expect(b.text, '本机');
    await b.close();
  });
}
