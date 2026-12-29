import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import '../storage/secrets.dart';
import 'endpoints.dart';
import 'grant.dart';
import 'transport.dart';

/// One per account window. Requests share a single refresh and cannot silently
/// cross a sign-out boundary, even if the server responds after a new sign-in.
class Session {
  Session(
    this.transport,
    this.store, {
    this.allowLocalTest = false,
    int Function()? time,
  }) : time = time ?? _now;
  static int _now() => nowSeconds;

  final Transport transport;
  final Secrets store;
  final bool allowLocalTest;
  final int Function() time;
  Credentials? _current;
  Future<Credentials>? _renewal;
  int _generation = 0;
  bool _closed = false;
  void Function()? onLocked;
  Account? _verified;
  Account? get account =>
      _current == null ? null : _verified ?? _current?.account;
  int get expiresAt => _current?.until ?? 0;
  Uri get issuer => transport.origin;
  Future<String> get _key async =>
      'utterlog.auth.${await partition(issuer.origin)}';

  /// An interrupted exchange may already have consumed the old credential.
  /// Only a fresh browser authorization may replace that marker.
  Future<bool> restore() async {
    if (_closed || _current != null) throw const Problem.expired();
    final String? saved;
    try {
      saved = await store.read(await _key);
    } catch (_) {
      throw const Problem('无法读取安全存储，请先解锁设备。', code: 'STORAGE');
    }
    if (saved == null) return false;
    try {
      final data = object(jsonDecode(saved));
      final value = Credentials.read(
        issuer,
        data,
        allowLocalTest: allowLocalTest,
      );
      if (value.until <= time()) throw const Problem.expired();
      if (_closed) return false;
      _verified = null;
      _current = value;
      return true;
    } catch (_) {
      await checkedWrite(store, await _key, null);
      return false;
    }
  }

  Future<Credentials> _exchange(Json data) async {
    final result = object(await transport.request(Endpoint.token, body: data));
    final next = Credentials.read(
      issuer,
      result,
      allowLocalTest: allowLocalTest,
    );
    if (next.until <= time() || next.accessUntil <= time()) {
      throw const Problem('设备时间与站点不一致，无法登录。');
    }
    return next;
  }

  Future<Account> login(Grant grant, String callback) async {
    if (_closed || _current != null || grant.issuer != issuer) {
      throw const Problem.expired();
    }
    final generation = ++_generation;
    final value = await _exchange(grant.redeem(callback));
    if (_closed || _generation != generation) throw const Problem.expired();
    await checkedWrite(store, await _key, jsonEncode(value.toJson()));
    if (_closed || _generation != generation) throw const Problem.expired();
    _verified = null;
    _current = value;
    return value.account;
  }

  Future<void> _lock() async {
    if (_closed || _current == null) return;
    _current = null;
    _generation++;
    try {
      await checkedWrite(store, await _key, null);
    } finally {
      onLocked?.call();
    }
  }

  Future<Credentials> _rotate(Credentials prior) async {
    final key = await _key;
    if (_closed || _current != prior) throw const Problem.expired();
    // Probe even inside the 30-second renewal window. An offline device must
    // keep its local work and the unspent refresh credential. Once the exchange
    // actually starts the old token can no longer safely be retried.
    try {
      final data = object(
        await transport.request(Endpoint.session, token: prior.bearer),
      );
      if (!prior.account.sameDevice(
        Account.read(data, allowLocalTest: allowLocalTest),
      )) {
        await _lock();
        throw const Problem.expired();
      }
    } on Problem catch (e) {
      if (e.status != 401 || e.code != 'SESSION_EXPIRED') rethrow;
    }
    if (_closed || _current != prior) throw const Problem.expired();
    try {
      await checkedWrite(store, key, '{"rotating":true}');
      if (_closed || _current != prior) throw const Problem.expired();
      final value = await _exchange(prior.renewal());
      if (!prior.account.sameDevice(value.account) ||
          value.until != prior.until ||
          value.bearer == prior.bearer ||
          value.renewal()['refresh_token'] ==
              prior.renewal()['refresh_token']) {
        throw const Problem.invalid();
      }
      if (_closed || _current != prior) throw const Problem.expired();
      await checkedWrite(store, key, jsonEncode(value.toJson()));
      if (_closed || _current != prior) throw const Problem.expired();
      _verified = null;
      _current = value;
      return value;
    } catch (_) {
      if (_current == prior) await _lock();
      throw const Problem.expired();
    }
  }

  Future<Credentials> _valid() async {
    final value = _current;
    if (_closed || value == null) throw const Problem.expired();
    if (value.until <= time()) {
      await _lock();
      throw const Problem.expired();
    }
    if (value.accessUntil > time() + 30 ||
        (value.accessUntil == value.until && value.until > time())) {
      return value;
    }
    return _renewal ??= _rotate(value).whenComplete(() {
      _renewal = null;
    });
  }

  Future<Object?> call(
    Endpoint endpoint, {
    Map<String, String> params = const {},
    Map<String, String>? query,
    Json? body,
    Uint8List? bytes,
    String? mime,
    String? key,
    String? etag,
    ProgressFeed? feed,
  }) async {
    final generation = _generation;
    final value = await _valid();
    if (_closed || generation != _generation || _current != value) {
      throw const Problem.expired();
    }
    try {
      final result = await transport.request(
        endpoint,
        params: params,
        query: query,
        body: body,
        bytes: bytes,
        mime: mime,
        key: key,
        etag: etag,
        token: value.bearer,
        feed: feed,
      );
      if (_closed || generation != _generation) throw const Problem.expired();
      return result;
    } on Problem catch (e) {
      if (e.status == 401 && e.code == 'SESSION_EXPIRED' && value == _current) {
        // A response racing an in-flight rotation may refer to the old bearer.
        final inflight = _renewal;
        if (inflight != null) await inflight;
        if (value == _current) await _lock();
      }
      rethrow;
    }
  }

  Future<Account> validate() async {
    final next = Account.read(
      object(await call(Endpoint.session)),
      allowLocalTest: allowLocalTest,
    );
    if (account?.sameDevice(next) != true) {
      await _lock();
      throw const Problem.expired();
    }
    _verified = next;
    return next;
  }

  /// Always erase this device's credentials. Only report server revocation if
  /// confirmed. Draft keys are separate and retained for the same owner.
  Future<bool> signOut() async {
    bool revoked = false;
    onLocked = null;
    try {
      if (_current != null) {
        await call(Endpoint.signOut);
        revoked = true;
      }
    } on Problem catch (e) {
      revoked =
          e.status == 401 && e.code == 'SESSION_EXPIRED' && _current != null;
    } finally {
      _generation++;
      _current = null;
      await checkedWrite(store, await _key, null);
    }
    return revoked;
  }

  void close() {
    _closed = true;
    _current = null;
    _generation++;
    onLocked = null;
    transport.close();
  }
}
