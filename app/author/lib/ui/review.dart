import 'package:material_ui/material_ui.dart';

import '../api/transport.dart';
import '../model/review.dart';
import '../model/writer.dart';
import 'kit.dart';

/// Deliberately distinct from preview and publishing. Suggestions come back
/// as plain text and an explicit decision only affects the working copy.
class ReviewPage extends StatefulWidget {
  const ReviewPage(this.writer, this.selection, {super.key});
  final Writer writer;
  final TextSelection selection;
  @override
  State<ReviewPage> createState() => _ReviewPageState();
}

class _ReviewPageState extends State<ReviewPage> {
  late final proof = Proofreader(widget.writer);
  final scroll = ScrollController();
  Review? current;
  final checked = <int>{};
  bool obsolete = false;
  String? progress, stoppable, problem, info;
  String? selection, selectionHint;
  int epoch = 0;

  @override
  void initState() {
    super.initState();
    final range = widget.selection;
    try {
      selection = selectedText(
        widget.writer.draft.content.text,
        range.start,
        range.end,
      );
    } on Problem catch (e) {
      selectionHint = e.message;
    }
  }

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  void _top() {
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  Future<void> _act(
    String label,
    Future<Review?> Function(ReviewProgress notify) task, {
    String? success,
    bool canStop = false,
  }) async {
    final id = ++epoch;
    setState(() {
      progress = label;
      stoppable = problem = info = null;
    });
    _top();
    try {
      final next = await task((runId, label) {
        if (!mounted || epoch != id) return;
        setState(() {
          progress = label;
          if (canStop) stoppable = runId;
        });
      });
      if (!mounted || epoch != id) return;
      if (success != null) {
        Navigator.pop(context, success);
        return;
      }
      if (next?.change?.id != current?.change?.id || next?.selectable != true) {
        checked.clear();
      }
      current = next;
      obsolete = false;
      if (next == null) info = '没有找到这篇稿件的校稿记录。';
    } catch (e) {
      if (!mounted || epoch != id) return;
      if (widget.writer.conflict != null ||
          widget.writer.draft.pending != null ||
          widget.writer.local == LocalState.failed) {
        Navigator.pop(context, explain(e));
        return;
      }
      if (e is Problem && const {404, 409, 410, 412}.contains(e.status)) {
        obsolete = true;
      }
      problem = explain(e);
    } finally {
      if (mounted && epoch == id) {
        setState(() {
          progress = stoppable = null;
        });
      }
    }
  }

  void _start() {
    final range = widget.selection;
    _act(
      proof.synced ? '正在提交选段' : '正在同步私有草稿',
      (notify) => proof.start(range.start, range.end, progress: notify),
      canStop: true,
    );
  }

  void _stop(String id) => _act('正在停止检查', (_) => proof.stop(id));

  void _edit(Review? ready) =>
      _act(ready == null ? '正在撤销校稿' : '正在核实修改', (_) async {
        if (ready == null) {
          await proof.undo();
        } else {
          await proof.apply(ready);
        }
        return null;
      }, success: ready == null ? '已恢复原句' : '选段已替换');

  List<Widget> _begin(BuildContext context) {
    final undo = widget.writer.draft.undoReview;
    return [
      if (undo != null) ...[
        const GroupTitle('上次修改'),
        Text(undo.before, style: context.minor),
        const SizedBox(height: 8),
        Text('恢复为「${undo.after}」'),
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: () => _edit(null),
          child: const Text('撤销上次校稿'),
        ),
      ],
      if (proof.enabled) ...[
        if (proof.synced)
          TextButton(
            onPressed: () => _act('正在查找校稿记录', (_) => proof.latest()),
            child: const Text('查看上次校稿'),
          ),
        GroupTitle(
          selection == null
              ? '正文选段'
              : '${selection == widget.writer.draft.content.text ? '全文' : '选区'} · ${selection!.runes.length} 字符',
        ),
        if (selection == null)
          Text(selectionHint!, style: context.minor)
        else ...[
          Text(selection!, style: const TextStyle(fontSize: 17, height: 1.7)),
          const SizedBox(height: 18),
          Text(
            proof.synced
                ? '仅用站内规则检查选段，不调用外部模型。'
                : '先将整份私有草稿和图片同步到本站，再用站内规则检查选段。不调用外部模型。',
            style: context.minor,
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: _start,
            child: Text(proof.synced ? '检查选段' : '同步并检查'),
          ),
        ],
      ],
    ];
  }

