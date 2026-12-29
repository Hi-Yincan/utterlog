import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'endpoints.dart';

typedef Json = Map<String, dynamic>;
typedef ProgressFeed = ({
  int after,
  Future<void> Function(Stream<List<int>>) receive,
});

Json object(Object? value) {
  if (value is! Json) throw const Problem.invalid();
  return value;
}

List<Json> objects(Object? value) {
  if (value is! List) throw const Problem.invalid();
  return value.map(object).toList(growable: false);
}

int number(Object? value, {int minimum = 0}) {
  if (value is! int || value < minimum) throw const Problem.invalid();
  return value;
}

String string(Object? value) {
  if (value is! String) throw const Problem.invalid();
  return value;
}

bool flag(Object? value) {
  if (value is! bool) throw const Problem.invalid();
  return value;
}

String idOf(Object? value) {
  if (value is! String ||
      !RegExp(
        r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
      ).hasMatch(value)) {
    throw const Problem.invalid();
  }
  return value;
}

int get nowSeconds => DateTime.now().millisecondsSinceEpoch ~/ 1000;

class Problem implements Exception {
  const Problem(this.message, {this.status = 0, this.code = 'LOCAL'});
  const Problem.invalid() : this('服务返回的内容无法核对，请稍后再试。', code: 'RESPONSE');
  const Problem.expired()
    : this('登录已失效，请重新验证。', status: 401, code: 'SESSION_EXPIRED');
  const Problem.network() : this('无法连接站点，请检查网络后重试。', code: 'NETWORK');

  final String message;
  final int status;
  final String code;
  bool get conflict => status == 412 || code == 'SOURCE_CHANGED';
  bool get uncertain =>
      status == 408 || status >= 500 || code == 'NETWORK' || code == 'RESPONSE';
  @override
  String toString() => message;
}

String explain(Object error) =>
    error is Problem ? error.message : '未能完成操作，请稍后重试。';

Uri siteOrigin(String value, {bool allowLocalTest = false}) {
  final url = Uri.tryParse(value);
  if (url == null ||
      url.host.isEmpty ||
      url.host.contains('%') ||
      url.host.endsWith('.') ||
      url.port < 1 ||
      url.port > 65535 ||
      url.userInfo.isNotEmpty ||
      url.hasQuery ||
      url.hasFragment ||
      (url.path != '' && url.path != '/') ||
      ![url.originOrEmpty, '${url.originOrEmpty}/'].contains(value) ||
      !(url.scheme == 'https' ||
          allowLocalTest &&
              url.scheme == 'http' &&
              ['localhost', '127.0.0.1', '::1'].contains(url.host))) {
    throw const Problem('请使用完整的 HTTPS 站点地址。');
  }
  return Uri.parse(url.origin);
}

extension on Uri {
  String get originOrEmpty =>
      scheme == 'https' || scheme == 'http' ? origin : '';
}

String? _contentType(http.StreamedResponse response) {
  // Field names are case insensitive, including in wrapped HTTP clients.
  final values = response.headers.entries.where(
    (e) => e.key.toLowerCase() == 'content-type',
  );
  if (values.length != 1) return null;
  return values.single.value.split(';').first.trim().toLowerCase();
}

/// Never send credentials to a redirect, public image, or link from a draft.
class Transport {
  Transport(
    this.origin,
    this.client, {
    this.timeout = const Duration(seconds: 24),
  });
  final Uri origin;
  final http.Client client;
  final Duration timeout;

