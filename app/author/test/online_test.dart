import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:utterlog_author/api/session.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/main.dart';
import 'package:utterlog_author/ui/desk.dart';
import 'package:utterlog_author/ui/review.dart';

import 'review_station.dart';
import 'support.dart';
import 'ui_helpers.dart';

// Exercise the actual UI and the HTTP client together. The only simulated
// boundaries are the browser callback, the server and device keychain.
class _Station {
  final store = MemorySecrets();
  final writes = <String>[];
  ReviewStation? review;
  Json get access {
    final payload = credentials();
    payload['session']['review'] = review != null;
    return payload;
  }

  bool revoked = false;
  bool offline = false;
  bool reportsDown = false;
  bool devicesDown = false;
  bool invalidDeviceTime = false;
  bool missing = false;
  Json? last;
  final comment = <String, dynamic>{
    'kind': 'post',
    'id': 2,
    'createdAt': nowSeconds - 300,
    'name': '青松',
    'title': '风从何处来',
    'content': '想看看下雨时的窗台。',
    'excerpt': '想看看下雨时的窗台。',
    'status': 'pending',
    'draft': '',
    'deferred': false,
    'mayReply': true,
    'version': 'a' * 64,
  };
  Session connect(Uri origin) {
    expect(origin, issuer);
    return Session(
      Transport(origin, MockClient(send)),
      store,
      time: () => 4400,
    );
  }

  Future<http.Response> send(http.Request r) async {
    if (r.url.path.endsWith('/native/token')) return ok(access);
    expect(r.url.origin, issuer.origin);
    expect(r.headers['Authorization'], isNotNull);
    if (revoked) return error(401, 'SESSION_EXPIRED');
    if (offline) throw const Problem.network();
    final path = r.url.pathSegments.skip(3).toList();
    if (review != null &&
        ['runs', 'operations', 'documents'].contains(path.first)) {
      return review!.send(r);
    }
    final payload = r.bodyBytes.isEmpty
        ? <String, dynamic>{}
        : object(jsonDecode(utf8.decode(r.bodyBytes)));
    final op = r.headers['idempotency-key'];
    if (r.method != 'GET') writes.add('${r.method} ${path.last}');
    switch (path.first) {
      case 'session':
        return ok(r.method == 'GET' ? access['session'] : null);
      case 'overview':
        if (reportsDown) throw const Problem.network();
        return ok({
          'zone': 'Asia/Shanghai',
          'asOf': nowSeconds,
          'mediaBytes': 1888,
          'mediaLimit': 67108864,
          'posts': 4,
          'moments': 52,
          'drafts': 1,
          'pending': 1,
          'deferred': 0,
          'replies': 1,
          'notifications': 0,
          'days': [
            for (int i = 1; i <= 7; i++)
              {
                'date': '2026-11-0$i',
                'visits': missing && i == 2 ? null : i * 10,
              },
          ],
        });
      case 'devices':
        if (devicesDown) throw const Problem.network();
        return ok([
          {
            'label': '自用手机',
            'current': true,
            'platform': 'ios',
            'lastSeen': invalidDeviceTime ? 1 << 60 : nowSeconds,
            'id': device,
          },
        ]);
      case 'media':
        if (path.length == 2) {
          expect(path[1], docId);
          return http.Response.bytes(
            base64Decode(
              'UklGRi4AAABXRUJQVlA4ICIAAABQAQCdASoIAAYAAUAmJYgABDOAAP71uB//xb9o/vbYgAAA',
            ),
            200,
            headers: {'content-type': 'image/webp'},
          );
        }
        return ok({
          'more': false,
          'items': [
            {
              'id': docId,
              'url': '/api/v1/pictures/$docId',
              'origin': 'author',
              'title': '窗外的海',
              'size': 3755,
              'width': 1280,
              'height': 825,
              'createdAt': nowSeconds,
            },
          ],
        });
      case 'categories':
        return ok([
          {'id': 1, 'name': '旅行'},
        ]);
      case 'documents':
        if (path.length == 1) return ok({'more': false, 'items': []});
        final id = path[1];
        if (r.method == 'PUT') {
          last = object(payload['draft']);
          return ok({
            'action': 'save',
            'operationKey': op,
            'documentId': id,
            'revision': 1,
          });
        }
        if (path.last == 'preview') {
          return ok({
            'site': site,
            'kind': 'post',
            'documentId': id,
            'revision': 1,
            'title': last!['title'],
            'visibility': 'public',
            'effect': 'publish',
            'photos': 0,
            'confirmation': docId,
            'expiresAt': nowSeconds + 240,
            'reader': [
              {
                'kind': 'text',
                'spans': [
                  {'text': '正在读正文。', 'marks': 1},
                ],
              },
            ],
          });
        }
        if (path.last == 'publish') {
          return ok({
            'action': 'publish',
            'operationKey': op,
            'documentId': id,
            'revision': 2,
            'url': '$site/notes/7',
            'sourceId': 7,
          });
        }
      case 'comments':
        if (path.length == 1) {
          return ok({
            'more': false,
            'items': [comment],
          });
        }
        if (r.method == 'GET') return ok(comment);
        if (path.last == 'draft') {
          comment.addAll({'draft': payload['content'], 'version': 'b' * 64});
          return ok({
            'action': 'draftReply',
            'kind': 'post',
            'commentId': 2,
            'version': comment['version'],
            'operationKey': op,
          });
        }
        if (path.last == 'preview') {
          return ok({
            ...payload,
            'site': site,
            'target': comment,
            'confirmation': docId,
            'expiresAt': nowSeconds + 240,
          });
        }
        if (path.last == 'commit') {
          return ok({
            'action': payload['action'] == 'notify' ? 'notify' : 'reply',
            'replyId': 18,
            if (payload['notify'] == true) 'noticeId': docId,
            'kind': 'post',
            'commentId': 2,
            'state': 'approved',
            'operationKey': op,
          });
        }
    }
    fail('Unexpected route ${r.method} ${path.join('/')}');
  }
}

