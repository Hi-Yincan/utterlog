import 'dart:async';

import '../api/endpoints.dart';
import '../api/transport.dart';
import 'draft.dart';
import 'shelf.dart';

class ThreadId {
  const ThreadId(this.kind, this.id);
  factory ThreadId.read(Json row) =>
      ThreadId(kindOf(row['kind']), number(row['id'], minimum: 1));
  final String kind;
  final int id;
  Map<String, String> get params => {'kind': kind, 'id': '$id'};
  String get file => 'reply_${kind}_$id';
  bool matches(Json target) => target['kind'] == kind && target['id'] == id;
  static ThreadId? fromFile(String name) {
    final match = RegExp(r'^reply_(post|moment)_([1-9]\d*)$').firstMatch(name);
    if (match == null) return null;
    return ThreadId(match[1]!, int.parse(match[2]!));
  }
}

String decisionLabel(String action, String status) => switch (action) {
  'approve' => '仅通过',
  'spam' => '标记垃圾',
  'trash' => '移至回收站',
  'restore' => '退回待审',
  'notify' => '重试通知',
  'reply' => status == 'pending' ? '通过并回复' : '发送回复',
  _ => throw const Problem.invalid(),
};
const noticeLabels = {
  'queued': '通知排队中',
  'sending': '正在发送通知',
  'sent': '通知已交给邮件服务',
  'failed': '通知失败',
  'uncertain': '通知结果未知，请勿重复发送',
  'skipped': '已跳过通知',
};

class Reply {
  Reply._(
    this.shelf,
    this.ref,
    this.item,
    this.text,
    this._version,
    this._pending,
  );
  final Shelf shelf;
  final ThreadId ref;
  Json item;
  String text;
  String _version;
  Json? _pending;
  Json? _plan;
  Json? receipt;
  String? deliveryStatus;
  bool busy = false;
  Timer? _saveTimer;
  String? error;
  bool localError = false;
  bool _closed = false;
  void Function()? onChange;

  static Future<Reply> open(Shelf shelf, ThreadId ref) async {
    final data = await _read(shelf, ref);
    final saved = await shelf.archive.load(ref.file);
    final own = string(saved?['text'] ?? data['draft']);
    return Reply._(
      shelf,
      ref,
      data,
      own,
      string(saved?['version'] ?? data['version']),
      saved?['pending'] as Json?,
    );
  }

  static Future<Json> _read(Shelf shelf, ThreadId ref) async {
    final data = object(
      await shelf.api.call(Endpoint.detail, params: ref.params),
    );
    if (!ref.matches(data) ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(string(data['version']))) {
      throw const Problem.invalid();
    }
    return data;
  }

  bool get changed => dirty && _version != item['version'];
  bool get dirty => item['draft'] != text;
  bool get pending => _pending != null;
  bool get locked =>
      busy || changed || pending || receipt != null || _plan != null;
  String get etag => '"comment.${item['version']}"';
  void _notify() {
    if (!_closed) onChange?.call();
  }

