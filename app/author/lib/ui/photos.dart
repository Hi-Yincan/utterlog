import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import '../model/shelf.dart';
import '../model/writer.dart';
import 'kit.dart';

class Picture extends StatefulWidget {
  const Picture(this.shelf, this.photo, {super.key, this.small = false});
  final Shelf shelf;
  final Photo photo;
  final bool small;
  @override
  State<Picture> createState() => _PictureState();
}

class _PictureState extends State<Picture> {
  late Future<Uint8List> data;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(Picture old) {
    super.didUpdateWidget(old);
    if (old.photo.url != widget.photo.url || widget.shelf != old.shelf) _load();
  }

  void _load() {
    data = widget.shelf.picture(widget.photo.url);
  }

  Widget _fallback(BuildContext ctx) {
    if (widget.small) {
      return Semantics(
        label: '无法预览照片',
        child: Icon(Icons.broken_image_outlined, color: ctx.quiet),
      );
    }
    return ColoredBox(
      color: ctx.ink.surfaceContainer,
      child: SingleChildScrollView(
        primary: false,
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.image_outlined, color: ctx.quiet),
            Text(
              widget.photo.alt.isEmpty ? '暂时无法显示图片' : widget.photo.alt,
              style: ctx.minor,
            ),
            TextButton(
              onPressed: () => setState(_load),
              child: const Text('重新载入'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Uint8List>(
    future: data,
    builder: (ctx, state) {
      if (state.connectionState != ConnectionState.done) {
        return const SizedBox(
          height: 60,
          child: Center(
            child: SizedBox.square(
              dimension: 19,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          ),
        );
      }
      if (!state.hasData) return _fallback(ctx);
      return Image.memory(
        state.requireData,
        fit: widget.small ? BoxFit.cover : BoxFit.contain,
        cacheWidth: widget.small ? 320 : 1440,
        width: double.infinity,
        semanticLabel: widget.photo.alt.isEmpty ? '图片' : widget.photo.alt,
        errorBuilder: (ctx, _, _) => _fallback(ctx),
      );
    },
  );
}

class PhotoManager extends StatefulWidget {
  const PhotoManager(this.writer, this.choose, {super.key});
  final Writer writer;
  final Future<void> Function() choose;
  @override
  State<PhotoManager> createState() => _PhotoManagerState();
}

class _PhotoManagerState extends State<PhotoManager> {
  Writer get w => widget.writer;
  List<Photo> get photos => w.draft.content.photos;
  bool busy = false;
  void _run(Future<void> Function() task) async {
    if (busy || w.busy) return;
    setState(() => busy = true);
    try {
      await attempt(context, task);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void _replace(List<Photo> list) {
    if (w.frozen) return;
    w.edit(w.draft.content.copy(photos: list));
    setState(() {});
  }

  void _shift(int i, int distance) {
    final next = List.of(photos);
    next.insert(i + distance, next.removeAt(i));
    _replace(next);
  }

  void _cover(int index) {
    _replace([
      for (int i = 0; i < photos.length; i++)
        photos[i].copy(cover: i == index && !photos[i].cover),
    ]);
  }

  Future<void> _label(int i) async {
    String value = photos[i].alt;
    final result = await panel<String>(
      context,
      '图片说明',
      (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextFormField(
            autofocus: true,
            initialValue: value,
            onChanged: (text) => value = text,
            maxLength: 300,
            style: const TextStyle(fontSize: 16),
            decoration: const InputDecoration(
              labelText: '替代文本',
              hintText: '简短描述画面',
            ),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, value.trim()),
            child: const Text('完成'),
          ),
        ],
      ),
    );
    if (mounted && result != null) {
      _replace(List.of(photos)..[i] = photos[i].copy(alt: result));
    }
  }

  Future<void> _library() async {
    final picked = await Navigator.of(context).push<Photo>(
      MaterialPageRoute(builder: (_) => MediaLibrary(w.shelf, pick: true)),
    );
    if (!mounted || picked == null) return;
    if (photos.any((p) => p.url == picked.url)) {
      throw const Problem('这张照片已在文稿中。');
    }
    _replace([...photos, picked]);
    await w.flush();
  }

  @override
  Widget build(BuildContext context) {
    final locked = w.busy || busy;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Bar(
              '图片 · ${photos.length}/20',
              leading: Tool(
                '返回写作',
                Icons.arrow_back,
                locked ? null : () => Navigator.pop(context),
              ),
            ),
            Expanded(
              child: ColumnPage([
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    FilledButton.icon(
                      onPressed: locked || photos.length >= 20
                          ? null
                          : () => _run(widget.choose),
                      icon: const Icon(Icons.add_photo_alternate_outlined),
                      label: const Text('选择照片'),
                    ),
                    if (w.shelf.connected)
                      OutlinedButton(
                        onPressed: locked || photos.length >= 20
                            ? null
                            : () => _run(_library),
                        child: const Text('媒体库'),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  '单张最多 16 MB。照片先在本机保存，手动同步时上传，站点会按方向转正并移除定位信息。',
                  style: context.minor,
                ),
                if (w.draft.kind == 'post')
                  Text('封面单独展示。其他照片按顺序出现在正文下方。', style: context.minor),
                if (locked) const LinearProgressIndicator(minHeight: 2),
                for (final (index, photo) in photos.indexed) ...[
                  const SizedBox(height: 18),
                  Material(
                    color: context.paper,
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxHeight: 240),
                            child: Picture(w.shelf, photo),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            '${index + 1} · ${photo.cover ? '封面 · ' : ''}${photo.pending == null ? '已上传' : w.uploads[photo.pending] ?? '仅本机'}',
                            style: context.minor,
                          ),
                          if (photo.alt.isNotEmpty) Text(photo.alt),
                          Wrap(
                            spacing: 2,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Tool(
                                '向前移动',
                                Icons.arrow_upward,
                                locked || index == 0
                                    ? null
                                    : () => _shift(index, -1),
                              ),
                              Tool(
                                '向后移动',
                                Icons.arrow_downward,
                                locked || index == photos.length - 1
                                    ? null
                                    : () => _shift(index, 1),
                              ),
                              if (w.draft.kind == 'post')
                                Tool(
                                  photo.cover ? '取消封面' : '设为封面',
                                  photo.cover ? Icons.star : Icons.star_border,
                                  locked ? null : () => _cover(index),
                                  active: photo.cover,
                                ),
                              Tool(
                                '填写图片说明',
                                Icons.edit_outlined,
                                locked ? null : () => _run(() => _label(index)),
                              ),
                              Tool(
                                '移除引用',
                                Icons.close,
                                locked
                                    ? null
                                    : () => _run(() => w.removePhoto(index)),
                              ),
                              if (photo.pending != null && w.shelf.connected)
                                TextButton(
                                  onPressed: locked
                                      ? null
                                      : () => _run(
                                          () => w.upload(photo.pending!),
                                        ),
                                  child: Text(
                                    w.uploads.containsKey(photo.pending)
                                        ? '重试上传'
                                        : '上传',
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ], width: 620),
            ),
          ],
        ),
      ),
    );
  }
}

class MediaLibrary extends StatefulWidget {
  const MediaLibrary(this.shelf, {super.key, this.pick = false});
  final Shelf shelf;
  final bool pick;
  @override
  State<MediaLibrary> createState() => _MediaState();
}

class _MediaState extends State<MediaLibrary> {
  int page = 0;
  bool loading = false, more = false;
  String? error;
  final rows = <Json>[];
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final data = object(
        await widget.shelf.api.call(
          Endpoint.media,
          query: {'page': '${page + 1}'},
        ),
      );
      if (!mounted) return;
      final next = objects(data['items']);
      for (final row in next) {
        string(row['title']);
        final url = string(row['url']);
        final origin = string(row['origin']);
        if (!(origin == 'author' && Photo(url).privateId != null ||
            origin == 'library' && url.startsWith('/uploads/'))) {
          throw const Problem.invalid();
        }
        for (final key in ['size', 'width', 'height']) {
          number(row[key]);
        }
      }
      more = flag(data['more']);
      final known = rows.map((r) => r['url']).toSet();
      rows.addAll(next.where((r) => known.add(r['url'])));
      page++;
    } catch (e) {
      error = explain(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void _inspect(Json row) {
    panel<void>(
      context,
      '图片详情',
      (ctx) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(ctx).height * .46,
            ),
            child: Picture(widget.shelf, Photo(row['url'], alt: row['title'])),
          ),
          const SizedBox(height: 14),
          Text(row['title'], style: ctx.titleFace(19)),
          const SizedBox(height: 6),
          Text(
            [
              row['origin'] == 'author' ? '本人工作区' : '站点图片',
              if (row['width'] > 0 && row['height'] > 0)
                '${row['width']} × ${row['height']}',
              byteText(row['size']),
            ].join(' · '),
            style: ctx.minor,
          ),
          const SizedBox(height: 16),
          OutlinedButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('返回媒体库'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Column(
        children: [
          Bar(
            '媒体库',
            leading: Tool(
              widget.pick ? '返回图片' : '返回站点',
              Icons.arrow_back,
              () => Navigator.pop(context),
            ),
          ),
          Expanded(
            child: ColumnPage([
              if (error != null) Caption(error!, bad: true, retry: _load),
              if (rows.isEmpty && !loading && error == null)
                PlaceholderPage(
                  '暂无可用图片',
                  widget.pick ? '可返回选择本机照片。' : '同步图片后可以在这里查看。',
                ),
              for (final row in rows)
                PaperRow(
                  leading: SizedBox.square(
                    dimension: 56,
                    child: Picture(
                      widget.shelf,
                      Photo(row['url']),
                      small: true,
                    ),
                  ),
                  onTap: () => widget.pick
                      ? Navigator.pop(context, Photo(row['url']))
                      : _inspect(row),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        row['title'],
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        '${row['origin'] == 'author' ? '本人工作区' : '站点图片'} · ${byteText(row['size'])}',
                        style: context.minor,
                      ),
                    ],
                  ),
                ),
              if (more && !loading)
                TextButton(onPressed: _load, child: const Text('加载更多')),
              if (loading) const LinearProgressIndicator(minHeight: 2),
            ]),
          ),
        ],
      ),
    ),
  );
}
