import 'dart:typed_data';

import '../api/endpoints.dart';
import '../api/session.dart';
import '../api/transport.dart';
import '../storage/archive.dart';
import 'draft.dart';
import 'reports.dart';

class Shelf {
  Shelf(this.archive, this.session) : _site = session?.account?.site;
  final Uri? _site;
  final Archive archive;
  final Session? session;
  final drafts = <String, Draft>{};
  final _unreadable = <String>{};
  int get unreadable => _unreadable.length;
  bool get connected => session != null;
  Session get api => session ?? (throw const Problem('当前是本机工作区。'));
  Uri get site => _site ?? (throw const Problem.expired());
  late final reports = SiteReports(archive, api);
  bool _closed = false;

  Future<void> restore() async {
    if (connected) await reports.restore();
    for (final key in await archive.names('draft_')) {
      try {
        final d = Draft.read(object(await archive.load(key)));
        if (d.file != key) throw const Problem.invalid();
        drafts[d.id] = d;
      } catch (_) {
        _unreadable.add(key);
      }
    }
  }

  Iterable<Draft> get visible => drafts.values.where(
    (d) => d.revision > 0 || d.content.any || d.pending != null,
  );
  Future<void> persist(Draft draft) async {
    if (_closed || _unreadable.contains(draft.file)) {
      throw const Problem('本机副本无法读取，已停止覆盖。', code: 'STORAGE');
    }
    drafts[draft.id] = draft;
    if (draft.revision == 0 && !draft.content.any && draft.pending == null) {
      await archive.discard(draft.file);
    } else {
      await archive.save(draft.file, draft.toJson());
    }
  }

  List<LibraryItem> merge(
    List<LibraryItem> remote, {
    String? kind,
    String? status,
    String search = '',
    bool offline = false,
    String? editing,
  }) {
    // The server page may predate the active editor's last confirmed save.
    // Only that draft and pending changes take priority over a live page.
    final overlays = visible.where((d) => d.unsynced || d.id == editing);
    final ids = overlays.map((d) => d.id).toSet();
    final query = search.trim().toLowerCase();
    final rows = <String, LibraryItem>{};
    for (final row in remote) {
      if (!ids.contains(row.id)) {
        rows[row.signature] = row;
      } else if (status == 'published') {
        // Never show unpublished edits under the title of a public original.
        final draft = drafts[row.id]!;
        if (!draft.unsynced && !draft.working) continue;
        rows[row.signature] = LibraryItem(
          row.id,
          row.sourceId,
          row.kind,
          row.title,
          row.excerpt,
          row.updated,
          row.url,
          true,
          local: draft.unsynced,
        );
      }
    }
    for (final d in offline ? visible : overlays) {
      if (status == 'published' &&
          (d.id != editing || d.unsynced || d.working || d.url == null)) {
        continue;
      }
      if (status == 'draft' && !d.working && !d.unsynced && d.url != null) {
        continue;
      }
      if (kind != null && d.kind != kind) continue;
      if (query.isNotEmpty &&
          !d.content.text.toLowerCase().contains(query) &&
          !d.content.title.toLowerCase().contains(query)) {
        continue;
      }
      rows[d.id] = LibraryItem.fromDraft(d);
    }
    return rows.values.toList()..sort((a, b) => b.updated.compareTo(a.updated));
  }

  Future<Json> document(String id) async {
    final data = object(
      await api.call(Endpoint.document, params: {'documentId': idOf(id)}),
    );
    if (data['documentId'] != id) throw const Problem.invalid();
    return data;
  }

  Future<Json?> receipt(String key) async {
    final data = object(
      await api.call(Endpoint.receipt, params: {'key': idOf(key)}),
    );
    if (data['state'] == 'unknown') return null;
    if (data['state'] != 'committed') throw const Problem.invalid();
    final receipt = object(data['receipt']);
    if (receipt['operationKey'] != key) throw const Problem.invalid();
    return receipt;
  }

  /// Linking a legacy source creates only an idempotent working copy. The
  /// server always returns the original document id in case of another opener.
  Future<String> _link(LibraryItem item) async {
    final key = newKey();
    final source = item.sourceId;
    if (source == null) throw const Problem.invalid();
    final response = object(
      await api.call(
        Endpoint.save,
        params: {'documentId': newKey()},
        body: {'edit': 'open', 'kind': item.kind, 'sourceId': source},
        etag: '*',
        key: key,
      ),
    );
    if (response['action'] != 'open' || response['operationKey'] != key) {
      throw const Problem.invalid();
    }
    return idOf(response['documentId']);
  }

