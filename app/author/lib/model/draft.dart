import 'dart:convert';

import 'package:uuid/uuid.dart';

import '../api/transport.dart';
import 'edit.dart';

String newKey() => const Uuid().v4();
int get nowMillis => DateTime.now().millisecondsSinceEpoch;
String clipText(String text, int count) =>
    String.fromCharCodes(text.runes.take(count));
String kindOf(Object? kind) {
  if (kind != 'post' && kind != 'moment') throw const Problem.invalid();
  return kind as String;
}

String kindLabel(String kind) => kind == 'post' ? '文章' : '说说';

class Photo {
  const Photo(this.url, {this.alt = '', this.cover = false});
  factory Photo.read(Json data) => Photo(
    string(data['url']),
    alt: string(data['alt']),
    cover: flag(data['cover']),
  );
  final String url;
  final String alt;
  final bool cover;
  String? get pending =>
      url.startsWith('local:') ? idOf(url.substring(6)) : null;
  String? get privateId {
    const root = '/api/v1/pictures/';
    return url.startsWith(root) ? idOf(url.substring(root.length)) : null;
  }

  Photo copy({String? url, String? alt, bool? cover}) =>
      Photo(url ?? this.url, alt: alt ?? this.alt, cover: cover ?? this.cover);
  Json toJson() => {'url': url, 'alt': alt, 'cover': cover};
}

class Content {
  const Content({
    this.title = '',
    this.text = '',
    this.tags = const [],
    this.categories = const [],
    this.photos = const [],
  });
  factory Content.read(Json data) => Content(
    title: string(data['title']),
    text: string(data['content']),
    tags: List<String>.unmodifiable((data['tags'] as List).map(string)),
    categories: List<int>.unmodifiable(
      (data['categoryIds'] as List).map((i) => number(i, minimum: 1)),
    ),
    photos: List.unmodifiable(objects(data['images']).map(Photo.read)),
  );
  final String title;
  final String text;
  final List<String> tags;
  final List<int> categories;
  final List<Photo> photos;
  bool get any =>
      title.isNotEmpty ||
      text.isNotEmpty ||
      photos.isNotEmpty ||
      tags.isNotEmpty ||
      categories.isNotEmpty;
  bool get needsUpload => photos.any((p) => p.pending != null);
  String get summary =>
      title.trim().isNotEmpty ? title.trim() : clipText(text.trim(), 64);
  String? get cover => photos.where((photo) => photo.cover).firstOrNull?.url;

  Content copy({
    String? title,
    String? text,
    List<String>? tags,
    List<int>? categories,
    List<Photo>? photos,
  }) => Content(
    title: title ?? this.title,
    text: text ?? this.text,
    tags: tags == null ? this.tags : List.unmodifiable(tags),
    categories: categories == null
        ? this.categories
        : List.unmodifiable(categories),
    photos: photos == null ? this.photos : List.unmodifiable(photos),
  );
  Json toJson() => {
    'title': title,
    'content': text,
    'tags': tags,
    'categoryIds': categories,
    'images': photos.map((p) => p.toJson()).toList(),
  };
  bool same(Content other) =>
      identical(this, other) ||
      jsonEncode(toJson()) == jsonEncode(other.toJson());
  void validate(String kind) {
    if (title.length > 200 || text.length > 400000) {
      throw const Problem('标题最多 200 个字符，正文最多 40 万个字符。');
    }
    if (tags.length > 32 ||
        categories.length > 32 ||
        tags.any((tag) => tag.trim().isEmpty || tag.length > 100)) {
      throw const Problem('分类和标签各限 32 项，每个标签最多 100 个字符。');
    }
    if (photos.length > 20 || photos.any((p) => p.alt.length > 300)) {
      throw const Problem('最多添加 20 张照片，每条描述最多 300 个字符。');
    }
    if (photos.where((p) => p.cover).length > 1) {
      throw const Problem('只能设置一张封面。');
    }
    if (kind == 'moment' &&
        (title.isNotEmpty ||
            tags.isNotEmpty ||
            categories.isNotEmpty ||
            cover != null)) {
      throw const Problem('说说只包含正文和图片。');
    }
  }

  String exportMarkdown() => [
    if (title.trim().isNotEmpty) '# $title',
    text,
    for (final p in photos.where((p) => p.pending == null))
      '![${p.alt.replaceAll(']', r'\]')}](${p.url.replaceAll(')', '%29')})',
    if (needsUpload) '> 另有未上传的本机照片，未包含在此文本中。',
  ].where((v) => v.isNotEmpty).join('\n\n');
}

/// A document can have local edits newer than an in-flight save. Keep the
/// immutable operation snapshot until its receipt is known.
class Pending {
  const Pending(
    this.key,
    this.revision,
    this.snapshot, {
    this.until = 0,
    this.change,
  });
  factory Pending.read(Json data) => Pending(
    idOf(data['key']),
    number(data['revision']),
    Content.read(object(data['snapshot'])),
    until: number(data['until']),
    change: data['change'] == null
        ? null
        : ReviewEdit.read(object(data['change'])),
  );
  final String key;
  final int revision;
  final Content snapshot;
  final int until;
  final ReviewEdit? change;
  String get action => change?.action ?? (publishing ? 'publish' : 'save');
  bool get publishing => until != 0;
  Json toJson() => {
    'key': key,
    'revision': revision,
    'snapshot': snapshot.toJson(),
    'until': until,
    if (change != null) 'change': change!.toJson(),
  };
}

