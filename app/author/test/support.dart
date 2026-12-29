import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:utterlog_author/api/grant.dart';
import 'package:utterlog_author/api/session.dart';
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/storage/secrets.dart';

final issuer = Uri.parse('https://write.example.test');
const site = 'https://blog.example.test';
const device = '11223344-5566-4488-bbcc-ddeeff001122';
const docId = '11223344-5566-4488-abcd-ddeeff002244';

class MemorySecrets implements Secrets {
  final Map<String, String> values = {};
  bool fail = false;
  @override
  Future<String?> read(String name) async {
    if (fail) throw StateError('locked');
    return values[name];
  }

  @override
  Future<void> write(String name, String? value) async {
    if (fail) throw StateError('locked');
    if (value == null) {
      values.remove(name);
    } else {
      values[name] = value;
    }
  }
}

Json credentials({
  String token = 'A',
  int until = 5000,
  int owner = 1,
  int family = 99000,
}) => {
  'iss': issuer.origin,
  'session': {
    'ownerId': owner,
    'name': '小楼',
    'deviceId': device,
    'review': false,
    'expiresAt': until,
    'site': site,
  },
  'refresh_expires_at': family,
  'expires_in': 900,
  'token_type': 'Bearer',
  'access_token': 'ua_${token * 43}',
  'refresh_token': 'ur_${token * 43}',
};

String callback(Grant flow, {String? state, String? origin}) =>
    '$redirect?${Uri(queryParameters: {'state': state ?? flow.state, 'iss': origin ?? flow.issuer.origin, 'code': 'uc_${'Z' * 43}'}).query}';
http.Response ok(Object? data) => http.Response.bytes(
  utf8.encode(jsonEncode({'success': true, 'data': data})),
  200,
  headers: {'content-type': 'application/json'},
);
http.Response error(int status, String code) => http.Response.bytes(
  utf8.encode(
    jsonEncode({
      'error': {'code': code, 'message': 'private values'},
    }),
  ),
  status,
  headers: {'content-type': 'application/json'},
);

Future<Session> authenticated(
  MockClientHandler user, {
  MemorySecrets? store,
  int Function()? time,
  bool review = false,
}) async {
  final client = MockClient((req) async {
    if (req.url.path.endsWith('/native/token') &&
        jsonDecode(req.body)['grant_type'] == 'authorization_code') {
      final payload = credentials();
      payload['session']['review'] = review;
      return ok(payload);
    }
    return user(req);
  });
  final session = Session(
    Transport(issuer, client),
    store ?? MemorySecrets(),
    time: time ?? () => 4400,
  );
  final grant = await Grant.begin(issuer, 'ios');
  await session.login(grant, callback(grant));
  return session;
}
