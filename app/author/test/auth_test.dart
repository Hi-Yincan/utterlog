import 'dart:async';
import 'dart:convert';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:utterlog_author/api/endpoints.dart';
import 'package:utterlog_author/api/grant.dart';
import 'package:utterlog_author/api/session.dart';
import 'package:utterlog_author/api/transport.dart';

import 'support.dart';

void main() {
  test('发行方只认干净的 HTTPS 源，参数不能穿越路径', () {
    expect(siteOrigin('https://write.example.test/'), issuer);
    for (final url in [
      'http://write.example.test',
      'https://write.example.test/elsewhere',
      'https://owner@write.example.test',
      'https://write.example.test#test',
      'https://write.example.test?',
      'https://write.example.test/../',
      'https://write.example.test%2Fbad',
      'https://write.example.test:70000',
      'https://write.example.test.',
      'https://write.example.test:0',
      'javascript:bad',
    ]) {
      expect(() => siteOrigin(url), throwsA(isA<Problem>()), reason: url);
    }
    for (final id in ['..', 'a/../b', '//other', '%2F', 'a#b', 'a?b']) {
      expect(
        () => Endpoint.document.resolve(issuer, {'documentId': id}, null),
        throwsFormatException,
      );
    }
  });
  test('每次申请使用独立 verifier、状态和 S256，参数只放在片段里', () async {
    final first = await Grant.begin(issuer, 'ios');
    final other = await Grant.begin(issuer, 'ios');
    expect(first.state, isNot(other.state));
    expect(first.challenge, isNot(other.challenge));
    final url = Uri.parse(first.url);
    expect(url.path, '/connect');
    expect(url.query, isEmpty);
    final query = Uri.splitQueryString(url.fragment.substring(8));
    final body = first.redeem(callback(first));
    final verifier = body['code_verifier'] as String;
    final digest = await Sha256().hash(ascii.encode(verifier));
    expect(first.url, isNot(contains(verifier)));
    expect(
      query['code_challenge'],
      base64Url.encode(digest.bytes).replaceAll('=', ''),
    );
    expect(query['state'], first.state);
    expect(query['redirect_uri'], redirect);
    expect(() => first.redeem(callback(first)), throwsA(isA<Problem>()));
  });
  test('拒绝错误来源、状态、重复参数、额外路径和第三方回调', () async {
    final flow = await Grant.begin(issuer, 'android');
    final url = callback(flow);
    for (final s in [
      callback(flow, state: 'z' * 43),
      callback(flow, origin: 'https://other.test'),
      url.replaceFirst(redirect, 'org.utterlog.author://complete'),
      '$url#other',
      '$url&extra=1',
      '$url&state=${flow.state}',
      url.replaceFirst('uc_', 'ur_'),
      url.replaceFirst(':/complete', ':/other/../complete'),
    ]) {
      expect(() => flow.redeem(s), throwsA(isA<Problem>()));
    }
  });
  test('并发 12 个请求只轮换一次，在发出旧凭据前已写入轮换标记', () async {
    final store = MemorySecrets();
    int clock = 4400, rotations = 0, calls = 0, probes = 0;
    final session = await authenticated(
      (req) async {
        expect(req.headers['X-Utterlog-Client'], 'native');
        expect(req.followRedirects, isFalse);
        if (req.url.path.endsWith('/native/token')) {
          rotations++;
          expect(store.values.values.single, '{"rotating":true}');
          expect(req.headers.containsKey('authorization'), isFalse);
          expect(jsonDecode(req.body)['grant_type'], 'refresh_token');
          return ok(credentials(token: 'B', until: 5800));
        }
        if (req.headers['Authorization'] == 'Bearer ua_${'A' * 43}') {
          probes++;
          expect(req.method, 'GET');
          return ok(credentials()['session']);
        }
        calls++;
        expect(req.headers['Authorization'], 'Bearer ua_${'B' * 43}');
        return ok(credentials()['session']);
      },
      store: store,
      time: () => clock,
    );
    clock = 4990;
    await Future.wait(List.generate(12, (_) => session.validate()));
    expect(probes, 1);
    expect(rotations, 1);
    expect(calls, 12);
    expect(store.values.values.single, isNot(contains('ur_${'A' * 43}')));
    expect(await session.signOut(), isTrue);
    expect(store.values, isEmpty);
  });
  test('断网覆盖刷新窗口和访问到期时间，重启后仅在网络恢复时轮换一次', () async {
    final store = MemorySecrets();
    int clock = 4400, rotations = 0, probes = 0, locks = 0;
    final session =
        await authenticated(
            (req) async {
              expect(req.method, 'GET');
              probes++;
              throw const Problem.network();
            },
            store: store,
            time: () => clock,
          )
          ..onLocked = () => locks++;
    final original = store.values.values.single;
    for (final when in [4970, 4998, 5000, 5800]) {
      clock = when;
      await expectLater(
        session.validate(),
        throwsA(isA<Problem>().having((e) => e.code, 'code', 'NETWORK')),
      );
      expect(session.account?.owner, 1);
      expect(store.values.values.single, original);
      expect(locks, 0);
    }
    session.close();
    final restart = Session(
      Transport(
        issuer,
        MockClient((req) async {
          if (req.method == 'POST') {
            rotations++;
            return ok(credentials(token: 'B', until: 6800));
          }
          if (req.headers['Authorization'] == 'Bearer ua_${'A' * 43}') {
            probes++;
            return error(401, 'SESSION_EXPIRED');
          }
          return ok(credentials(token: 'B', until: 6800)['session']);
        }),
      ),
      store,
      time: () => clock,
    );
    expect(await restart.restore(), isTrue);
    expect((await restart.validate()).owner, 1);
    expect(probes, 5);
    expect(rotations, 1);
    restart.close();
  });
  test('公开图片走匿名的同站点路径，跳转、伪装内容和越界地址均不采用', () async {
    var hits = 0;
    final session = await authenticated((req) async {
      hits++;
      expect(req.headers.containsKey('authorization'), isFalse);
      expect(req.headers.containsKey('cookie'), isFalse);
      expect(req.headers.containsKey('X-Utterlog-Client'), isFalse);
      expect(req.followRedirects, isFalse);
      expect(req.url.origin, site);
      if (req.url.path.endsWith('go')) {
        return http.Response(
          '',
          302,
          headers: {'location': 'https://elsewhere.test/'},
        );
      }
      if (req.url.path.endsWith('page')) {
        return http.Response(
          'login',
          200,
          headers: {'content-type': 'text/html'},
        );
      }
      return http.Response.bytes(
        [12, 19],
        200,
        headers: {'content-type': 'image/webp;test=true'},
      );
    });
    final public = Uri.parse(site);
    for (final path in [
      '//other.test/uploads/item',
      '/api/v1/author',
      '/uploads/../foo',
      '/uploads/%252e/x',
      '/uploads/%2Fpriv',
      '/uploads/%5cother',
      '/uploads/test?secret=1',
      '/uploads/go',
      '/uploads/page',
    ]) {
      await expectLater(
        session.transport.uploadAsset(public, path),
        throwsA(isA<Problem>()),
      );
    }
    expect(await session.transport.uploadAsset(public, '/uploads/photo.webp'), [
      12,
      19,
    ]);
    expect(hits, 3);
    session.close();
  });

  test('公开图片读取超时会终止网络流，重试可正常读取', () async {
    final aborted = Completer<void>();
    var requests = 0;
    final client = MockClient.streaming((request, body) async {
      requests++;
      if (requests > 1) {
        return http.StreamedResponse(
          Stream.value([12, 3]),
          200,
          headers: {'content-type': 'image/webp'},
        );
      }
      if (request is http.AbortableRequest) {
        request.abortTrigger!.then((_) => aborted.complete());
      }
      final stalled = StreamController<List<int>>();
      aborted.future.then((_) => stalled.close());
      return http.StreamedResponse(
        stalled.stream,
        200,
        headers: {'content-type': 'image/webp'},
      );
    });
    final transport = Transport(
      issuer,
      client,
      timeout: const Duration(milliseconds: 20),
    );
    addTearDown(transport.close);
    Future<List<int>> read() =>
        transport.uploadAsset(Uri.parse(site), '/uploads/a.webp');
    await expectLater(
      read(),
      throwsA(isA<Problem>().having((e) => e.code, 'code', 'NETWORK')),
    );
    await Future<void>.delayed(Duration.zero);
    expect(aborted.isCompleted, isTrue);
    expect(await read(), [12, 3]);
    expect(requests, 2);
  });

  test('交换中断后绝不盲目使用旧刷新令牌，重启仍需登录', () async {
    final store = MemorySecrets();
    int clock = 4400, attempts = 0;
    final session = await authenticated(
      (req) async {
        if (req.method == 'GET') return ok(credentials()['session']);
        attempts++;
        throw const Problem.network();
      },
      store: store,
      time: () => clock,
    );
    clock = 4999;
    for (int i = 0; i < 2; i++) {
      await expectLater(session.validate(), throwsA(isA<Problem>()));
    }
    expect(attempts, 1);
    expect(store.values, isEmpty);
    store.values['marker'] = '{"rotating":true}';
    final fresh = Session(
      Transport(issuer, MockClient((_) async => fail('不应发请求'))),
      store,
    );
    expect(await fresh.restore(), isFalse);
    expect(fresh.account, isNull);
  });
  test('中断时重启识别同一密钥位置的轮换标记', () async {
    int clock = 4400;
    final started = Completer<void>();
    final finish = Completer<http.Response>();
    final store = MemorySecrets();
    final session = await authenticated(
      (req) async {
        if (req.method == 'GET') return ok(credentials()['session']);
        started.complete();
        return await finish.future;
      },
      store: store,
      time: () => clock,
    );
    clock = 4995;
    final prior = session.validate();
    await started.future;
    session.close();
    final fresh = Session(
      Transport(issuer, MockClient((_) async => fail('不应发请求'))),
      store,
    );
    expect(await fresh.restore(), isFalse);
    expect(store.values, isEmpty);
    finish.complete(ok(credentials(token: 'B', until: 5800)));
    await expectLater(prior, throwsA(isA<Problem>()));
    expect(store.values, isEmpty);
  });
  test('拒绝轮换期间更换账号，撤权后清除凭据并锁定工作区', () async {
    for (final wrong in [true, false]) {
      int clock = 4400, locks = 0;
      final store = MemorySecrets();
      final session = await authenticated(
        (req) async => wrong
            ? req.method == 'GET'
                  ? ok(credentials()['session'])
                  : ok(credentials(token: 'B', until: 5800, owner: 2))
            : error(401, 'SESSION_EXPIRED'),
        store: store,
        time: () => clock,
      );
      session.onLocked = () => locks++;
      if (wrong) clock = 4990;
      await expectLater(session.validate(), throwsA(isA<Problem>()));
      expect(session.account, isNull);
      expect(locks, 1);
      expect(store.values, isEmpty);
    }
  });
  test('跳转、HTML 网关错误和未知字段绝不作为站点数据或错误文案显示', () async {
    int count = 0;
    final session = await authenticated((_) async {
      count++;
      return switch (count) {
        1 => http.Response(
          '',
          307,
          headers: {'location': 'https://other.example.test'},
        ),
        2 => http.Response(
          '<title>private values</title>',
          200,
          headers: {'content-type': 'text/html'},
        ),
        _ => error(502, 'INTERNAL'),
      };
    });
    for (int i = 0; i < 3; i++) {
      await expectLater(
        session.call(Endpoint.overview),
        throwsA(
          isA<Problem>().having(
            (p) => p.message,
            '消息',
            isNot(contains('private values')),
          ),
        ),
      );
    }
    expect(count, 3);
  });
}
