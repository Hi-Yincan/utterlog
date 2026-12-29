import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'support.dart';

const v1 = Content(title: '在山里', text: '春日下过的雨');
const v2 = Content(title: '在山里', text: '春日下过的雨，停在屋檐上。');
const confirmId = '12341234-1245-4800-8222-48008888ffff';
final jpg = Uint8List.fromList([255, 216, 255, 1, 2, 3]);
Json receipt(
  http.Request req,
  String id,
  int revision, {
  String action = 'save',
}) => {
  'operationKey': req.headers['Idempotency-Key'],
  'action': action,
  'documentId': id,
  'revision': revision,
  if (action == 'publish') ...{'sourceId': 18, 'url': '$site/notes/18'},
};
Json preview(Draft d) => {
  'site': site,
  'documentId': d.id,
  'kind': d.kind,
  'revision': d.revision,
  'visibility': 'public',
  'title': d.content.title,
  'effect': 'publish',
  'cover': null,
  'photos': 0,
  'priorUrl': null,
  'expiresAt': nowSeconds + 250,
  'confirmation': confirmId,
};
void main() {
  late Directory dir;
  late MemorySecrets secrets;
  late Shelf shelf;
  late Writer w;
  late Draft draft;
  late MockClientHandler handler;
  int calls = 0;
  Future<void> boot() async {
    final a = await Archive.open(dir, secrets, '$site/1');
    final session = await authenticated((req) async {
      calls++;
      return handler(req);
    });
    shelf = Shelf(a, session);
    await shelf.restore();
    if (shelf.drafts.isNotEmpty) draft = shelf.drafts.values.first;
    w = Writer(shelf, draft);
  }

  setUp(() async {
    calls = 0;
    secrets = MemorySecrets();
    dir = await Directory.systemTemp.createTemp('utterlog-writer-');
    draft = Draft.fresh('post')..content = v1;
    handler = (req) async => fail('unexpected ${req.method} ${req.url.path}');
    await boot();
  });
  tearDown(() async {
    await w.close();
    await shelf.close();
    await dir.delete(recursive: true);
  });
  Future<void> restart() async {
    await w.close();
    await shelf.close();
    await boot();
  }

  test('前台稿件覆盖过时的返回行，查找与筛选仍按当前文字和状态进行', () async {
    await w.flush();
    final oldRow = LibraryItem.fromDraft(draft);
    w.edit(const Content(title: '新的标题', text: '空山'));
    handler = (req) async => ok(receipt(req, draft.id, 1));
    await w.save();
    expect(draft.unsynced, isFalse);
    List<LibraryItem> current({String search = '', String? status}) => shelf
        .merge([oldRow], editing: draft.id, status: status, search: search);
    expect(current().single.title, '新的标题');
    expect(current().single.local, isFalse);
    expect(current(search: '春日'), isEmpty);
    expect(current(search: '空山').single.id, draft.id);
    expect(
      shelf.merge([], editing: draft.id, status: 'draft').single.title,
      '新的标题',
    );
    draft.working = false;
    draft.url = '/notes/4';
    expect(current(status: 'draft'), isEmpty);
    expect(
      shelf.merge([], editing: draft.id, status: 'published').single.url,
      '/notes/4',
    );
    draft.working = true;
    final published = LibraryItem.fromDraft(draft);
    w.edit(v1);
    final original = shelf
        .merge([published], editing: draft.id, status: 'published')
        .single;
    expect(original.title, '新的标题');
    expect(original.local, isTrue);
    expect(calls, 1);
  });

  test('在保存中修改正文，保留新的本机输入与最初提交的快照', () async {
    final sent = Completer<http.Request>();
    final late = Completer<http.Response>();
    handler = (req) async {
      sent.complete(req);
      return late.future;
    };
    final saving = w.save();
    final request = await sent.future;
    expect(request.headers['If-None-Match'], '*');
    expect(
      jsonDecode(utf8.decode(request.bodyBytes))['draft']['content'],
      v1.text,
    );
    w.edit(v2);
    w.position(6, 4, 1510);
    late.complete(ok(receipt(request, draft.id, 1)));
    await saving;
    expect(draft.revision, 1);
    expect(draft.dirty, isTrue);
    await restart();
    expect(draft.content.text, v2.text);
    expect((draft.anchor, draft.focus, draft.scroll), (6, 4, 1510.0));
    handler = (req) async {
      expect(req.headers['If-Match'], '"${draft.id}.r1"');
      return ok(receipt(req, draft.id, 2));
    };
    await w.save();
    expect(w.status, '已同步');
  });
  test('保存后断线并重启。核对旧回执后仍保留较新的草稿，不自动重发', () async {
    late Json committed;
    handler = (r) async {
      if (r.method == 'PUT') committed = receipt(r, draft.id, 1);
      throw const Problem.network();
    };
    await expectLater(w.save(), throwsA(isA<Problem>()));
    expect(calls, 2);
    w.edit(v2);
    await restart();
    expect(calls, 2);
    expect(draft.pending?.key, committed['operationKey']);
    handler = (r) async {
      expect(
        r.url.path.endsWith('/operations/${committed['operationKey']}'),
        isTrue,
      );
      return ok({'state': 'committed', 'receipt': committed});
    };
    await w.check();
    expect(calls, 3);
    expect(draft.pending, isNull);
    expect(draft.dirty, isTrue);
    expect(draft.content.text, v2.text);
    expect(draft.revision, 1);
  });
  test('只在本人再次保存时使用相同业务键和原始文稿重试', () async {
    final writes = <http.Request>[];
    handler = (r) async {
      if (r.method == 'GET') return ok({'state': 'unknown'});
      writes.add(r);
      if (writes.length == 1) throw const Problem.network();
      return ok(receipt(r, draft.id, 1));
    };
    await expectLater(w.save(), throwsA(isA<Problem>()));
    await restart();
    w.edit(v2);
    await expectLater(w.save(), throwsA(isA<Problem>()));
    expect(writes, hasLength(2));
    expect(writes.first.headers, writes.last.headers);
    expect(writes.first.bodyBytes, writes.last.bodyBytes);
    expect(draft.content.text, v2.text);
    expect(draft.dirty, isTrue);
  });
  test('预览、取消或在预览后编辑均不发布，确认只对同一稿件有效', () async {
    int publishes = 0;
    handler = (r) async {
      if (r.method == 'PUT') {
        return ok(receipt(r, draft.id, draft.revision + 1));
      }
      if (r.url.path.endsWith('/preview')) return ok(preview(draft));
      publishes++;
      return ok(receipt(r, draft.id, draft.revision + 1, action: 'publish'));
    };
    final abandoned = await w.prepare();
    expect(publishes, 0);
    w.edit(v2);
    await expectLater(w.confirm(abandoned), throwsA(isA<Problem>()));
    expect(publishes, 0);
    final real = await w.prepare();
    await w.confirm(real);
    expect(w.published, '$site/notes/18');
    expect(draft.dirty, isFalse);
    await expectLater(w.confirm(real), throwsA(isA<Problem>()));
    expect(publishes, 1);
  });
  test('确认响应丢失后锁住公开动作。只读核对并在重启后恢复实际地址', () async {
    late Json committed;
    int publishes = 0;
    bool reachable = false;
    handler = (r) async {
      if (r.method == 'PUT') return ok(receipt(r, draft.id, 1));
      if (r.url.path.endsWith('/preview')) return ok(preview(draft));
      if (r.method == 'POST') {
        publishes++;
        committed = receipt(r, draft.id, 2, action: 'publish');
        throw const Problem.network();
      }
      return ok(
        reachable
            ? {'state': 'committed', 'receipt': committed}
            : {'state': 'unknown'},
      );
    };
    final plan = await w.prepare();
    await expectLater(w.confirm(plan), throwsA(isA<Problem>()));
    expect(w.frozen, isTrue);
    await restart();
    expect(w.status, '发布待核实');
    await expectLater(w.recheckPublication(), throwsA(isA<Problem>()));
    await expectLater(w.save(), throwsA(isA<Problem>()));
    reachable = true;
    await w.check();
    expect(publishes, 1);
    expect(w.published, '$site/notes/18');
    expect(draft.pending, isNull);
  });
  test('冲突不覆盖，另存后两个版本都可找回，站外地址无法打开', () async {
    draft.revision = 4;
    handler = (req) async => req.method == 'PUT'
        ? error(412, 'VERSION_CHANGED')
        : ok({
            'documentId': draft.id,
            'kind': 'post',
            'draft': v2.toJson(),
            'revision': 5,
            'changed': true,
            'updatedAt': nowSeconds,
            'conflict': false,
            'source': null,
          });
    await expectLater(w.save(), throwsA(isA<Problem>()));
    expect(w.conflict?['revision'], 5);
    expect(draft.content, v1);
    await w.close();
    final copy = await shelf.fork(draft, w.conflict!);
    expect(copy.revision, 0);
    expect(copy.id, isNot(draft.id));
    expect(copy.content, v1);
    await shelf.close();
    await boot();
    expect(shelf.drafts, hasLength(2));
    expect(shelf.drafts[copy.id]?.content.text, v1.text);
    expect(
      shelf.drafts.values.firstWhere((v) => v.id != copy.id).content.text,
      v2.text,
    );
    expect(shelf.original('https://outside.example.test/entry'), isNull);
    expect(shelf.original('//outside.example.test/entry'), isNull);
    expect(shelf.original('/article/2').toString(), '$site/article/2');
    expect(shelf.original('javascript:alert()'), isNull);
  });
  test('图片失败只保留加密本机副本，可继续输入。重试沿用原编号，移除不删公共文件', () async {
    await w.addImage(jpg);
    final p = draft.content.photos.single;
    final id = p.pending!;
    expect(await shelf.picture(p.url), jpg);
    handler = (r) async => error(415, 'PHOTO_TYPE');
    await expectLater(w.save(), throwsA(isA<Problem>()));
    expect(calls, 1);
    w.edit(v2.copy(photos: [p.copy(alt: '一场春雨', cover: true)]));
    await restart();
    expect(await shelf.picture(p.url), jpg);
    handler = (r) async {
      expect(r.url.path.endsWith('/media/$id'), isTrue);
      expect(r.headers['content-type'], 'image/jpeg');
      expect(r.bodyBytes, jpg);
      return ok({'id': id, 'url': '/api/v1/pictures/$id'});
    };
    await w.upload(id);
    final photo = draft.content.photos.single;
    expect(photo.cover, isTrue);
    expect(photo.alt, '一场春雨');
    expect(photo.privateId, id);
    expect(await shelf.archive.names('photo_'), isEmpty);
    await w.removePhoto(0);
    expect(calls, 2);
    expect(draft.content.text, v2.text);
  });
}
