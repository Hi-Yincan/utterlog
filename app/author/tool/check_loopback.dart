import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:utterlog_author/api/endpoints.dart';
import 'package:utterlog_author/api/grant.dart';
import 'package:utterlog_author/api/session.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/storage/archive.dart';
import 'package:utterlog_author/model/draft.dart';
import 'package:utterlog_author/model/writer.dart';
import 'package:utterlog_author/model/reply.dart';
import 'package:utterlog_author/model/review.dart';
import 'package:utterlog_author/model/shelf.dart';

import '../test/support.dart' show MemorySecrets;

void check(bool pass, String label) {
  if (!pass) throw StateError(label);
  stdout.writeln('ok $label');
}

late final Uri origin;
late final String blog;
late final Json fixture;
final root = Directory.systemTemp.createTempSync('author-p2-loopback-');
final shelves = <Shelf>[];
Future<Shelf> device(String os) async {
  final flow = await Grant.begin(origin, os);
  final params = Uri.splitQueryString(
    Uri.parse(flow.url).fragment.substring('connect?'.length),
  );
  final req =
      http.Request('POST', origin.resolve('/api/v1/author/native/authorize'))
        ..followRedirects = false
        ..headers.addAll({
          'Origin': origin.origin,
          'X-Utterlog-Client': 'web',
          'Content-Type': 'application/json',
        })
        ..bodyBytes = utf8.encode(
          jsonEncode({
            'request': params,
            'email': fixture['email'],
            'password': fixture['password'],
            'label': '临时验证 $os',
          }),
        );
  final response = await http.Response.fromStream(await req.send());
  final map = object(jsonDecode(utf8.decode(response.bodyBytes)));
  if (map['success'] != true) {
    throw StateError(
      'approval ${response.statusCode} ${map["error"]?["code"]}',
    );
  }
  final data = object(map['data']);
  final url =
      '$redirect?${Uri(queryParameters: {
        for (final k in ['state', 'iss', 'code']) k: string(data[k]),
      }).query}';
  final store = MemorySecrets();
  final session = Session(
    Transport(origin, http.Client()),
    store,
    allowLocalTest: true,
  );
  final account = await session.login(flow, url);
  check(
    account.site.origin == blog && account.sameDevice(await session.validate()),
    'PKCE + $os session',
  );
  final shelf = Shelf(
    await Archive.open(root, store, '$os/${account.namespace}'),
    session,
  );
  shelves.add(shelf);
  await shelf.restore();
  return shelf;
}