  void edit(String value) {
    if (locked || item['mayReply'] != true || _closed) return;
    text = value;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 250), () {
      unawaited(
        flush().catchError((Object _) {
          /* The editor exposes the failure. */
        }),
      );
    });
    _notify();
  }

  Future<void> flush() async {
    _saveTimer?.cancel();
    try {
      // Only the author's text and opaque recovery metadata belong on disk.
      if ((dirty || pending) && receipt == null) {
        await shelf.archive.save(ref.file, {
          'text': text,
          'version': _version,
          'pending': _pending,
        });
      } else {
        await shelf.archive.discard(ref.file);
      }
      localError = false;
    } catch (e) {
      localError = true;
      rethrow;
    } finally {
      _notify();
    }
  }

  Future<T> _run<T>(Future<T> Function() operation) async {
    if (busy || _closed) throw const Problem('上一项操作正在处理。');
    busy = true;
    error = null;
    _notify();
    try {
      return await operation();
    } on Problem catch (e) {
      error = e.message;
      if (e.conflict && !pending) {
        try {
          item = await _read(shelf, ref);
        } catch (_) {
          /* Keep the last visible comparison. */
        }
      }
      rethrow;
    } finally {
      busy = false;
      _notify();
    }
  }

  Future<void> choose(bool keepLocal) async {
    if (busy || pending || !changed) return;
    if (!keepLocal) text = string(item['draft']);
    _version = string(item['version']);
    await flush();
  }

  Future<void> _save(bool defer) async {
    if (changed || receipt != null || _plan != null || pending) {
      throw const Problem('请先核对这条评论的最新状态。');
    }
    if (!dirty && item['deferred'] == defer) return;
    if (text.length > 20000) throw const Problem('回复最多 2 万个字符。');
    final key = newKey();
    await flush();
    Json result;
    try {
      result = object(
        await shelf.api.call(
          Endpoint.draftReply,
          params: ref.params,
          etag: etag,
          key: key,
          body: {'content': text, 'deferred': defer},
        ),
      );
    } on Problem catch (e) {
      if (!e.uncertain) rethrow;
      final seen = await shelf.receipt(key);
      if (seen == null) throw const Problem('暂存结果待核实，请重新打开后核对草稿。');
      result = seen;
    }
    if (result['operationKey'] != key ||
        result['action'] != 'draftReply' ||
        result['kind'] != ref.kind ||
        result['commentId'] != ref.id ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(string(result['version']))) {
      throw const Problem.invalid();
    }
    _version = string(result['version']);
    item = {
      ...item,
      'version': _version,
      'deferred': defer,
      'draft': text,
      'hasDraft': text.trim().isNotEmpty,
    };
    await flush();
  }

  Future<void> save({bool? deferred}) =>
      _run(() => _save(deferred ?? flag(item['deferred'])));
  Future<Json> preview(String action, {bool email = false}) => _run(() async {
    decisionLabel(action, string(item['status']));
    final notify = action == 'notify' || action == 'reply' && email;
    await _save(flag(item['deferred']));
    final value = object(
      await shelf.api.call(
        Endpoint.decision,
        params: ref.params,
        etag: etag,
        body: {'action': action, 'notify': notify},
      ),
    );
    final target = object(value['target']);
    if (value['site'] != shelf.site.origin ||
        value['action'] != action ||
        value['notify'] != notify ||
        !ref.matches(target) ||
        target['version'] != item['version'] ||
        target['draft'] != text ||
        target['content'] != item['content'] ||
        target['name'] != item['name']) {
      throw const Problem.invalid();
    }
    idOf(value['confirmation']);
    number(value['expiresAt']);
    _plan = value;
    return value;
  });
  void cancel() {
    _plan = null;
    _notify();
  }

  void _verify(Json value) {
    final op = _pending;
    if (op == null ||
        value['operationKey'] != op['key'] ||
        value['commentId'] != ref.id ||
        value['kind'] != ref.kind) {
      throw const Problem.invalid();
    }
    final action = op['action'];
    final state = switch (action) {
      'reply' || 'approve' || 'notify' => 'approved',
      'spam' || 'trash' => action,
      'restore' => 'pending',
      _ => throw const Problem.invalid(),
    };
    final replied = action == 'reply' || action == 'notify';
    if (value['state'] != state ||
        value['action'] != (replied ? action : 'moderate')) {
      throw const Problem.invalid();
    }
    if (replied) {
      number(value['replyId'], minimum: 1);
    } else if (value['replyId'] != null) {
      throw const Problem.invalid();
    }
    // Legacy pending replies stored the action but not the email selection.
    final notice = value['noticeId'];
    final requested =
        action == 'notify' ||
        action == 'reply' &&
            (op['notify'] == null ? notice != null : flag(op['notify']));
    if (requested) {
      idOf(notice);
      if (op['noticeId'] != null && op['noticeId'] != notice) {
        throw const Problem.invalid();
      }
    } else if (notice != null) {
      throw const Problem.invalid();
    }
  }

  Future<void> _accepted(Json value) async {
    _verify(value);
    receipt = value;
    _pending = null;
    try {
      await flush();
    } on Problem {
      // The server acknowledgement remains valid if we cannot remove the
      // local recovery key. Keep localError visible without suggesting a retry
      // of the business operation.
    }
  }

  /// A retry reuses its notice ID. A pre-submit "failed" observation is stale
  /// until the same delivery has been read again from the server.
  Future<void> refreshDelivery() => _run(() async {
    final id = idOf(receipt?['noticeId']);
    final latest = await _read(shelf, ref);
    final delivery = object(latest['delivery']);
    if (delivery['id'] != id || !noticeLabels.containsKey(delivery['status'])) {
      throw const Problem.invalid();
    }
    deliveryStatus = string(delivery['status']);
  });

  Future<void> confirm(Json plan) => _run(() async {
    if (_plan != plan ||
        changed ||
        pending ||
        receipt != null ||
        number(plan['expiresAt']) <= nowSeconds) {
      _plan = null;
      throw const Problem('确认已过期，请重新预览。');
    }
    _plan = null;
    final key = newKey();
    _pending = {
      'key': key,
      'action': plan['action'],
      'until': plan['expiresAt'],
      'notify': plan['notify'],
      if (plan['action'] == 'notify')
        'noticeId': idOf(object(item['delivery'])['id']),
    };
    try {
      await flush();
    } catch (_) {
      _pending = null;
      rethrow;
    }
    try {
      final result = object(
        await shelf.api.call(
          Endpoint.moderate,
          params: ref.params,
          key: key,
          etag: etag,
          body: {
            'action': plan['action'],
            'notify': plan['notify'],
            'confirmation': plan['confirmation'],
          },
        ),
      );
      await _accepted(result);
    } on Problem catch (e) {
      if (!e.uncertain &&
          e.status >= 400 &&
          e.status < 500 &&
          e.status != 408) {
        _pending = null;
        await flush();
        rethrow;
      }
      throw const Problem('结果未知，请核对回执。无需再次回复。');
    }
  });
  Future<void> check() => _run(() async {
    if (!pending) return;
    final key = idOf(_pending!['key']);
    final saved = await shelf.receipt(key);
    if (saved != null) return _accepted(saved);
    if (number(_pending!['until']) > nowSeconds) {
      throw const Problem('尚未查到回执，请稍后再核对。');
    }
    final latest = await _read(shelf, ref);
    final after = await shelf.receipt(key);
    if (after != null) return _accepted(after);
    item = latest;
    _pending = null;
    await flush();
  });
  Future<void> close() async {
    if (_closed) return;
    await flush();
    _closed = true;
    _saveTimer?.cancel();
    onChange = null;
  }
}
