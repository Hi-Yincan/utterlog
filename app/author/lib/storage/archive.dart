import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:uuid/uuid.dart';

import '../api/transport.dart';
import 'secrets.dart';

/// A small, per-site, per-owner journal. The OS key store holds the key only.
/// Files are authenticated with their identity, so swapping two documents or
/// accounts fails. All names are app-generated. Writes replace a single record
/// only after its encrypted contents have been flushed to disk.
class Archive {
  Archive._(this._folder, this._scope, this._key);
  final Directory _folder;
  final String _scope;
  final Uint8List _key;
  Future<void> _tail = Future.value();
  bool _closed = false;
  static const _unavailable = Problem('本机存储不可用，请解锁设备并检查剩余空间。', code: 'STORAGE');
  static const _broken = Problem('无法验证本机副本，已保留原文件。', code: 'CORRUPT');

  static Future<Archive> open(
    Directory parent,
    Secrets secrets,
    String namespace,
  ) async {
    final scope = await partition('utterlog/v1/$namespace');
    final folder = Directory('${parent.path}/utterlog-v1/$scope');
    final name = 'utterlog.key.$scope';
    try {
      await folder.create(recursive: true);
      String? encoded = await secrets.read(name);
      if (encoded == null) {
        if (await folder
            .list(followLinks: false)
            .any((entry) => entry.path.endsWith('.box'))) {
          throw const Problem('本机仍有加密稿件，未找到对应密钥。请检查系统钥匙串。', code: 'NO_KEY');
        }
        final material = await AesGcm.with256bits().newSecretKey();
        encoded = base64Url.encode(await material.extractBytes());
        await checkedWrite(secrets, name, encoded);
      }
      final bytes = base64Url.decode(encoded);
      if (bytes.length != 32) throw _broken;
      return Archive._(folder, scope, bytes);
    } on Problem {
      rethrow;
    } catch (_) {
      throw _unavailable;
    }
  }

  Future<T> _ordered<T>(Future<T> Function() action) {
    if (_closed) return Future.error(_unavailable);
    final task = _tail.then((_) async {
      try {
        return await action();
      } on Problem {
        rethrow;
      } on FileSystemException {
        throw _unavailable;
      } catch (_) {
        throw _broken;
      }
    });
    _tail = task.then<void>((_) {}, onError: (Object _) {});
    return task;
  }

  File _file(String name) {
    if (!RegExp(r'^[A-Za-z0-9_-]{1,96}$').hasMatch(name)) throw _broken;
    return File('${_folder.path}/$name.box');
  }

  Future<List<String>> names(String prefix) => _ordered(() async {
    final names = <String>[];
    await for (final entry in _folder.list(followLinks: false)) {
      final file = entry.uri.pathSegments.last;
      if (entry is File && file.startsWith(prefix) && file.endsWith('.box')) {
        names.add(file.substring(0, file.length - 4));
      }
    }
    return names;
  });

  Future<void> save(String name, Json data) =>
      put(name, utf8.encode(jsonEncode(data)));
  Future<Json?> load(String name) async {
    final bytes = await read(name);
    if (bytes == null) return null;
    try {
      return object(jsonDecode(utf8.decode(bytes)));
    } catch (_) {
      throw _broken;
    }
  }

  Future<void> put(String name, Uint8List data) => _ordered(() async {
    final target = _file(name);
    final temp = File('${_folder.path}/.${const Uuid().v4()}.part');
    final bytes = await _codec(_key, '$_scope:$name', data, true);
    try {
      await temp.writeAsBytes(bytes, flush: true);
      await temp.rename(target.path);
    } finally {
      if (await temp.exists()) await temp.delete();
    }
  });

  Future<Uint8List?> read(String name) => _ordered(() async {
    final file = _file(name);
    if (!await file.exists()) return null;
    return _codec(_key, '$_scope:$name', await file.readAsBytes(), false);
  });

  Future<void> discard(String name) => _ordered(() async {
    final file = _file(name);
    if (await file.exists()) await file.delete();
  });

  Future<void> flush() => _tail;

  Future<void> close() async {
    _closed = true;
    await _tail;
    _key.fillRange(0, _key.length, 0);
  }
}

/// Large photos should never block input, layout or keyboard animations.
Future<Uint8List> _codec(
  Uint8List key,
  String label,
  Uint8List bytes,
  bool seal,
) {
  if (bytes.length < 48 * 1024) return _transform(key, label, bytes, seal);
  return Isolate.run(() => _transform(key, label, bytes, seal));
}

Future<Uint8List> _transform(
  Uint8List bytes,
  String label,
  Uint8List data,
  bool seal,
) async {
  final aes = AesGcm.with256bits();
  final aad = utf8.encode(label);
  final key = SecretKey(bytes);
  if (seal) {
    final box = await aes.encrypt(data, secretKey: key, aad: aad);
    return box.concatenation();
  }
  final box = SecretBox.fromConcatenation(
    data,
    nonceLength: aes.nonceLength,
    macLength: aes.macAlgorithm.macLength,
    copy: false,
  );
  final raw = await aes.decrypt(box, secretKey: key, aad: aad);
  return raw is Uint8List ? raw : Uint8List.fromList(raw);
}