Future<void> run() async {
  final a = await device('ios');
  for (final point in [
    Endpoint.devices,
    Endpoint.categories,
    Endpoint.documents,
    Endpoint.media,
    Endpoint.comments,
  ]) {
    final value = await a.api.call(
      point,
      query: switch (point) {
        Endpoint.documents => {'status': 'draft'},
        Endpoint.comments => {'bucket': 'pending', 'page': '1'},
        _ => null,
      },
    );
    check(value is List || value is Json, point.name);
  }
  final report = await a.reports.refresh();
  check(
    report['days'].length == 7 &&
        report['asOf'] > 0 &&
        a.reports.cached == report,
    'seven-day overview',
  );
  final writer = Writer(a, Draft.fresh('post'));
  final full =
      '正文 **试写** [链接](https://example.test)。\n\n${'风停了，钟声很远。\n\n' * 350}末尾 [^a]\n\n[^a]: 风';
  writer.edit(Content(title: '临时作者试写', text: full, tags: const ['演练']));
  await writer.addImage(
    base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    ),
  );
  final photo = writer.draft.content.photos.single;
  writer.edit(
    writer.draft.content.copy(
      photos: [Photo(photo.url, cover: true, alt: '绿叶')],
    ),
  );
  await writer.save();
  final doc = writer.draft;
  check(
    !doc.content.needsUpload && doc.revision == 1 && !doc.dirty,
    'photo and first draft save',
  );
  final binary = await a.picture(doc.content.photos.single.url);
  check(String.fromCharCodes(binary.take(4)) == 'RIFF', 'private webp');
  final p = await writer.prepare();
  check(
    p.photos == 1 &&
        p.blocks != null &&
        p.blocks!.isNotEmpty &&
        p.effect == 'publish',
    'reader and cover',
  );
  final remote = Draft.remote(await a.document(doc.id));
  check(
    remote.sourceId == null && remote.content.text == full,
    'cancelling did not publish',
  );
  final b = await device('android');
  final stale = Writer(b, Draft.remote(await b.document(doc.id)));
  writer.edit(doc.content.copy(title: '第二版'));
  await writer.save();
  stale.edit(stale.draft.content.copy(text: '另一份本地修改'));
  bool rejected = false;
  try {
    await stale.save();
  } on Problem catch (e) {
    rejected = e.conflict;
  }
  check(
    rejected && stale.draft.content.text == '另一份本地修改' && stale.conflict != null,
    'stale save retains second device',
  );
  final after = await writer.prepare();
  await writer.confirm(after);
  check(
    writer.published != null &&
        writer.published!.startsWith('$blog/') &&
        doc.revision == 3,
    'publication with explicit confirmation',
  );
  final again = Draft.remote(await a.document(doc.id));
  check(
    again.sourceId == doc.sourceId && again.content.text == full,
    'published ID and exact content',
  );
  await stale.close();
  await writer.close();
  // Start on one device, answer on another, and verify both revisions on
  // the first device. Only one of two identical sentences may change.
  const phrase = '在经过反复尝试之后，月亮升起来了。。';
  const accepted = '在经过反复尝试之后，月亮升起来了。';
  final fullDraft = '$phrase\n\n${'风吹过山谷。\n\n' * 1270}$phrase\n\n[^note]: 尾注不变';
  final offset = fullDraft.lastIndexOf(phrase);
  final first = Writer(a, Draft.fresh('post'))
    ..edit(Content(title: '校稿', text: fullDraft));
  final labels = <String>[];
  final job = await Proofreader(first).start(
    offset,
    offset + phrase.length,
    progress: (_, msg) => labels.add(msg),
  );
  check(job.waiting && labels.contains('正在检查选段'), 'native AG-UI interrupt');
  final second = Writer(b, Draft.remote(await b.document(first.draft.id)));
  final proof = Proofreader(second);
  final shared = await proof.latest();
  check(
    shared?.run.id == job.run.id && shared?.change?.before == phrase,
    'shared review',
  );
  check(
    shared!.changes.length == 2 && shared.preview([1]) == accepted,
    'two independent corrections',
  );
  final decision = await proof.choose(shared, bringBack: true, include: [1]);
  final ready = await Proofreader(first).latest();
  check(
    ready?.ready == true &&
        ready?.change?.id == decision.change?.id &&
        ready?.change?.id != job.change?.id &&
        ready?.change?.after == accepted,
    'only selected changes across sessions',
  );
  check(
    decision.ready &&
        second.draft.revision == 1 &&
        second.draft.content.text == fullDraft,
    'resume did not write',
  );
  await proof.apply(decision);
  final edited = Draft.remote(await a.document(first.draft.id));
  check(
    edited.revision == 2 &&
        edited.content.text ==
            fullDraft.replaceRange(offset, offset + phrase.length, accepted),
    'one exact splice',
  );
  await proof.undo();
  final restored = Draft.remote(await a.document(first.draft.id));
  check(
    restored.revision == 3 &&
        restored.content.text == fullDraft &&
        restored.sourceId == null,
    'undo and preserve private draft',
  );
  final stopped = await proof.start(0, phrase.length);
  check((await proof.stop(stopped.run.id)).run.phase == 'stopped', 'stop');
  await first.close();
  await second.close();
  final id = number(fixture['commentId'], minimum: 1);
  final review = await Reply.open(a, ThreadId('post', id));
  final other = await Reply.open(b, ThreadId('moment', id));
  check(
    review.item['name'] == '甲' && other.item['name'] == '乙',
    'distinct sources',
  );
  review.edit('回复虚构的文章评论。');
  await review.save();
  await review.preview('reply');
  review.cancel();
  check(
    review.receipt == null &&
        (await Reply.open(b, review.ref)).text == review.text &&
        other.text.isEmpty,
    'cancel and reload',
  );
  final plan = await review.preview('reply');
  check(plan['notify'] == false, 'no mail');
  await review.confirm(plan);
  check(
    review.receipt?['action'] == 'reply' && other.text.isEmpty,
    'reply to a single comment',
  );
  await review.close();
  await other.close();
  final moment = Writer(b, Draft.fresh('moment'));
  moment.edit(const Content(text: '河边有风，春天快来了。'));
  final planTwo = await moment.prepare();
  check(
    planTwo.blocks != null && planTwo.title == moment.draft.content.text,
    'moment preview',
  );
  await moment.confirm(planTwo);
  check(
    moment.draft.sourceId != null && moment.published != null,
    'confirmed moment',
  );
  await moment.close();
}

Future<void> main() async {
  // Launched exclusively by app/start/test/author-flutter.integration.test.ts.
  fixture = object(jsonDecode(await stdin.transform(utf8.decoder).join()));
  origin = siteOrigin(string(fixture['origin']), allowLocalTest: true);
  blog = siteOrigin(string(fixture['site']), allowLocalTest: true).origin;
  if (origin.host != 'localhost' ||
      origin.scheme != 'http' ||
      !origin.hasPort ||
      Uri.parse(blog).host != '127.0.0.1' ||
      Uri.parse(blog).scheme != 'http' ||
      !string(fixture['email']).endsWith('@example.test')) {
    throw StateError('loopback only');
  }
  HttpOverrides.global = _LoopbackOnly();
  try {
    await run();
  } on Problem catch (e) {
    stderr.writeln('FAILED ${e.code} ${e.status}');
    rethrow;
  } finally {
    for (final s in shelves.reversed) {
      try {
        check(await s.api.signOut() && s.api.account == null, 'signout');
      } finally {
        await s.close();
      }
    }
    await root.delete(recursive: true);
  }
  stdout.writeln('ok verified');
}

class _LoopbackOnly extends HttpOverrides {
  @override
  HttpClient createHttpClient(SecurityContext? context) {
    return super.createHttpClient(context)
      ..findProxy = ((_) => 'DIRECT')
      ..connectionFactory = (uri, proxyHost, proxyPort) {
        if (uri.origin != origin.origin) throw StateError('unexpected origin');
        return Socket.startConnect(InternetAddress.loopbackIPv4, uri.port);
      };
  }
}