  Future<({Draft draft, Json? conflict, bool cached})> open(
    LibraryItem item,
  ) async {
    final id = item.id ?? await _link(item);
    final local = drafts[id];
    if (local != null && (local.unsynced || !connected)) {
      return (draft: local, conflict: null, cached: !connected);
    }
    Json remote;
    try {
      remote = await document(id);
    } on Problem catch (e) {
      if (local == null || !e.uncertain) rethrow;
      return (draft: local, conflict: null, cached: true);
    }
    if (remote['kind'] != item.kind) throw const Problem.invalid();
    // A focus or a late response must never replace a newer local edit.
    final latest = drafts[id];
    if (latest != null &&
        (latest.unsynced || latest.revision > number(remote['revision']))) {
      return (draft: latest, conflict: null, cached: false);
    }
    final next = Draft.remote(remote)
      ..focus = latest?.focus ?? 0
      ..anchor = latest?.anchor ?? 0
      ..scroll = latest?.scroll ?? 0;
    if (latest != null &&
        latest.revision == next.revision &&
        latest.undoReview?.id == remote['undoProposalId'] &&
        latest.content.same(next.content)) {
      next.undoReview = latest.undoReview;
    }
    await persist(next);
    return (
      draft: next,
      conflict: flag(remote['conflict']) ? remote : null,
      cached: false,
    );
  }

  /// Saving the fork precedes replacing the original. It stays safe even if
  /// the device runs out of storage between these two writes.
  Future<Draft> fork(Draft previous, Json conflict) async {
    if (previous.pending?.publishing == true ||
        previous.pending?.change != null) {
      throw const Problem('请先核对上次操作。');
    }
    final fresh = previous.fork();
    final newer = Draft.remote(conflict);
    if (newer.id != previous.id || newer.kind != previous.kind) {
      throw const Problem.invalid();
    }
    await persist(fresh);
    await persist(newer);
    return fresh;
  }

  Future<Uint8List> picture(String url) async {
    final p = Photo(url);
    if (p.pending != null) {
      final bytes = await archive.read('photo_${p.pending}');
      if (bytes == null) throw const Problem('找不到本机照片，请重新选择。');
      return bytes;
    }
    if (p.privateId != null) {
      return await api.call(Endpoint.image, params: {'id': p.privateId!})
          as Uint8List;
    }
    if (url.startsWith('/uploads/')) {
      return api.transport.uploadAsset(site, url);
    }
    throw const Problem('在原文查看图片。');
  }

  Future<void> removeUnused(String id) async {
    if (_unreadable.isNotEmpty ||
        drafts.values.any(
          (d) => d.content.photos.any((p) => p.pending == id),
        )) {
      return;
    }
    await archive.discard('photo_${idOf(id)}');
  }

  Uri? original(String? path) {
    if (path == null ||
        path.isEmpty ||
        !connected ||
        path.contains(r'\') ||
        RegExp(r'[\x00-\x20]').hasMatch(path)) {
      return null;
    }
    final uri = Uri.tryParse(path);
    if (uri == null ||
        uri.userInfo.isNotEmpty ||
        uri.hasAuthority && !uri.hasScheme) {
      return null;
    }
    final result = site.resolveUri(uri);
    if (result.scheme != site.scheme ||
        result.host != site.host ||
        result.port != site.port) {
      return null;
    }
    return result;
  }

  Future<Draft> importLocal(Shelf local, Draft source) async {
    if (!connected || local.connected || local.drafts[source.id] != source) {
      throw const Problem.invalid();
    }
    final fresh = source.fork();
    final photos = <Photo>[];
    final keys = <String>[];
    try {
      for (final item in source.content.photos) {
        if (item.pending == null) throw const Problem('请从原账号取回照片。');
        final id = newKey();
        await archive.put('photo_$id', await local.picture(item.url));
        keys.add(id);
        photos.add(item.copy(url: 'local:$id'));
      }
      fresh.content = fresh.content.copy(photos: photos);
      await persist(fresh);
      return fresh;
    } catch (_) {
      drafts.remove(fresh.id);
      for (final id in keys) {
        await removeUnused(id);
      }
      rethrow;
    }
  }

  Future<void> close() async {
    _closed = true;
    if (connected) reports.close();
    await archive.close();
    drafts.clear();
    session?.close();
  }
}