class Draft {
  Draft({
    required this.id,
    required this.kind,
    required this.content,
    required this.touched,
    this.revision = 0,
    this.dirty = true,
    this.working = true,
    this.url,
    this.sourceId,
    this.pending,
    this.undoReview,
    this.anchor = 0,
    this.focus = 0,
    this.scroll = 0,
  });
  factory Draft.fresh(String kind) => Draft(
    id: newKey(),
    kind: kindOf(kind),
    content: const Content(),
    touched: nowMillis,
  );
  factory Draft.read(Json data) => Draft(
    id: idOf(data['id']),
    kind: kindOf(data['kind']),
    content: Content.read(object(data['content'])),
    touched: number(data['touched']),
    revision: number(data['revision']),
    dirty: flag(data['dirty']),
    working: flag(data['working']),
    url: data['url'] as String?,
    sourceId: data['sourceId'] as int?,
    anchor: number(data['anchor']),
    focus: number(data['focus']),
    scroll: (data['scroll'] as num).toDouble(),
    undoReview: data['undoReview'] == null
        ? null
        : ReviewEdit.read(object(data['undoReview'])),
    pending: data['pending'] == null
        ? null
        : Pending.read(object(data['pending'])),
  );
  factory Draft.remote(Json row) {
    final source = row['source'] == null ? null : object(row['source']);
    return Draft(
      id: idOf(row['documentId']),
      kind: kindOf(row['kind']),
      content: Content.read(object(row['draft'])),
      touched: number(row['updatedAt']) * 1000,
      revision: number(row['revision'], minimum: 1),
      dirty: false,
      working: flag(row['changed']),
      url: source?['url'] as String?,
      sourceId: source?['id'] as int?,
    );
  }
  final String id;
  final String kind;
  Content content;
  int touched;
  int revision;
  bool dirty;
  bool working;
  String? url;
  int? sourceId;
  Pending? pending;
  ReviewEdit? undoReview;
  int anchor;
  int focus;
  double scroll;
  bool get unsynced => dirty || pending != null;
  String get label => content.summary.isNotEmpty
      ? content.summary
      : kind == 'post'
      ? '未命名文章'
      : '未完成的说说';
  String get tag => versionTag(id, revision);
  String get file => 'draft_$id';
  Draft fork() => Draft(
    id: newKey(),
    kind: kind,
    content: content,
    touched: nowMillis,
    anchor: anchor,
    focus: focus,
    scroll: scroll,
  );
  Json toJson() => {
    'id': id,
    'kind': kind,
    'content': content.toJson(),
    'touched': touched,
    'revision': revision,
    'dirty': dirty,
    'working': working,
    'url': url,
    'sourceId': sourceId,
    'pending': pending?.toJson(),
    if (undoReview != null) 'undoReview': undoReview!.toJson(),
    'anchor': anchor,
    'focus': focus,
    'scroll': scroll,
  };
}

String versionTag(String id, int revision) =>
    revision == 0 ? '*' : '"$id.r$revision"';

class LibraryItem {
  const LibraryItem(
    this.id,
    this.sourceId,
    this.kind,
    this.title,
    this.excerpt,
    this.updated,
    this.url,
    this.changed, {
    this.local = false,
  });
  factory LibraryItem.fromDraft(Draft d) => LibraryItem(
    d.id,
    d.sourceId,
    d.kind,
    d.content.title,
    clipText(d.content.text, 120),
    d.touched,
    d.url,
    d.working || d.unsynced,
    local: d.unsynced,
  );
  factory LibraryItem.read(Json data) => LibraryItem(
    data['documentId'] == null ? null : idOf(data['documentId']),
    data['sourceId'] as int?,
    kindOf(data['kind']),
    string(data['title']),
    string(data['excerpt']),
    number(data['updatedAt']) * 1000,
    data['url'] as String?,
    flag(data['changed']),
  );
  final String? id;
  final int? sourceId;
  final String kind;
  final String title;
  final String excerpt;
  final int updated;
  final String? url;
  final bool changed;
  final bool local;
  String get label => title.isNotEmpty
      ? title
      : excerpt.isNotEmpty
      ? clipText(excerpt.trim(), 60)
      : '未命名${kindLabel(kind)}';
  String get signature => id ?? '$kind/$sourceId';
}

class Publication {
  Publication._(
    this.id,
    this.revision,
    this.confirmation,
    this.expires,
    this.effect,
    this.title,
    this.site,
    this.photos,
    this.cover,
    this.before,
    this.blocks,
  );
  factory Publication.read(Json data, String origin, Draft d) {
    final id = idOf(data['documentId']);
    final revision = number(data['revision'], minimum: 1);
    final title = d.kind == 'post'
        ? d.content.title
        : clipText(d.content.text.trim(), 72);
    if (string(data['site']) != origin ||
        d.id != id ||
        revision != d.revision ||
        d.dirty ||
        d.pending != null ||
        data['kind'] != d.kind ||
        data['visibility'] != 'public' ||
        !['replace', 'publish'].contains(data['effect']) ||
        data['title'] != title ||
        data['cover'] != d.content.cover) {
      throw const Problem('内容、站点或版本已经改变，请重新预览。');
    }
    return Publication._(
      id,
      revision,
      idOf(data['confirmation']),
      number(data['expiresAt']),
      string(data['effect']),
      title,
      origin,
      number(data['photos']),
      data['cover'] as String?,
      data['priorUrl'] as String?,
      data['reader'] == null ? null : objects(data['reader']),
    );
  }
  final String id;
  final int revision;
  final String confirmation;
  final int expires;
  final String effect;
  final String title;
  final String site;
  final int photos;
  final String? cover;
  final String? before;
  final List<Json>? blocks;
  String get action => effect == 'replace' ? '替换原文' : '公开发布';
}
