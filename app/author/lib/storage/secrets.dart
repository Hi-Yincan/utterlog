import 'dart:convert';

import 'package:cryptography/cryptography.dart';

import '../api/transport.dart';

/// Each implementation must verify writes. Never fall back to plain text.
abstract interface class Secrets {
  Future<String?> read(String name);
  Future<void> write(String name, String? value);
}

Future<String> partition(String name) async {
  final digest = await Sha256().hash(utf8.encode(name));
  return base64Url.encode(digest.bytes).replaceAll('=', '');
}

Future<void> checkedWrite(Secrets store, String name, String? value) async {
  try {
    await store.write(name, value);
    if (await store.read(name) == value) return;
  } catch (_) {
    /* Fail closed if the keychain is unavailable or locked. */
  }
  throw const Problem('系统安全存储不可用，请解锁设备后重试。', code: 'STORAGE');
}
