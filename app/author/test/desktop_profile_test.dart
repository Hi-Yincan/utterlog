import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:utterlog_author/storage/keychain.dart';

void main() {
  test('Mac 调试、性能预览与发行版不可共享本机应用目录', () {
    final project = File('macos/Runner.xcodeproj/project.pbxproj')
        .readAsStringSync();
    final app = File('macos/Runner/Configs/AppInfo.xcconfig')
        .readAsStringSync();
    const base = 'org.utterlog.author';
    expect(app, contains('PRODUCT_BUNDLE_IDENTIFIER = $base'));
    String identity(String name) {
      final config = project
          .split('isa = XCBuildConfiguration;')
          .singleWhere(
            (s) =>
                s.contains('/* AppInfo.xcconfig */') &&
                s.contains('name = $name;'),
          );
      return RegExp(r'PRODUCT_BUNDLE_IDENTIFIER = ([\w.]+);')
              .firstMatch(config)
              ?.group(1) ??
          base;
    }

    expect(identity('Release'), DeviceKeychain.macRelease);
    expect(identity('Debug'), DeviceKeychain.macDevelopment);
    expect(identity('Profile'), DeviceKeychain.macPreview);
    expect({
      identity('Release'),
      identity('Debug'),
      identity('Profile'),
    }, hasLength(3));
  });
}
