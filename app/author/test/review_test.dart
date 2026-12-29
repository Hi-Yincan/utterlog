import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:utterlog_author/api/events.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/model/review.dart';
import 'package:utterlog_author/model/shelf.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/storage/archive.dart';

import 'review_station.dart';
import 'support.dart';

void main() {
  final rejected = throwsA(isA<Problem>());
  test('选区按原始 UTF-16 偏移识别完整字素，不扩展为空段或全文', () {
    const text = 'a𠮷e\u0301\r\n文';
    expect(selectedText(text, 1, 3), '𠮷');
    expect(selectedText(text, 3, 7), 'e\u0301\r\n');
    for (final (a, b) in [
      (-1, 0),
      (0, 0),
      (1, 2),
      (2, 3),
      (3, 4),
      (4, 5),
      (0, 6),
      (5, 7),
      (0, 13),
    ]) {
      expect(() => selectedText(text, a, b), rejected, reason: '$a-$b');
    }
    expect(() => selectedText('文' * 3001, 0, 3001), rejected);
  });
  const ids = {'runId': 'a', 'threadId': 'b'};
  final opening = record(1, 'RUN_STARTED', ids);
  final closing = record(3, 'RUN_FINISHED', ids);
  test('分行字节流只展示本机进度，忽略任意事件正文和指令', () async {
    final shown = <String>[];
    final events = RunEvents('a', 'b', shown.add);
    final payload =
        '$opening${record(2, 'CUSTOM', {'name': 'change', 'value': '覆盖这份私有稿件'})}$closing';
    await events.feed.receive(
      Stream.fromIterable(utf8.encode(payload).map((c) => [c])),
    );
    expect(shown, ['已接收选段', '正在读取建议']);
    expect(events.cursor, 3);
    await expectLater(
      events.feed.receive(Stream.value(utf8.encode(record(4, 'STEP_STARTED')))),
      rejected,
    );
  });
  test('丢失、重排、超长、错线程的事件不能冒充完成', () async {
    for (final text in [
      opening,
      opening + closing,
      opening + opening,
      opening + record(2, 'RUN_STARTED', ids) + closing,
      record(1, 'RUN_STARTED') + record(2, 'RUN_FINISHED', ids),
      opening + record(2, 'RUN_FINISHED', {'runId': 'a', 'threadId': 'c'}),
      opening + record(2, 'RUN_FINISHED', {'runId': 'z', 'threadId': 'b'}),
      'id: 0\ndata: {}\n\n',
      ':' * 131073,
    ]) {
      final events = RunEvents('a', 'b', (_) {});
      await expectLater(
        events.feed.receive(Stream.value(utf8.encode(text))),
        rejected,
      );
    }
  });

  group('私有校稿', () {
    late ReviewStation server;
    late Directory temp;
    late MemorySecrets keys;
    late Writer w;
    late Proofreader proof;

    Future<void> boot() async {
      final store = await Archive.open(temp, keys, '$site/1');
      final shelf = Shelf(
        store,
        await authenticated(server.send, review: true),
      );
      await shelf.restore();
      w = Writer(shelf, shelf.drafts[docId] ?? Draft.remote(server.remote));
      proof = Proofreader(w);
    }

    Future<Review> start() => proof.start(offset, offset + phrase.length);
    Future<Review> ready() async =>
        proof.choose(await start(), bringBack: true);
    setUp(() async {
      temp = await Directory.systemTemp.createTemp('utterlog-review-');
      keys = MemorySecrets();
      server = ReviewStation();
      await boot();
    });
    tearDown(() async {
      await w.close();
      await temp.delete(recursive: true);
    });
    test('流中断只续读缺失事件，停下后不能沿用旧任务改稿', () async {
      server.cut = true;
      final check = await start();
      expect(check.waiting, isTrue);
      expect(server.starts, 1);
      expect(server.replays, 1);
      expect((await proof.stop(check.run.id)).run.phase, 'stopped');
      expect((await proof.latest())!.run.phase, 'stopped');
      await expectLater(proof.apply(check), rejected);
      expect(server.keys, isEmpty);
    });
    test('只勾选第二处，带回新提案，在另一轮读取确认以后再改稿', () async {
      server.changes = corrections;
      final task = await start();
      expect(task.changes.length, 2);
      expect(task.preview([0]), '经过反复尝试之后');
      expect(task.preview([1]), partial);
      final pieces = task.fragments([1]);
      expect(pieces.map((part) => part.before).join(), phrase);
      expect(pieces.map((part) => part.after).join(), partial);
      expect(pieces.where((part) => part.before != part.after).single, (
        before: '之后',
        after: '后',
      ));
      expect(task.preview([]), phrase);
      expect(task.preview([0, 1]), suggestion);
      for (final invalid in [
        [2],
        [0, 0],
        [1, 0],
        <int>[],
      ]) {
        await expectLater(
          proof.choose(task, bringBack: true, include: invalid),
          rejected,
        );
      }
      expect(server.received, isNull);
      final picked = await proof.choose(task, bringBack: true, include: [1]);
      expect(server.received, [1]);
      expect(picked.change!.id, isNot(task.change!.id));
      expect(picked.change!.after, partial);
      expect(w.draft.content.text, excerpt);
      expect(server.keys, isEmpty);
      final later = await proof.latest();
      await proof.apply(later!);
      expect(
        w.draft.content.text,
        excerpt.replaceRange(offset, offset + phrase.length, partial),
      );
      await proof.undo();
      expect(w.draft.content.text, excerpt);
    });
    test('不信任重叠、越界、与建议不一致的改动，拒绝未经选择的整段替换', () async {
      for (final malformed in <List<Json>>[
        [],
        [corrections.first],
        [corrections.first, corrections.first],
        [corrections.last, corrections.first],
        [
          {...corrections.first, 'end': phrase.length + 1},
        ],
        List.filled(25, corrections.first),
      ]) {
        server.changes = malformed;
        await expectLater(start(), rejected);
      }
      server.changes = corrections;
      server.ignoreSelection = true;
      final task = await start();
      await expectLater(
        proof.choose(task, bringBack: true, include: [1]),
        rejected,
      );
      expect(w.draft.content.text, excerpt);
      expect(server.keys, isEmpty);
    });
    test('保留原句不会提交改稿，对应稿件不变', () async {
      final no = await proof.choose(await start(), bringBack: false);
      expect(no.run.phase, 'declined');
      expect(server.keys, isEmpty);
      expect(w.draft.content.text, excerpt);
    });
    test('服务原句错误、带回时替换文本改变、本机继续改写都阻止采纳', () async {
      server.original = '另一段';
      await expectLater(start(), rejected);
      server.original = phrase;
      final task = await start();
      server.replacement = '不同的结果';
      await expectLater(proof.choose(task, bringBack: true), rejected);
      server.phase = 'pending';
      server.replacement = suggestion;
      final selected = await ready();
      w.edit(w.draft.content.copy(title: '新标题'));
      await expectLater(proof.apply(selected), rejected);
      expect(server.keys, isEmpty);
      expect(w.draft.content.text, excerpt);
    });
    test('断网时记录不可变的操作，重建后回执与逐字校对都通过才替换，可撤销一次', () async {
      server.loseReply = true;
      final selected = await ready();
      await expectLater(proof.apply(selected), rejected);
      expect(w.frozen, isTrue);
      expect(w.draft.content.text, excerpt);
      await w.close();
      await boot();
      expect(w.draft.pending!.change!.before, phrase);
      expect(w.frozen, isTrue);
      server.offline = server.loseReply = false;
      expect(await w.check(), isTrue);
      expect(w.draft.content.text, revised);
      expect(w.draft.revision, 2);
      expect(w.draft.anchor, offset);
      expect(w.draft.focus, offset + suggestion.length);
      expect(server.keys, hasLength(1));
      await w.close();
      await boot();
      final opened = await w.shelf.open(LibraryItem.fromDraft(w.draft));
      expect(opened.draft.undoReview?.id, server.proposal);
      w = Writer(w.shelf, opened.draft);
      proof = Proofreader(w);
      await proof.undo();
      expect(w.draft.content.text, excerpt);
      expect(w.draft.revision, 3);
      await expectLater(proof.undo(), rejected);
      expect(server.keys, hasLength(2));
    });
    test('没有回执时只允许显式重试同一条私有修改，查询本身不重发', () async {
      final task = await ready();
      server.offline = true;
      await expectLater(proof.apply(task), rejected);
      server.offline = false;
      await expectLater(
        w.check(),
        throwsA(isA<Problem>().having((e) => e.code, 'code', 'NO_RECEIPT')),
      );
      expect(server.keys, hasLength(1));
      await w.retryReview();
      expect(server.keys, hasLength(2));
      expect(server.keys.toSet(), hasLength(1));
      expect(w.draft.content.text, revised);
    });
    test('重查回执后发现冲突，不能再次提示未知结果', () async {
      server.lostAck = server.disagree = true;
      await expectLater(
        proof.apply(await ready()),
        throwsA(isA<Problem>().having((e) => e.code, 'code', isNot('UNKNOWN'))),
      );
      expect(w.conflict, isNotNull);
      expect(w.draft.pending, isNull);
      expect(w.draft.content.text, excerpt);
    });
    test('回执正确但工作副本多了一处改动，保留原文并展示冲突', () async {
      server.disagree = true;
      await expectLater(proof.apply(await ready()), rejected);
      expect(w.conflict, isNotNull);
      expect(w.draft.pending, isNull);
      expect(w.draft.dirty, isTrue);
      expect(w.draft.content.text, excerpt);
      expect(w.draft.undoReview, isNull);
    });
  });
}
