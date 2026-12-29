import 'dart:io';

import 'package:desktop_drop/desktop_drop.dart';
import 'package:flutter/services.dart';
import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api/grant.dart';
import 'api/transport.dart';
import 'model/draft.dart';
import 'model/photo.dart';
import 'model/shelf.dart';
import 'model/writer.dart';
import 'storage/keychain.dart';
import 'storage/secrets.dart';

Future<String> authorize(Grant grant) async {
  try {
    return await FlutterWebAuth2.authenticate(
      url: grant.url,
      callbackUrlScheme: clientId,
      options: const FlutterWebAuth2Options(preferEphemeral: true),
    );
  } on PlatformException catch (e) {
    if (e.code == 'CANCELED') throw const Problem('已取消登录。');
    throw const Problem('未能完成浏览器授权，请从这里重新开始。');
  }
}

Future<void> openPage(Uri url) async {
  if (url.scheme != 'https' ||
      url.userInfo.isNotEmpty ||
      !await launchUrl(url, mode: LaunchMode.externalApplication)) {
    throw const Problem('不能打开此地址。');
  }
}

Future<void> shareText(BuildContext context, String value) async {
  final box = context.findRenderObject() as RenderBox?;
  final rect = box == null ? null : box.localToGlobal(Offset.zero) & box.size;
  await SharePlus.instance.share(
    ShareParams(text: value, sharePositionOrigin: rect),
  );
}

Future<Uint8List> fileBytes(XFile file) async {
  if (file is DropItemDirectory) throw const Problem('请拖入照片文件。');
  final mark = file is DropItem ? file.extraAppleBookmark : null;
  final scoped =
      Platform.isMacOS &&
      mark != null &&
      mark.isNotEmpty &&
      await DesktopDrop.instance.startAccessingSecurityScopedResource(
        bookmark: mark,
      );
  try {
    if (await file.length() > maxPhoto) throw const Problem('单张照片不能超过 16 MB。');
    return await file.readAsBytes();
  } finally {
    if (scoped) {
      await DesktopDrop.instance.stopAccessingSecurityScopedResource(
        bookmark: mark,
      );
    }
  }
}

Future<void> attach(Writer w, List<XFile> files) async {
  final errors = <String>[];
  for (final file in files) {
    if (w.draft.content.photos.length >= 20) {
      errors.add('最多添加 20 张照片。');
      break;
    }
    try {
      await w.addImage(await fileBytes(file));
    } catch (e) {
      errors.add(explain(e));
    }
  }
  if (errors.isNotEmpty) throw Problem('有照片未加入。${errors.first}');
}

const _picker = 'picker';
const _ticket = 'utterlog.active-picker';

/// Android returns a lost picker result once per app, not once per user. Keep
/// one opaque ticket on the device, and the target only in its owner's archive.
class PickerRecovery {
  const PickerRecovery(this.store);
  final Secrets store;

  Future<String> begin(Writer writer) async {
    if (writer.draft.pending != null || writer.busy || writer.frozen) {
      throw const Problem('请先核对当前操作，再添加照片。');
    }
    await writer.flush();
    final draft = writer.draft;
    final token = newKey();
    await writer.shelf.archive.save(_picker, {
      'ticket': token,
      'id': draft.id,
      'kind': draft.kind,
      'started': nowSeconds,
      'revision': draft.revision,
      'touched': draft.touched,
      'empty': !draft.content.any,
    });
    await checkedWrite(store, _ticket, token);
    return token;
  }

  Future<void> end(Shelf shelf, String ticket) async {
    if (await store.read(_ticket) == ticket) {
      await checkedWrite(store, _ticket, null);
    }
    final current = await shelf.archive.load(_picker);
    if (current?['ticket'] == ticket) await shelf.archive.discard(_picker);
  }

  Future<Draft?> recover(
    Shelf shelf,
    Future<List<XFile>> Function() read,
  ) async {
    final saved = await shelf.archive.load(_picker);
    if (saved == null) return null;
    final token = idOf(saved['ticket']);
    if (await store.read(_ticket) != token) {
      await shelf.archive.discard(_picker);
      return null;
    }
    try {
      final started = number(saved['started']);
      if (started > nowSeconds + 60 || started < nowSeconds - 86400) {
        return null;
      }
      final id = idOf(saved['id']);
      final kind = kindOf(saved['kind']);
      final existing = shelf.drafts[id];
      if (existing == null &&
              (saved['empty'] != true || saved['revision'] != 0) ||
          existing != null &&
              (existing.kind != kind ||
                  existing.pending != null ||
                  existing.revision != saved['revision'] ||
                  existing.touched != saved['touched'])) {
        throw const Problem('稿件状态已改变，请重新选择照片。');
      }
      final files = await read();
      if (files.isEmpty || await store.read(_ticket) != token) return null;
      final draft =
          existing ??
          Draft(
            id: id,
            kind: kind,
            content: const Content(),
            touched: nowMillis,
          );
      final writer = Writer(shelf, draft);
      try {
        await attach(writer, files);
      } finally {
        await writer.close();
      }
      return draft;
    } finally {
      await end(shelf, token);
    }
  }
}

Future<void> pick(Writer w) async {
  final left = 20 - w.draft.content.photos.length;
  if (left <= 0) throw const Problem('一份文稿最多 20 张照片。');
  const recovery = PickerRecovery(DeviceKeychain());
  String? ticket;
  if (Platform.isAndroid) {
    ticket = await recovery.begin(w);
  } else {
    await w.flush();
  }
  try {
    final files = await ImagePicker().pickMultiImage(
      limit: left,
      requestFullMetadata: false,
    );
    await attach(w, files);
  } finally {
    if (ticket != null) await recovery.end(w.shelf, ticket);
  }
}

Future<Draft?> recoverImages(Shelf shelf, Secrets store) async {
  if (!Platform.isAndroid) return null;
  return PickerRecovery(store).recover(shelf, () async {
    final result = await ImagePicker().retrieveLostData();
    if (result.exception != null) throw const Problem('相册中断，请重新选择照片。');
    return result.files ?? const <XFile>[];
  });
}
