import 'package:material_ui/material_ui.dart';

import '../api/transport.dart';
import '../model/draft.dart';
import '../model/writer.dart';
import 'kit.dart';
import 'photos.dart';

class Reader extends StatefulWidget {
  const Reader(this.writer, this.plan, {super.key});
  final Writer writer;
  final Publication? plan;
  @override
  State<Reader> createState() => _ReaderState();
}

class _ReaderState extends State<Reader> {
  Writer get writer => widget.writer;
  Draft get draft => writer.draft;
  Publication? get plan => widget.plan;
  late final List<Json> blocks;
  final lookup = <String, int>{};
  bool submitting = false;
  int origin = 0;
  @override
  void initState() {
    super.initState();
    blocks =
        plan?.blocks ??
        [
          for (final paragraph in draft.content.text.split('\n\n'))
            {
              'kind': 'text',
              'spans': [
                {'text': paragraph, 'marks': 0},
              ],
            },
          for (final photo in draft.content.photos.where((p) => !p.cover))
            {'kind': 'image', 'url': photo.url, 'alt': photo.alt, 'spans': []},
        ];
    for (final (i, block) in blocks.indexed) {
      for (final part in [block, ...objects(block['spans'])]) {
        final id = part['anchor'];
        if (id is String) lookup.putIfAbsent(id, () => i + 1);
      }
    }
  }

