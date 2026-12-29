import 'dart:async';
import 'dart:typed_data';

import '../api/endpoints.dart';
import '../api/transport.dart';
import 'draft.dart';
import 'edit.dart';
import 'photo.dart';
import 'shelf.dart';

enum LocalState { writing, saved, failed }

class Writer {
  Writer(
    this.shelf,
    this.draft, {
    this.conflict,
    this.cached = false,
    this.onPersisted,
  });
  final void Function(Draft)? onPersisted;
  final Shelf shelf;
  final Draft draft;
  final bool cached;
  Json? conflict;
  Publication? preview;
  LocalState local = LocalState.saved;
  final uploads = <String, String>{};
  bool busy = false;
  bool _active = true;
  String? error;
  String? published;
  int _epoch = 0;
  Timer? _timer;
  void Function()? onChange;
  void Function()? onRevision;
  void _notify() {
    if (_active) onChange?.call();
  }

  bool get frozen =>
      draft.pending?.publishing == true ||
      draft.pending?.change != null ||
      published != null ||
      !_active;
  String get status {
    if (local == LocalState.failed) return '本机保存失败';
    if (draft.pending?.publishing == true) return '发布待核实';
    if (draft.pending?.change != null) return busy ? '核对中' : '校稿待核实';
    if (conflict != null) return '有新版';
    if (busy) return '同步中';
    if (draft.pending != null) return '同步待核实';
    if (local == LocalState.writing) return '正在保存';
    if (draft.dirty) return '仅本机';
    if (cached) return '本机副本';
    return draft.working ? '已同步' : '已发布';
  }