  Future<Object?> request(
    Endpoint endpoint, {
    String? token,
    Map<String, String> params = const {},
    Map<String, String>? query,
    Json? body,
    Uint8List? bytes,
    String? mime,
    String? etag,
    String? key,
    ProgressFeed? feed,
  }) async {
    if ((endpoint == Endpoint.token) != (token == null)) {
      throw const Problem.expired();
    }
    final uri = endpoint.resolve(origin, params, query);
    final streaming =
        endpoint == Endpoint.startRun || endpoint == Endpoint.events;
    if (streaming != (feed != null)) throw const Problem.invalid();
    final abort = Completer<void>();
    final req = http.AbortableRequest(
      endpoint.method,
      uri,
      abortTrigger: abort.future,
    )..followRedirects = false;
    req.headers.addAll({
      'X-Utterlog-Client': 'native',
      'Accept': streaming
          ? 'text/event-stream'
          : endpoint == Endpoint.image
          ? 'image/webp'
          : 'application/json',
      if (endpoint == Endpoint.events) 'Last-Event-ID': feed!.after.toString(),
      if (token != null) 'Authorization': 'Bearer $token',
      if (key != null) 'Idempotency-Key': idOf(key),
      if (etag == '*') 'If-None-Match': '*',
      if (etag != null && etag != '*') 'If-Match': etag,
    });
    if (bytes != null) {
      req.headers['Content-Type'] = mime!;
      req.bodyBytes = bytes;
    } else if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.bodyBytes = utf8.encode(jsonEncode(body));
    }
    try {
      final receive = client
          .send(req)
          .then((r) => _decode(r, endpoint == Endpoint.image, feed));
      return await receive.timeout(
        bytes == null ? timeout : const Duration(seconds: 90),
        onTimeout: () {
          abort.complete();
          throw const Problem.network();
        },
      );
    } on Problem {
      rethrow;
    } on FormatException {
      throw const Problem.invalid();
    } catch (_) {
      throw const Problem.network();
    }
  }

  Future<Object?> _decode(
    http.StreamedResponse response,
    bool binary,
    ProgressFeed? feed,
  ) async {
    final status = response.statusCode;
    final ok = status >= 200 && status < 300;
    final type = _contentType(response);
    if (ok && feed != null) {
      if (type != 'text/event-stream') {
        await response.stream.listen(null).cancel();
        throw const Problem.invalid();
      }
      await feed.receive(response.stream);
      return null;
    }
    final limit = !ok
        ? 64 * 1024
        : binary
        ? 16 * 1024 * 1024
        : 10 * 1024 * 1024;
    final buffer = BytesBuilder(copy: false);
    await for (final chunk in response.stream) {
      if (buffer.length + chunk.length > limit) throw const Problem.invalid();
      buffer.add(chunk);
    }
    if (status >= 300 && status < 400) {
      throw const Problem('站点要求跳转，已停止本次操作。', code: 'RESPONSE');
    }
    final data = buffer.takeBytes();
    if (!ok) {
      Object? code;
      if (type == 'application/json') {
        try {
          final parsed = jsonDecode(utf8.decode(data));
          if (parsed is Json && parsed['error'] is Json) {
            code = parsed['error']['code'];
          }
        } catch (_) {
          /* An untrusted proxy page is not an error description. */
        }
      }
      throw _safeError(status, code is String ? code : 'UNAVAILABLE');
    }
    if (binary && type == 'image/webp' && data.isNotEmpty) return data;
    if (type != 'application/json' || binary) throw const Problem.invalid();
    final json = object(jsonDecode(utf8.decode(data)));
    if (json['success'] != true || !json.containsKey('data')) {
      throw const Problem.invalid();
    }
    return json['data'];
  }

  Problem _safeError(int status, String code) {
    final text = switch (code) {
      'SELECTION_INVALID' ||
      'SELECTION_REQUIRED' => '请选中一段完整文字，最长 3,000 个 UTF-16 代码单元。',
      'PROPOSAL_EXPIRED' => '建议已过期，请重新检查。',
      'NOT_PENDING' || 'NOT_APPROVED' => '这项建议已处理或不能直接采纳，请刷新进度。',
      'DEVICE_LIMIT' => '请在网页工作区移除不使用的设备，然后重新登录。',
      'INVALID_GRANT' => '授权已失效，请在系统浏览器重新登录。',
      'SESSION_EXPIRED' => '登录已失效，请重新登录。',
      'MEDIA_LIMIT' => '工作区图片空间不足，请检查站点用量。',
      'EMPTY_TITLE' => '文章发布前请补充标题。',
      'EMPTY_DOCUMENT' => '请先填写正文。',
      'NOT_PUBLIC' => '无法核对公开版本，请使用完整后台。',
      'NO_CHANGES' => '当前版本已发布。',
      'CATEGORY_CHANGED' || 'CATEGORY_REPEATED' => '请检查分类后重新保存。',
      'INSECURE_IMAGE' ||
      'PHOTO_REFERENCE' ||
      'PHOTO_MISSING' => '文稿包含不可用的照片，请重新选择。',
      'PHOTO_DECODE' || 'PHOTO_TYPE' => '无法读取照片，请先转为 JPEG。',
      'PHOTO_SIZE' => '每张图最多 16 MB，分辨率不超过 5000 万像素。',
      'PHOTO_LIMIT' => '一份文稿最多附加 20 张图片。',
      'PHOTO_BUSY' => '站点正在处理照片，请稍后重试。',
      'EMPTY_REPLY' => '请先写一点回复。',
      'REPLY_BLOCKED' => '无法回复这条评论，请核对最新状态。',
      'MAIL_UNAVAILABLE' => '站点未开放邮件通知。',
      'KEY_REUSED' => '提交编号已经使用，请查询之前的结果。',
      'SOURCE_CHANGED' => '原文已有改动，可另存本机草稿后查看新版。',
      'PREVIEW_COMPLEX' => '文稿排版过于复杂，请改用网页预览。',
      'CONFIRM_AGAIN' ||
      'STALE_INTENT' ||
      'CONFIRMATION_EXPIRED' => '确认已过期，请重新预览。',
      _ => switch (status) {
        400 => '内容或参数不符合站点要求，请检查后重试。',
        401 => '无法验证身份，请重新登录。',
        403 => '没有本次操作权限。',
        404 => '内容不可用，或站点未开启这项功能。',
        409 => '状态已改变，请核对工作区或在完整后台处理。',
        412 || 428 => '已有新版，请先核对修改。',
        413 => '文件或内容超出站点限制。',
        415 || 422 => '格式不受支持，照片请尝试转换为 JPEG。',
        429 => '操作过于频繁，请稍后重试。',
        _ => '站点暂时无法处理请求，请稍后重试。',
      },
    };
    return Problem(text, status: status, code: code);
  }

  // The blog's pre-existing public uploads are on a different host. Build an
  // anonymous request from scratch and never accept a redirect or an HTML page.
  Future<Uint8List> uploadAsset(Uri site, String source) async {
    if (!RegExp(r'^/uploads/[a-zA-Z0-9/_.%-]+$').hasMatch(source) ||
        RegExp(
          r'\.\.|%2e|%2f|%5c|%25',
          caseSensitive: false,
        ).hasMatch(source)) {
      throw const Problem('此图片仅在原文中查看。');
    }
    final uri = site.resolve(source);
    if (!uri.path.startsWith('/uploads/') || uri.origin != site.origin) {
      throw const Problem.invalid();
    }
    final abort = Completer<void>();
    final req = http.AbortableRequest('GET', uri, abortTrigger: abort.future)
      ..followRedirects = false;
    try {
      return await client
          .send(req)
          .then((res) async {
            const types = {
              'image/jpeg',
              'image/png',
              'image/webp',
              'image/gif',
              'image/avif',
            };
            final type = _contentType(res);
            if (res.statusCode != 200 || !types.contains(type)) {
              await res.stream.listen(null).cancel();
              throw const Problem('照片不可用。');
            }
            final result = BytesBuilder(copy: false);
            await for (final chunk in res.stream) {
              if (result.length + chunk.length > 16 * 1024 * 1024) {
                throw const Problem('图片太大，请在原文中查看。');
              }
              result.add(chunk);
            }
            if (result.isEmpty) throw const Problem('照片不可用。');
            return result.takeBytes();
          })
          .timeout(
            timeout,
            onTimeout: () {
              abort.complete();
              throw const Problem.network();
            },
          );
    } on Problem {
      rethrow;
    } catch (_) {
      throw const Problem.network();
    }
  }

  void close() => client.close();
}
