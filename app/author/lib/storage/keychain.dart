import 'dart:io';

import 'package:flutter/foundation.dart' show kProfileMode, kReleaseMode;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../api/transport.dart';
import 'secrets.dart';

class DeviceKeychain implements Secrets {
  const DeviceKeychain();

  // Match the application-support directory of the respective macOS bundle.
  static const macRelease = 'org.utterlog.author';
  static const macPreview = 'org.utterlog.author.preview';
  static const macDevelopment = 'org.utterlog.author.development';
  static const _secure = FlutterSecureStorage(
    aOptions: AndroidOptions(
      resetOnError: false,
      storageNamespace: 'utterlog.author',
    ),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.unlocked_this_device,
    ),
    // Unprovisioned local macOS builds have their own bundle ID and service
    // name. Distribution builds always require the data protection keychain.
    mOptions: MacOsOptions(
      accountName: kReleaseMode
          ? macRelease
          : kProfileMode
          ? macPreview
          : macDevelopment,
      usesDataProtectionKeychain: kReleaseMode,
      accessibility: KeychainAccessibility.unlocked_this_device,
    ),
  );

  @override
  Future<String?> read(String name) async {
    if (!Platform.isMacOS) return _secure.read(key: name);
    try {
      // A read can wait for a system prompt. Never turn a denied or timed-out
      // read into "no key" and do not time out a write that may still commit.
      return await _secure.read(key: name).timeout(const Duration(seconds: 45));
    } catch (_) {
      throw const Problem('无法读取钥匙串。请核对系统提示后重试，原有稿件仍保留在本机。', code: 'STORAGE');
    }
  }

  @override
  Future<void> write(String name, String? value) => value == null
      ? _secure.delete(key: name)
      : _secure.write(key: name, value: value);
}