void main() {
  late _Station server;
  late Directory root;
  setUp(() async {
    server = _Station();
    root = await Directory.systemTemp.createTemp('utterlog-online-');
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });
  Future<void> open(
    WidgetTester t, {
    Size size = const Size(390, 844),
    double scale = 1,
  }) async {
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = size;
    t.platformDispatcher.textScaleFactorTestValue = scale;
    t.platformDispatcher.platformBrightnessTestValue = scale > 1
        ? Brightness.dark
        : Brightness.light;
    t.platformDispatcher.accessibilityFeaturesTestValue =
        FakeAccessibilityFeatures(disableAnimations: scale > 1);
    addTearDown(() {
      t.view.resetDevicePixelRatio();
      t.view.resetPhysicalSize();
      t.view.resetViewInsets();
      t.platformDispatcher.clearTextScaleFactorTestValue();
      t.platformDispatcher.clearPlatformBrightnessTestValue();
      t.platformDispatcher.clearAccessibilityFeaturesTestValue();
    });
    await t.pumpWidget(
      AuthorApp(
        secrets: server.store,
        base: () async => root,
        connect: server.connect,
        login: (g) async => callback(g),
      ),
    );
    await expectPage(t, find.text('继续登录'));
    await t.enterText(find.byType(TextField), issuer.host);
    await tap(t, find.text('继续登录'));
    await expectPage(t, find.text('在浏览器中登录'));
    expect(server.store.values, isEmpty);
    await tap(t, find.text('在浏览器中登录'));
    await expectPage(t, key('nav-0'));
    expect(t.takeException(), isNull);
  }

  Future<void> finish(WidgetTester t) async {
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  }

  Future<void> reviewDraft(WidgetTester t) async {
    server.review = ReviewStation();
    await open(t);
    await create(t, 'post');
    await t.enterText(key('title'), '初春');
    await t.enterText(key('body'), excerpt);
    await t.pump();
  }

  Future<void> selectPassage(WidgetTester t) async {
    input(t, 'body').selection = TextSelection(
      baseOffset: offset + phrase.length,
      extentOffset: offset,
    );
    await t.pump();
    await tap(t, find.byTooltip('选段校稿'));
    await expectPage(t, find.text('同步并检查'));
    expect(
      find.descendant(of: find.byType(ReviewPage), matching: find.text('初春')),
      findsOneWidget,
    );
    expect(find.text('选区 · ${phrase.runes.length} 字符'), findsOneWidget);
  }

  testWidgets('空选区无请求，反向选择第二处，带回建议后明确替换与撤销', (t) async {
    await reviewDraft(t);
    await tap(t, find.byTooltip('选段校稿'));
    await expectPage(t, find.textContaining('请在正文中选中'));
    expect(find.text('同步并检查'), findsNothing);
    expect(server.review!.starts, 0);
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    await selectPassage(t);
    await tap(t, find.text('同步并检查'));
    await expectPage(t, find.text('带回编辑器'));
    expect(find.text(suggestion), findsOneWidget);
    expect(server.review!.keys, isEmpty);
    await tap(t, find.text('带回编辑器'));
    await expectPage(t, find.text('只替换选段'));
    expect(server.review!.keys, isEmpty);
    await tap(t, find.text('只替换选段'));
    await expectPage(t, key('body'));
    final controller = input(t, 'body');
    expect(controller.text, revised);
    expect(controller.selection.textInside(controller.text), suggestion);
    expect(controller.selection.start, offset);
    await tap(t, find.byTooltip('选段校稿'));
    await expectPage(t, find.text('撤销上次校稿'));
    await tap(t, find.text('撤销上次校稿'));
    await expectPage(t, key('body'));
    expect(controller.text, excerpt);
    expect(controller.selection.start, offset);
    expect(controller.selection.textInside(controller.text), phrase);
    expect(server.review!.keys, hasLength(2));
    await finish(t);
  });
  for (final (size, scale, platform) in [
    (const Size(320, 568), 1.0, TargetPlatform.android),
    (const Size(375, 667), 2.0, TargetPlatform.iOS),
    (const Size(1152, 800), 1.0, TargetPlatform.macOS),
  ]) {
    testWidgets('多处校稿只带回勾选项，正文保留其他位置 · ${size.width} / $scale', (t) async {
      server.review = ReviewStation()..changes = corrections;
      await open(t, size: size, scale: scale);
      await create(t, 'post');
      await t.enterText(key('title'), '初春');
      await t.enterText(key('body'), excerpt);
      await t.pump();
      await selectPassage(t);
      await tap(t, find.text('同步并检查'));
      await expectPage(t, key('correction-0'));
      Future<void> reach(Finder target, double step) async {
        await t.scrollUntilVisible(
          target,
          step,
          scrollable: find.byType(Scrollable).first,
        );
        await t.pumpAndSettle();
      }

      await reach(find.text('带回所选'), 190);
      expect(
        t
            .widget<FilledButton>(
              find.ancestor(
                of: find.text('带回所选'),
                matching: find.byType(FilledButton),
              ),
            )
            .onPressed,
        isNull,
      );
      await reach(key('correction-0'), -160);
      for (final i in [0, 1, 0]) {
        await tap(t, key('correction-$i'));
      }
      expect(t.widget<CheckboxListTile>(key('correction-0')).value, isFalse);
      expect(t.widget<CheckboxListTile>(key('correction-1')).value, isTrue);
      await reach(find.text('带回 1 处'), 160);
      expect(find.text(partial), findsOneWidget);
      final preview = t.widget<SelectableText>(key('review-after')).textSpan!;
      expect(preview.toPlainText(), partial);
      final marked = preview.children!.where(
        (part) => part.style?.decoration == TextDecoration.underline,
      );
      expect(marked.single.toPlainText(), '后');
      await tap(t, find.text('带回 1 处'));
      await expectPage(t, find.textContaining('已带回编辑器，确认后才会修改私有草稿。'));
      await reach(find.text('只替换选段'), 160);
      expect(server.review!.received, [1]);
      expect(server.review!.keys, isEmpty);
      await tap(t, find.text('只替换选段'));
      await expectPage(t, key('body'));
      final controller = input(t, 'body');
      expect(
        controller.text,
        excerpt.replaceRange(offset, offset + phrase.length, partial),
      );
      expect(controller.selection.textInside(controller.text), partial);
      expect(server.review!.keys, hasLength(1));
      await finish(t);
    }, variant: TargetPlatformVariant.only(platform));
  }
  testWidgets('停止任务以后，迟到的校稿响应不能重新展示建议', (t) async {
    await reviewDraft(t);
    await selectPassage(t);
    final api = server.review!;
    api.waiting = Completer<void>();
    await tap(t, find.text('同步并检查'));
    for (int i = 0; i < 180 && find.text('停止检查').evaluate().isEmpty; i++) {
      await t.pump(const Duration(milliseconds: 100));
      await t.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 15)),
      );
    }
    expect(find.text('停止检查'), findsOneWidget);
    expect(api.replays, 0);
    await tap(t, find.text('停止检查'));
    await expectPage(t, find.textContaining('本次检查已停止'));
    api.phase = 'pending';
    api.waiting!.complete();
    await t.pumpAndSettle();
    expect(find.text('带回编辑器'), findsNothing);
    expect(api.keys, isEmpty);
    await finish(t);
  });

  testWidgets('建议带回后仍可终止，同一任务不写入工作副本', (t) async {
    await reviewDraft(t);
    await selectPassage(t);
    await tap(t, find.text('同步并检查'));
    await expectPage(t, find.text('带回编辑器'));
    expect(find.text('终止任务'), findsOneWidget);
    await tap(t, find.text('带回编辑器'));
    await expectPage(t, find.text('只替换选段'));
    await tap(t, find.text('终止任务'));
    await expectPage(t, find.textContaining('本次检查已停止'));
    expect(find.text('只替换选段'), findsNothing);
    expect(server.review!.keys, isEmpty);
    await tap(t, find.byTooltip('返回写作'));
    await expectPage(t, key('body'));
    expect(input(t, 'body').text, excerpt);
    await finish(t);
  });
  testWidgets('浏览器登录、预览取消和再次确认，只公开一次', (t) async {
    await open(t);
    await create(t, 'post');
    await t.enterText(key('title'), '风从何处来');
    await t.enterText(key('body'), '窗台上的花');
    expect(find.byTooltip('选段校稿'), findsNothing);
    await tap(t, find.byTooltip('预览'));
    await expectPage(t, find.text('发布'));
    expect(server.last?['content'], '窗台上的花');
    await tap(t, find.text('发布'));
    await expectPage(t, find.text('取消'));
    await tap(t, find.text('取消'));
    await expectPage(t, find.text('发布'));
    expect(server.writes.last, 'POST preview');
    expect(server.writes, hasLength(2));
    await tap(t, find.text('发布'));
    await expectPage(t, find.widgetWithText(FilledButton, '确认公开发布'));
    await tap(t, find.widgetWithText(FilledButton, '确认公开发布'));
    await expectPage(t, find.textContaining('已发布到'));
    expect(server.writes.last, 'POST publish');
    expect(server.writes, hasLength(3));
    await finish(t);
  });
  testWidgets('重试通知只查同一条记录，未重新取得进度前不沿用发件失败提示', (t) async {
    server.comment.addAll({
      'status': 'approved',
      'mayReply': false,
      'delivery': {'id': docId, 'status': 'failed', 'canRetry': true},
    });
    await open(t, size: const Size(375, 710), scale: 1.5);
    await nav(t, 3);
    await expectPage(t, find.text('青松'));
    await tap(t, find.text('青松'));
    await expectPage(t, find.text('重试通知'));
    await tap(t, find.text('重试通知'));
    await expectPage(t, find.text('确认重试通知'));
    await tap(t, find.widgetWithText(FilledButton, '重试通知').last);
    await expectPage(t, find.textContaining('原回复保持不变'));
    expect(find.textContaining('通知失败'), findsNothing);
    expect(find.text('重试通知'), findsNothing);
    await expectPage(t, find.text('刷新进度'));
    server.comment['delivery'] = {
      'id': docId,
      'status': 'sent',
      'canRetry': false,
    };
    await tap(t, find.text('刷新进度'));
    await expectPage(t, find.textContaining('已交给邮件服务'));
    expect(find.text('刷新进度'), findsNothing);
    expect(server.writes, ['POST preview', 'POST commit']);
    await finish(t);
  });

  testWidgets('选中评论、暂存、确认回复、返回列表和七天摘要', (t) async {
    await open(t);
    await nav(t, 3);
    await expectPage(t, find.text('青松'));
    await tap(t, find.text('青松'));
    await expectPage(t, key('reply-field'));
    await t.enterText(key('reply-field'), '下次带上相机。');
    await tap(t, find.text('暂存回复'));
    await expectPage(t, find.text('通过并回复'));
    expect(server.writes, ['PUT draft']);
    await tap(t, find.text('通过并回复'));
    await expectPage(t, find.text('确认通过并回复'));
    expect(server.writes, ['PUT draft', 'POST preview']);
    await tap(t, find.widgetWithText(FilledButton, '通过并回复').last);
    await expectPage(t, find.textContaining('回复已写入'));
    expect(find.text('已通过'), findsOneWidget);
    expect(find.text('待审'), findsNothing);
    expect(find.textContaining('未申请邮件通知'), findsOneWidget);
    expect(find.text('刷新进度'), findsNothing);
    expect(server.writes, ['PUT draft', 'POST preview', 'POST commit']);
    await tap(t, find.byTooltip('返回评论'));
    await expectPage(t, key('nav-4'));
    await nav(t, 4);
    await expectPage(t, find.text('浏览 280 次'));
    expect(find.textContaining('上次同步'), findsOneWidget);
    server.offline = true;
    await tap(t, find.byTooltip('刷新站点'));
    await expectPage(t, find.textContaining('以下为上次读取的结果'));
    expect(find.text('浏览 280 次'), findsOneWidget);
    expect(find.textContaining('上次同步'), findsOneWidget);
    await finish(t);
  });
  testWidgets('站点统计和登录设备独立刷新，列表不可核对时隐藏旧设备', (t) async {
    await open(t, size: const Size(1024, 2300));
    await nav(t, 4);
    await expectPage(t, find.textContaining('自用手机'));
    expect(find.text('浏览 280 次'), findsOneWidget);
    server.devicesDown = true;
    await tap(t, find.byTooltip('刷新站点'));
    await expectPage(t, find.textContaining('设备列表暂不可用'));
    expect(find.textContaining('自用手机'), findsNothing);
    expect(find.textContaining('以下为上次读取的结果'), findsNothing);
    expect(find.text('浏览 280 次'), findsOneWidget);
    server.devicesDown = false;
    server.reportsDown = true;
    await tap(t, find.byTooltip('刷新站点'));
    await expectPage(t, find.textContaining('以下为上次读取的结果'));
    expect(find.textContaining('自用手机'), findsOneWidget);
    expect(find.textContaining('设备列表暂不可用'), findsNothing);
    server.reportsDown = false;
    server.invalidDeviceTime = true;
    await tap(t, find.byTooltip('刷新站点'));
    await expectPage(t, find.textContaining('设备列表暂不可用'));
    expect(find.textContaining('自用手机'), findsNothing);
    expect(find.textContaining('以下为上次读取的结果'), findsNothing);
    await finish(t);
  });
  testWidgets('站点媒体库可以独立查看详情，不会新建稿件或附上图片', (t) async {
    await open(t);
    await nav(t, 4);
    await expectPage(t, find.text('浏览 280 次'));
    await t.scrollUntilVisible(
      find.text('媒体库'),
      270,
      scrollable: find.byType(Scrollable).first,
    );
    await tap(t, find.text('媒体库'));
    await expectPage(t, find.text('窗外的海'));
    await tap(t, find.text('窗外的海'));
    await expectPage(t, find.textContaining('1280 × 825'));
    await pumpUntil(
      t,
      () => t
          .widgetList<RawImage>(find.byType(RawImage))
          .any((item) => item.image != null),
    );
    expect(find.text('重新载入'), findsNothing);
    await tap(t, find.text('返回媒体库'));
    await expectPage(t, find.byTooltip('返回站点'));
    await tap(t, find.byTooltip('返回站点'));
    await expectPage(t, key('nav-4'));
    expect(server.writes, isEmpty);
    expect(t.widget<Desk>(find.byType(Desk)).shelf.drafts, isEmpty);
    await finish(t);
  });
  testWidgets('设备被撤销时遮挡后台，清空浮层并保留本机副本', (t) async {
    await open(t, size: const Size(1280, 850));
    await create(t, 'moment');
    await t.enterText(key('body'), '私有的窗台');
    await tap(t, find.byTooltip('稿件选项'));
    await expectPage(t, find.byTooltip('关闭'));
    final active = t.widget<Desk>(find.byType(Desk)).shelf;
    server.revoked = true;
    await t.runAsync(() async {
      await expectLater(active.api.validate(), throwsA(isA<Problem>()));
    });
    await expectPage(t, find.text('继续登录'));
    expect(find.byTooltip('关闭'), findsNothing);
    expect(find.textContaining('私有的窗台'), findsNothing);
    expect(
      server.store.values.keys.any((k) => k.startsWith('utterlog.auth.')),
      isFalse,
    );
    expect(server.writes, isEmpty);
    await finish(t);
  });

  for (final info in [
    (320, 568, 2.0, TargetPlatform.android),
    (375, 667, 1.0, TargetPlatform.iOS),
    (390, 844, 2.0, TargetPlatform.iOS),
    (430, 932, 1.0, TargetPlatform.android),
    (740, 350, 2.0, TargetPlatform.android),
    (768, 1024, 2.0, TargetPlatform.iOS),
    (1280, 850, 1.0, TargetPlatform.macOS),
    (1280, 850, 2.0, TargetPlatform.macOS),
  ]) {
    testWidgets('小屏、分栏与大号字，${info.$1} × ${info.$2}，字号 ${info.$3}', (t) async {
      server.missing = true;
      final size = Size(info.$1.toDouble(), info.$2.toDouble());
      await open(t, size: size, scale: info.$3);
      for (int i = 0; i < 5; i++) {
        final area = t.getSize(key('nav-$i'));
        expect(area.width, greaterThanOrEqualTo(44));
        expect(area.height, greaterThanOrEqualTo(44));
      }
      expect(
        t.getSize(find.byType(IndexedStack).first).height,
        greaterThan(180),
      );
      await nav(t, 1);
      await expectPage(t, find.text('搜索标题和正文'));
      await nav(t, 3);
      await expectPage(t, find.text('青松'));
      await tap(t, find.text('青松'));
      await expectPage(t, find.byTooltip('返回评论'));
      await tap(t, find.byTooltip('返回评论'));
      await expectPage(t, key('nav-4'));
      await nav(t, 4);
      await expectPage(t, find.text('数据不足'));
      expect(find.textContaining('280 次'), findsNothing);
      await create(t, 'post');
      expect(t.takeException(), isNull);
      await t.enterText(key('title'), '樱花和雨 ' * 11);
      if (info.$4 != TargetPlatform.macOS) {
        t.view.viewInsets = FakeViewPadding(
          bottom: size.height < 400 ? 216 : 260,
        );
        await t.pumpAndSettle();
        expect(t.takeException(), isNull);
      }
      await t.enterText(key('body'), '这句在键盘上方。');
      await t.pumpAndSettle();
      expect(t.getSize(key('body')).height, greaterThan(30));
      expect(input(t, 'body').text, '这句在键盘上方。');
      t.view.resetViewInsets();
      await t.pumpAndSettle();
      await tap(t, find.byTooltip('稿件选项'));
      await expectPage(t, find.text('分类与标签'));
      await tap(t, find.text('分类与标签'));
      await expectPage(t, find.text('旅行'));
      await tap(t, find.text('旅行'));
      await tap(t, find.text('完成'));
      await expectPage(t, key('body'));
      await tap(t, find.byTooltip('预览'));
      await expectPage(t, find.text('发布'));
      await tap(t, find.text('发布'));
      await expectPage(t, find.text('取消'));
      await tap(t, find.text('取消'));
      await expectPage(t, find.byTooltip('返回写作'));
      await tap(t, find.byTooltip('返回写作'));
      await expectPage(t, key('body'));
      expect(input(t, 'body').text, '这句在键盘上方。');
      expect(server.last!['categoryIds'], [1]);
      expect(server.writes.last, 'POST preview');
      await finish(t);
    }, variant: TargetPlatformVariant.only(info.$4));
  }
}
