import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'secrets.dart';

class DeviceKeychain implements Secrets {
  const DeviceKeychain();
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
          ? 'org.utterlog.author'
          : 'org.utterlog.author.development',
      usesDataProtectionKeychain: kReleaseMode,
      accessibility: KeychainAccessibility.unlocked_this_device,
    ),
  );

  @override
  Future<String?> read(String name) => _secure.read(key: name);
  @override
  Future<void> write(String name, String? value) => value == null
      ? _secure.delete(key: name)
      : _secure.write(key: name, value: value);
}
