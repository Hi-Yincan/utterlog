import 'dart:convert';
import 'dart:math';

import 'package:cryptography/cryptography.dart';

import 'transport.dart';

const clientId = 'org.utterlog.author';
const redirect = '$clientId:/complete';
String _base64(List<int> value) => base64UrlEncode(value).replaceAll('=', '');
String _random() {
  final secure = Random.secure();
  return _base64(List.generate(32, (_) => secure.nextInt(256)));
}

String _token(Object? value, String prefix) {
  if (value is! String ||
      !value.startsWith(prefix) ||
      !RegExp(r'^[A-Za-z0-9_-]{43}$')
          .hasMatch(value.substring(prefix.length))) {
    throw const Problem.invalid();
  }
  return value;
}

class Grant {
  Grant._(
    this.issuer,
    this._verifier,
    this.state,
    this.challenge,
    this.platform,
  );
  final Uri issuer;
  final String _verifier;
  final String state;
  final String challenge;
  final String platform;
  bool _redeemed = false;

  static Future<Grant> begin(Uri issuer, String platform) async {
    if (!['ios', 'android', 'macos'].contains(platform)) {
      throw const Problem('当前平台暂不支持登录。');
    }
    final verifier = _random();
    final digest = await Sha256().hash(ascii.encode(verifier));
    return Grant._(
      issuer,
      verifier,
      _random(),
      _base64(digest.bytes),
      platform,
    );
  }

  String get label => challenge.substring(0, 8);

  String get url {
    final query = Uri(
      queryParameters: {
        'client_id': clientId,
        'redirect_uri': redirect,
        'response_type': 'code',
        'state': state,
        'code_challenge': challenge,
        'code_challenge_method': 'S256',
        'platform': platform,
      },
    ).query;
    return '${issuer.origin}/connect#connect?$query';
  }

  Json redeem(String callback) {
    const bad = Problem('返回地址或登录状态不匹配，请重新登录。');
    if (_redeemed ||
        callback.length > 1400 ||
        !callback.startsWith('$redirect?')) {
      throw bad;
    }
    final uri = Uri.tryParse(callback);
    if (uri == null ||
        uri.hasAuthority ||
        uri.hasFragment ||
        uri.path != '/complete') {
      throw bad;
    }
    final params = uri.queryParametersAll;
    if (params.length != 3 ||
        params.values.any((v) => v.length != 1) ||
        params['state']?.single != state ||
        params['iss']?.single != issuer.origin) {
      throw bad;
    }
    final code = _token(params['code']?.single, 'uc_');
    _redeemed = true;
    return {
      'client_id': clientId,
      'redirect_uri': redirect,
      'grant_type': 'authorization_code',
      'code': code,
      'code_verifier': _verifier,
    };
  }
}

class Account {
  const Account({
    required this.site,
    required this.owner,
    required this.name,
    required this.device,
    required this.review,
  });
  factory Account.read(Json data, {bool allowLocalTest = false}) {
    return Account(
      site: siteOrigin(string(data['site']), allowLocalTest: allowLocalTest),
      owner: number(data['ownerId'], minimum: 1),
      name: string(data['name']),
      device: idOf(data['deviceId']),
      review: flag(data['review']),
    );
  }
  final Uri site;
  final int owner;
  final String name;
  final String device;
  final bool review;

  bool sameDevice(Account other) =>
      site == other.site && owner == other.owner && device == other.device;
  Json toJson() => {
    'site': site.origin,
    'ownerId': owner,
    'name': name,
    'deviceId': device,
    'review': review,
  };
  String get namespace => '${site.origin}/$owner';
}

class Credentials {
  const Credentials._(
    this.issuer,
    this.account,
    this._access,
    this._refresh,
    this.accessUntil,
    this.until,
  );

  factory Credentials.read(
    Uri issuer,
    Json data, {
    bool allowLocalTest = false,
  }) {
    if (data['iss'] != issuer.origin || data['token_type'] != 'Bearer') {
      throw const Problem.invalid();
    }
    final session = object(data['session']);
    final info = Account.read(session, allowLocalTest: allowLocalTest);
    final expiry = number(session['expiresAt'], minimum: 1);
    final until = number(data['refresh_expires_at'], minimum: expiry);
    if (info.site.host == issuer.host || session.containsKey('csrf')) {
      throw const Problem.invalid();
    }
    return Credentials._(
      issuer,
      info,
      _token(data['access_token'], 'ua_'),
      _token(data['refresh_token'], 'ur_'),
      expiry,
      until,
    );
  }

  final Uri issuer;
  final Account account;
  final String _access;
  final String _refresh;
  final int accessUntil;
  final int until;
  String get bearer => _access;
  Json renewal() => {
    'grant_type': 'refresh_token',
    'client_id': clientId,
    'refresh_token': _refresh,
  };
  Json toJson() => {
    'iss': issuer.origin,
    'session': {...account.toJson(), 'expiresAt': accessUntil},
    'access_token': _access,
    'refresh_token': _refresh,
    'token_type': 'Bearer',
    'refresh_expires_at': until,
  };
}