  void _schedule() {
    local = LocalState.writing;
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 300), () {
      unawaited(
        flush().catchError((Object _) {
          /* Surface failure in the editor. */
        }),
      );
    });
  }

  void edit(Content value) {
    if (frozen) return;
    draft.content = value;
    draft.undoReview = null;
    draft.touched = nowMillis;
    draft.dirty = true;
    draft.working = true;
    error = null;
    preview = null;
    _schedule();
    _notify();
  }

  void position(int anchor, int focus, double scroll) {
    if (!_active || anchor < 0 || focus < 0 || !scroll.isFinite) return;
    final max = draft.content.text.length;
    if (anchor > max || focus > max) return;
    draft.anchor = anchor;
    draft.focus = focus;
    draft.scroll = scroll < 0 ? 0 : scroll;
  }

  Future<void> flush() async {
    _timer?.cancel();
    final epoch = ++_epoch;
    final copy = draft.content;
    try {
      await shelf.persist(draft);
      if (epoch == _epoch && identical(copy, draft.content)) {
        local = LocalState.saved;
      }
    } catch (e) {
      if (epoch == _epoch) local = LocalState.failed;
      rethrow;
    } finally {
      _notify();
    }
    if (_active && epoch == _epoch && identical(copy, draft.content)) {
      onPersisted?.call(draft);
    }
  }

  Future<T> _run<T>(Future<T> Function() task) async {
    if (!_active || busy) throw const Problem('请等待当前操作完成。');
    busy = true;
    error = null;
    _notify();
    try {
      return await task();
    } catch (e) {
      if (e is Problem && e.conflict) {
        try {
          conflict = await shelf.document(draft.id);
        } catch (_) {
          /* Preserve the original failure. */
        }
      }
      error = explain(e);
      rethrow;
    } finally {
      busy = false;
      _notify();
    }
  }

  Future<void> addImage(Uint8List bytes) async {
    if (frozen || busy || draft.content.photos.length >= 20) {
      throw const Problem('当前无法添加，最多 20 张照片。');
    }
    imageType(bytes);
    final id = newKey();
    await shelf.archive.put('photo_$id', bytes);
    if (frozen || busy || draft.content.photos.length >= 20) {
      await shelf.archive.discard('photo_$id');
      throw const Problem('稿件已经切换，请重新选择照片。');
    }
    edit(
      draft.content.copy(photos: [...draft.content.photos, Photo('local:$id')]),
    );
    await flush();
  }

  Future<void> removePhoto(int index) async {
    if (frozen || busy) return;
    final photos = List.of(draft.content.photos);
    final removed = photos.removeAt(index);
    edit(draft.content.copy(photos: photos));
    await flush();
    if (removed.pending != null) await shelf.removeUnused(removed.pending!);
  }

  Future<void> _upload(String id) async {
    if (!draft.content.photos.any((p) => p.pending == id)) return;
    uploads[id] = '上传中';
    _notify();
    try {
      final data = await shelf.picture('local:$id');
      final raw = object(
        await shelf.api.call(
          Endpoint.upload,
          params: {'id': id},
          bytes: data,
          mime: imageType(data),
        ),
      );
      if (raw['id'] != id || raw['url'] != '/api/v1/pictures/$id') {
        throw const Problem.invalid();
      }
      if (!_active) throw const Problem('请在重新打开稿件后核对照片。');
      final next = draft.content.photos
          .map((p) => p.pending == id ? p.copy(url: raw['url'] as String) : p)
          .toList();
      edit(draft.content.copy(photos: next));
      await flush();
      uploads.remove(id);
      await shelf.removeUnused(id);
    } catch (e) {
      uploads[id] = explain(e);
      rethrow;
    } finally {
      _notify();
    }
  }

  Future<void> upload(String id) => _run(() => _upload(idOf(id)));

  Future<void> _accept(Pending op, Json receipt) async {
    if (receipt['action'] != op.action ||
        receipt['operationKey'] != op.key ||
        receipt['documentId'] != draft.id ||
        receipt['revision'] != op.revision + 1) {
      throw const Problem.invalid();
    }
    if (op.publishing) {
      final original = shelf.original(receipt['url'] as String?);
      if (original == null || receipt['sourceId'] is! int) {
        throw const Problem.invalid();
      }
      draft.url = receipt['url'] as String;
      draft.sourceId = receipt['sourceId'] as int;
      published = original.toString();
    }
    final change = op.change;
    if (change != null) {
      // The receipt alone cannot replace text. Verify the signed-in owner's
      // exact revision against the expected single splice before displaying it.
      final expected = op.snapshot.copy(text: change.replace(op.snapshot.text));
      final remote = await shelf.document(draft.id);
      final copy = Draft.remote(remote);
      if (copy.kind != draft.kind || copy.revision < op.revision + 1) {
        throw const Problem.invalid();
      }
      if (!draft.content.same(op.snapshot) ||
          copy.revision != op.revision + 1 ||
          flag(remote['conflict']) ||
          !expected.same(copy.content) ||
          remote['undoProposalId'] != (change.undo ? null : change.id)) {
        conflict = remote;
        draft.dirty = true;
        draft.pending = null;
        draft.undoReview = null;
        await flush();
        throw const Problem('校稿已提交，站点内容又有变化。已保留本机原文，请核对版本。');
      }
      draft.content = expected;
      draft.anchor = change.start;
      draft.focus = change.insertedEnd;
      draft.touched = nowMillis;
      draft.undoReview = change.undo ? null : change.inverse;
      draft.dirty = false;
    } else {
      draft.undoReview = null;
      draft.dirty = !draft.content.same(op.snapshot);
    }
    draft.revision = op.revision + 1;
    draft.working = !op.publishing || draft.dirty;
    draft.pending = null;
    preview = null;
    if (change != null) onRevision?.call();
    await flush();
  }

  Future<bool> _check(Pending op) async {
    final receipt = await shelf.receipt(op.key);
    if (receipt == null) return false;
    await _accept(op, receipt);
    return true;
  }

  Future<void> _submit(Pending op, {Publication? plan}) async {
    draft.pending = op;
    await flush();
    Json receipt;
    try {
      receipt = object(
        await shelf.api.call(
          op.publishing ? Endpoint.publish : Endpoint.save,
          params: {'documentId': draft.id},
          etag: versionTag(draft.id, op.revision),
          key: op.key,
          body: op.publishing
              ? {'confirmation': plan!.confirmation}
              : op.change?.request ??
                    {
                      'edit': 'save',
                      'kind': draft.kind,
                      'draft': op.snapshot.toJson(),
                    },
        ),
      );
    } on Problem catch (e) {
      if (e.uncertain) {
        try {
          if (await _check(op)) return;
        } catch (_) {
          // A verified receipt may have already settled the operation with
          // a conflict or local storage error. Preserve that diagnosis.
          if (draft.pending != op) rethrow;
        }
        throw Problem(
          op.publishing ? '发布结果暂时未知，请核对回执。' : '同步结果暂时未知，请核对回执。',
          code: 'UNKNOWN',
        );
      }
      if (e.status != 401 && e.code != 'STORAGE') {
        draft.pending = null;
        await flush();
      }
      rethrow;
    }
    await _accept(op, receipt);
  }

  Future<void> _save() async {
    if (frozen) throw const Problem('请先核实上一次操作。');
    if (conflict != null) throw const Problem('请先核对新版。');
    await flush();
    if (!shelf.connected) return;
    final prior = draft.pending;
    if (prior != null) {
      // Only an explicit save may retry the same immutable private write. A
      // public operation is never replayed by this method.
      if (!await _check(prior)) await _submit(prior);
      if (draft.dirty) throw const Problem('上次同步已核实。还有较新的本机修改，请再次同步。');
      return;
    }
    if (!draft.dirty) return;
    draft.content.validate(draft.kind);
    final queue = draft.content.photos
        .map((p) => p.pending)
        .whereType<String>()
        .toList();
    for (final id in queue) {
      await _upload(id);
    }
    if (draft.content.needsUpload) throw const Problem('仍有图片等待上传。');
    draft.content.validate(draft.kind);
    final op = Pending(newKey(), draft.revision, draft.content);
    await _submit(op);
  }

  Future<void> save() => _run(_save);

  Future<void> revise(ReviewEdit edit, int revision) => _run(() async {
    if (frozen ||
        draft.unsynced ||
        !shelf.connected ||
        conflict != null ||
        draft.revision != revision ||
        (!edit.undo && shelf.api.account?.review != true) ||
        (edit.undo && draft.undoReview != edit)) {
      throw const Problem('这份建议与当前稿件不符，请重新检查。');
    }
    edit.replace(draft.content.text);
    await _submit(Pending(newKey(), revision, draft.content, change: edit));
  });

  Future<void> retryReview() => _run(() async {
    final prior = draft.pending;
    if (prior == null ||
        prior.change == null ||
        prior.publishing ||
        !draft.content.same(prior.snapshot)) {
      throw const Problem.invalid();
    }
    if (!await _check(prior)) await _submit(prior);
  });

  Future<Publication> prepare() => _run(() async {
    if (!shelf.connected) throw const Problem('本机工作区不会公开内容。');
    if (draft.content.text.trim().isEmpty) throw const Problem('请先填写正文。');
    if (draft.kind == 'post' && draft.content.title.trim().isEmpty) {
      throw const Problem('请先填写标题。');
    }
    await _save();
    if (draft.unsynced) throw const Problem('你又写了新内容，请重新预览。');
    final data = object(
      await shelf.api.call(
        Endpoint.preview,
        params: {'documentId': draft.id},
        etag: draft.tag,
      ),
    );
    final next = Publication.read(data, shelf.site.origin, draft);
    preview = next;
    return next;
  });

  Future<void> confirm(Publication plan) => _run(() async {
    if (preview != plan ||
        draft.id != plan.id ||
        draft.revision != plan.revision ||
        draft.unsynced ||
        conflict != null ||
        frozen ||
        shelf.site.origin != plan.site ||
        plan.expires <= nowSeconds) {
      throw const Problem('内容或确认已失效，请重新预览。');
    }
    preview = null;
    await _submit(
      Pending(newKey(), draft.revision, draft.content, until: plan.expires),
      plan: plan,
    );
  });

  Future<bool> check() => _run(() async {
    final pending = draft.pending;
    if (pending == null) return true;
    if (await _check(pending)) return true;
    throw const Problem('站点暂无这次操作的回执，请稍后再核对。', code: 'NO_RECEIPT');
  });

  /// A new preview on the same version invalidates the previous confirmation
  /// for this device. An expired confirmation cannot be accepted on any device.
  Future<void> recheckPublication() => _run(() async {
    final pending = draft.pending;
    if (pending == null || !pending.publishing || await _check(pending)) return;
    if (pending.until > nowSeconds) throw const Problem('上次确认仍可能生效，稍后再核对。');
    final remote = await shelf.document(draft.id);
    if (await _check(pending)) return;
    if (remote['revision'] != pending.revision || remote['conflict'] == true) {
      conflict = remote;
    }
    draft.pending = null;
    await flush();
  });

  Future<void> close() async {
    if (!_active) return;
    await flush();
    _active = false;
    _timer?.cancel();
    onChange = null;
    onRevision = null;
  }
}