  Widget _item(ReviewChange change, int i) {
    final chosen = checked.contains(i);
    return CheckboxListTile(
      key: ValueKey('correction-$i'),
      value: chosen,
      contentPadding: EdgeInsets.zero,
      controlAffinity: ListTileControlAffinity.leading,
      title: Text('第 ${i + 1} 处 · ${change.reason}', style: context.minor),
      subtitle: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: change.before,
              style: TextStyle(
                color: chosen ? context.quiet : context.ink.onSurface,
                decoration: chosen ? TextDecoration.lineThrough : null,
              ),
            ),
            const TextSpan(text: ' 改为 '),
            TextSpan(
              text: change.after,
              style: TextStyle(
                color: chosen ? context.ink.primary : context.quiet,
                fontWeight: chosen ? FontWeight.w600 : null,
              ),
            ),
          ],
        ),
        style: const TextStyle(fontSize: 16, height: 1.5),
      ),
      onChanged: (value) => setState(() {
        if (value == true) {
          checked.add(i);
        } else {
          checked.remove(i);
        }
      }),
    );
  }

  List<Widget> _result(BuildContext context, Review task) {
    final run = task.run;
    final edit = task.change;
    final subset = task.selectable ? (checked.toList()..sort()) : null;
    final parts = edit == null
        ? const <ReviewFragment>[]
        : task.fragments(subset);
    TextSpan passage({required bool before}) => TextSpan(
      children: [
        for (final part in parts)
          TextSpan(
            text: before ? part.before : part.after,
            style: task.changes.isEmpty || part.before == part.after
                ? null
                : TextStyle(
                    color: before ? null : context.ink.primary,
                    fontWeight: before ? null : FontWeight.w600,
                    decoration: before
                        ? TextDecoration.lineThrough
                        : TextDecoration.underline,
                    decorationColor: context.ink.primary,
                  ),
          ),
      ],
    );
    return [
      Text('第 ${run.revision} 版 · ${run.status}', style: context.minor),
      if (run.phase == 'running') ...[
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: () => _act('正在读取进度', (_) => proof.refresh(run.id)),
          child: const Text('刷新进度'),
        ),
        TextButton(onPressed: () => _stop(run.id), child: const Text('停止检查')),
      ],
      if (edit != null) ...[
        const GroupTitle('原句'),
        Text.rich(
          passage(before: true),
          key: const ValueKey('review-before'),
          style: const TextStyle(fontSize: 17, height: 1.65),
        ),
        if (subset != null) ...[
          const GroupTitle('勾选要带回的改动'),
          Text('未勾选处保留原文。', style: context.minor),
          for (final (i, change) in task.changes.indexed) _item(change, i),
        ],
        GroupTitle(subset == null ? '建议' : '按当前选择预览'),
        SelectableText.rich(
          passage(before: false),
          key: const ValueKey('review-after'),
          style: const TextStyle(fontSize: 17, height: 1.65),
        ),
        const SizedBox(height: 8),
        if (subset == null) Text(task.reason!, style: context.minor),
        if (task.truncated) const Caption('本轮只列出前 24 处改动，余下文字保持原样。'),
        const SizedBox(height: 20),
        if (obsolete || !task.applicable)
          const Caption('这条建议不能直接替换。仍可长按复制。')
        else if (task.waiting)
          FilledButton(
            onPressed: subset != null && subset.isEmpty
                ? null
                : () => _act(
                    '正在带回建议',
                    (notify) => proof.choose(
                      task,
                      bringBack: true,
                      include: subset,
                      progress: notify,
                    ),
                  ),
            child: Text(
              subset == null
                  ? '带回编辑器'
                  : subset.isEmpty
                  ? '带回所选'
                  : '带回 ${subset.length} 处',
            ),
          )
        else if (task.ready)
          FilledButton(
            onPressed: () => _edit(task),
            child: Text(
              task.changes.length > 1
                  ? '应用 ${task.changes.length} 处改动'
                  : '只替换选段',
            ),
          ),
        if (task.waiting && !obsolete)
          TextButton(
            onPressed: () => _act(
              '正在保留原句',
              (notify) =>
                  proof.choose(task, bringBack: false, progress: notify),
            ),
            child: Text(task.selectable ? '全部保留原文' : '保留原句'),
          ),
      ],
      if (task.waiting || task.ready)
        Wrap(
          alignment: WrapAlignment.center,
          spacing: 10,
          children: [
            TextButton(
              onPressed: () => _act('正在读取进度', (_) => proof.refresh(run.id)),
              child: const Text('刷新进度'),
            ),
            if (!obsolete)
              TextButton(
                onPressed: () => _stop(run.id),
                child: const Text('终止任务'),
              ),
          ],
        ),
      if (run.phase != 'running')
        TextButton(
          onPressed: () {
            setState(() {
              current = null;
              problem = null;
            });
            _top();
          },
          child: const Text('回到当前选段'),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final busy = progress != null;
    final draft = widget.writer.draft;
    final title = draft.kind == 'moment' ? '说说' : draft.content.title.trim();
    return PopScope(
      canPop: !busy,
      child: Scaffold(
        backgroundColor: context.paper,
        body: SafeArea(
          child: Column(
            children: [
              Bar(
                '选段校稿',
                leading: Tool(
                  '返回写作',
                  Icons.arrow_back,
                  busy ? null : () => Navigator.pop(context),
                ),
              ),
              if (busy) const LinearProgressIndicator(minHeight: 2),
              Expanded(
                child: ColumnPage(width: 660, controller: scroll, [
                  Semantics(
                    header: true,
                    child: Text(
                      title.isEmpty ? '未命名文章' : title,
                      style: const TextStyle(
                        fontSize: 19,
                        fontWeight: FontWeight.w600,
                        height: 1.35,
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (busy) ...[
                    Caption(progress!),
                    if (stoppable != null)
                      TextButton(
                        onPressed: () => _stop(stoppable!),
                        child: const Text('停止检查'),
                      ),
                  ] else ...[
                    if (problem != null) Caption(problem!, bad: true),
                    if (info != null) Caption(info!),
                    if (current == null)
                      ..._begin(context)
                    else
                      ..._result(context, current!),
                  ],
                ]),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
