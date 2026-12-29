import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import '../model/writer.dart';
import 'kit.dart';

class Properties extends StatefulWidget {
  const Properties(this.writer, {super.key});
  final Writer writer;
  @override
  State<Properties> createState() => _PropertiesState();
}

class _PropertiesState extends State<Properties> {
  late final TextEditingController tags;
  final selected = <int>{};
  final categories = <int, String>{};
  String? error;
  bool loading = false;
  @override
  void initState() {
    super.initState();
    final content = widget.writer.draft.content;
    tags = TextEditingController(text: content.tags.join('，'));
    selected.addAll(content.categories);
    if (widget.writer.shelf.connected) _load();
  }

  @override
  void dispose() {
    tags.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final items = objects(
        await widget.writer.shelf.api.call(Endpoint.categories),
      );
      for (final item in items) {
        categories[number(item['id'])] = string(item['name']);
      }
    } catch (e) {
      error = explain(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void _done() => attempt(context, () async {
    if (!tags.value.composing.isCollapsed) throw const Problem('请先完成当前输入。');
    final names = tags.text
        .split(RegExp('[,，]'))
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toSet()
        .toList();
    final draft = widget.writer.draft;
    final value = draft.content.copy(
      tags: names,
      categories: selected.toList(),
    );
    value.validate('post');
    if (!draft.content.same(value)) widget.writer.edit(value);
    await widget.writer.flush();
    if (mounted) Navigator.pop(context);
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Column(
        children: [
          Bar(
            '分类与标签',
            leading: Tool('取消分类修改', Icons.close, () => Navigator.pop(context)),
            tools: [TextButton(onPressed: _done, child: const Text('完成'))],
          ),
          Expanded(
            child: ColumnPage([
              const GroupTitle('标签'),
              Semantics(
                label: '文章标签',
                child: TextField(
                  controller: tags,
                  maxLines: null,
                  style: const TextStyle(fontSize: 16),
                  decoration: const InputDecoration(hintText: '随笔，旅行'),
                ),
              ),
              const SizedBox(height: 8),
              Text('多个标签用逗号分开。', style: context.minor),
              const GroupTitle('分类'),
              if (loading) const LinearProgressIndicator(minHeight: 2),
              if (error != null) Caption(error!, bad: true, retry: _load),
              if (!loading && categories.isEmpty)
                Text(
                  widget.writer.shelf.connected ? '没有可选分类。' : '导入站点后可选择分类。',
                  style: context.minor,
                ),
              for (final id in {...categories.keys, ...selected})
                Material(
                  color: context.paper,
                  child: CheckboxListTile(
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(categories[id] ?? '已选分类 #$id'),
                    value: selected.contains(id),
                    onChanged: (v) => setState(() {
                      if (v == true) {
                        selected.add(id);
                      } else {
                        selected.remove(id);
                      }
                    }),
                  ),
                ),
            ], width: 640),
          ),
        ],
      ),
    ),
  );
}

class Comparison extends StatelessWidget {
  const Comparison(this.current, this.conflict, {super.key});
  final Draft current;
  final Json conflict;
  @override
  Widget build(BuildContext context) {
    final source = conflict['source'];
    final raw = conflict['conflict'] == true
        ? (source == null ? null : source['draft'])
        : conflict['draft'];
    final remote = raw == null ? null : Content.read(object(raw));
    int line = 0;
    if (remote != null) {
      final a = current.content.text.split('\n');
      final b = remote.text.split('\n');
      while (line < a.length && line < b.length && a[line] == b[line]) {
        line++;
      }
      if (line == a.length && line == b.length) line = -1;
    }
    Widget note(String label, Content text) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GroupTitle(label),
        if (text.title.isNotEmpty)
          Text(text.title, style: context.titleFace(19)),
        Text(
          '${text.text.characters.length} 个字符 · ${text.photos.length} 张图',
          style: context.minor,
        ),
        const SizedBox(height: 8),
        SelectableText(
          text.exportMarkdown(),
          style: const TextStyle(fontSize: 16, height: 1.7),
        ),
      ],
    );
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Bar(
              '核对修改',
              leading: Tool(
                '返回写作',
                Icons.arrow_back,
                () => Navigator.pop(context),
              ),
            ),
            Expanded(
              child: ColumnPage([
                if (remote == null)
                  const Caption('原文无法在此读取，可先另存副本，再到完整后台处理。', bad: true)
                else
                  Caption(
                    line == -1 ? '正文一致，请核对标题和附图。' : '正文第一处不同在第 ${line + 1} 行。',
                  ),
                note('本机', current.content),
                if (remote != null)
                  note(conflict['conflict'] == true ? '当前原文' : '站点副本', remote),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('另存本机草稿'),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('稍后处理'),
                ),
              ]),
            ),
          ],
        ),
      ),
    );
  }
}