  Future<void> _confirm() async {
    final value = plan;
    if (value == null || submitting || value.blocks == null) return;
    final yes = await confirmAction(
      context,
      '确认${value.action}',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '${writer.shelf.site.host} · 公开可见',
            style: TextStyle(fontSize: 15, color: context.ink.primary),
          ),
          const SizedBox(height: 10),
          Text(value.title, style: context.titleFace(21)),
          const SizedBox(height: 10),
          if (value.cover != null)
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 135),
              child: Picture(writer.shelf, Photo(value.cover!, alt: '封面')),
            ),
          Text(
            '${kindLabel(draft.kind)} · 第 ${value.revision} 版 · ${value.photos} 张图片',
            style: context.minor,
          ),
          if (value.effect == 'replace') ...[
            const SizedBox(height: 12),
            const Text('确认后读者将看到这次修改。'),
            if (value.before != null) Text(value.before!, style: context.minor),
          ],
        ],
      ),
      value.effect == 'replace' ? '确认替换原文' : '确认公开发布',
    );
    if (!yes || !mounted) return;
    setState(() => submitting = true);
    try {
      await writer.confirm(value);
    } catch (e) {
      if (mounted) toast(context, explain(e));
    } finally {
      if (mounted) {
        setState(() => submitting = false);
        Navigator.of(context).pop();
      }
    }
  }

  Widget _text(Json block) {
    final kind = block['kind'];
    final spans = <InlineSpan>[];
    for (final run in objects(block['spans'])) {
      final marks = number(run['marks']);
      final value = string(run['text']);
      final target = lookup[run['target']];
      if (target != null) {
        final back = string(run['target']).contains('fnref-');
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: TextButton(
              onPressed: () => setState(() => origin = target),
              child: Semantics(
                label: back ? '返回正文' : '跳到脚注 $value',
                child: Text(value),
              ),
            ),
          ),
        );
      } else {
        spans.add(
          TextSpan(
            text: value,
            style: TextStyle(
              fontWeight: marks & 1 != 0 ? FontWeight.w700 : null,
              fontStyle: marks & 2 != 0 ? FontStyle.italic : null,
              fontFamily: marks & 4 != 0 ? 'monospace' : null,
              backgroundColor: marks & 16 != 0
                  ? context.ink.primaryContainer
                  : marks & 4 != 0
                  ? context.ink.surfaceContainer
                  : null,
              decoration: marks & 8 != 0 ? TextDecoration.lineThrough : null,
              color: marks & 32 != 0 ? context.ink.primary : null,
            ),
          ),
        );
      }
    }
    final style = switch (kind) {
      'heading' => context.titleFace(switch (block['level']) {
        1 => 26,
        2 => 23,
        _ => 19,
      }),
      'code' => const TextStyle(
        fontSize: 15,
        height: 1.6,
        fontFamily: 'monospace',
      ),
      'quote' => TextStyle(fontSize: 17, height: 1.8, color: context.quiet),
      _ => const TextStyle(fontSize: 17, height: 1.82),
    };
    final text = Text.rich(TextSpan(children: spans), style: style);
    return switch (kind) {
      'heading' => Semantics(
        header: true,
        child: Padding(padding: const EdgeInsets.only(top: 12), child: text),
      ),
      'quote' => Container(
        decoration: BoxDecoration(
          border: Border(
            left: BorderSide(width: 3, color: context.ink.primary),
          ),
        ),
        padding: const EdgeInsets.only(left: 14),
        child: text,
      ),
      'list' => Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('•  ', style: style),
          Expanded(child: text),
        ],
      ),
      'code' => ColoredBox(
        color: context.ink.surfaceContainer,
        child: Padding(padding: const EdgeInsets.all(14), child: text),
      ),
      'row' => Container(
        padding: const EdgeInsets.symmetric(vertical: 6),
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: context.rule)),
        ),
        child: text,
      ),
      _ => text,
    };
  }

  Widget _element(int i) {
    if (i == 0) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (plan?.blocks == null)
            const Caption('本机文本校阅，保留 Markdown 原文。未发起发布。'),
          const SizedBox(height: 22),
          if (draft.content.title.isNotEmpty)
            Text(draft.content.title, style: context.titleFace(29)),
          if (plan != null)
            Text('${writer.shelf.site.host} · 公开预览', style: context.minor),
          if (draft.content.cover != null) ...[
            const SizedBox(height: 18),
            Picture(
              writer.shelf,
              draft.content.photos.firstWhere((photo) => photo.cover),
            ),
          ],
          const SizedBox(height: 18),
        ],
      );
    }
    final block = blocks[i - 1];
    final child = switch (block['kind']) {
      'line' => const Divider(),
      'image' => Picture(
        writer.shelf,
        Photo(string(block['url']), alt: block['alt'] as String? ?? ''),
      ),
      'embed' => Text('外部内容仅在原文加载', style: context.minor),
      _ => _text(block),
    };
    return Padding(
      padding: EdgeInsets.only(bottom: block['kind'] == 'row' ? 2 : 18),
      child: child,
    );
  }

  Widget _block(int i) => Align(
    alignment: Alignment.topCenter,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 706),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 22),
        child: SizedBox(width: double.infinity, child: _element(i)),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final center = ValueKey('start-$origin');
    return PopScope(
      canPop: !submitting,
      child: Scaffold(
        backgroundColor: context.paper,
        body: SafeArea(
          child: Column(
            children: [
              Bar(
                '预览',
                leading: Tool(
                  '返回写作',
                  Icons.arrow_back,
                  submitting ? null : () => Navigator.pop(context),
                ),
                tools: [
                  if (origin != 0)
                    Tool(
                      '回到开头',
                      Icons.vertical_align_top,
                      () => setState(() => origin = 0),
                    ),
                  if (plan?.blocks != null)
                    TextButton(
                      onPressed: submitting ? null : _confirm,
                      child: Text(plan!.effect == 'replace' ? '替换' : '发布'),
                    ),
                ],
              ),
              if (submitting) const LinearProgressIndicator(minHeight: 2),
              // Center the selected footnote while retaining lazy layout on either
              // side. A long article does not require building all its paragraphs.
              Expanded(
                child: CustomScrollView(
                  key: ValueKey(origin),
                  center: center,
                  slivers: [
                    if (origin > 0)
                      SliverList.builder(
                        itemCount: origin,
                        itemBuilder: (_, i) => _block(origin - 1 - i),
                      ),
                    SliverList.builder(
                      key: center,
                      itemCount: blocks.length + 1 - origin,
                      itemBuilder: (_, i) => _block(origin + i),
                    ),
                    const SliverToBoxAdapter(child: SizedBox(height: 42)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
