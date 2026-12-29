import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import 'kit.dart';
import 'work.dart';
import 'catalog.dart' show showOriginal;

class Overview extends StatefulWidget {
  const Overview({super.key, required this.work, required this.active});
  final Work work;
  final bool active;
  @override
  State<Overview> createState() => _OverviewState();
}

class _OverviewState extends State<Overview> {
  List<LibraryItem> drafts = [], published = [];
  bool loading = false;
  String? failure;
  int epoch = 0;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(Overview old) {
    super.didUpdateWidget(old);
    if (widget.active &&
        (old.work.revision != widget.work.revision || !old.active)) {
      _load();
    }
  }

  Future<void> _load() async {
    final shelf = widget.work.shelf;
    if (!shelf.connected) return;
    final id = ++epoch;
    setState(() {
      loading = true;
      failure = null;
    });
    try {
      final data = await Future.wait([
        shelf.reports.refresh(),
        shelf.api.call(Endpoint.documents, query: {'status': 'draft'}),
        shelf.api.call(Endpoint.documents, query: {'status': 'published'}),
      ]);
      if (!mounted || id != epoch) return;
      final recent = objects(object(data[1])['items'])
          .map(LibraryItem.read)
          .toList();
      final originals = objects(object(data[2])['items'])
          .map(LibraryItem.read)
          .toList();
      setState(() {
        drafts = recent;
        published = originals;
      });
    } catch (e) {
      if (mounted && id == epoch) setState(() => failure = explain(e));
    } finally {
      if (mounted && id == epoch) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final work = widget.work;
    final shelf = work.shelf;
    final local = !shelf.connected;
    final recent = shelf.merge(
      drafts,
      status: 'draft',
      editing: work.selected,
      offline: local || failure != null,
    );
    final latest = recent.firstOrNull;
    final summary = local ? null : shelf.reports.cached;
    final pending = summary?['pending'] as int?;
    final deferred = summary?['deferred'] as int?;
    final now = DateTime.now();
    final weekday = '一二三四五六日'[now.weekday - 1];
    final date = '${now.month} 月 ${now.day} 日  ·  星期$weekday';
    return ColumnPage(
      [
        const SizedBox(height: 5),
        Row(
          children: [
            Expanded(child: Text(date, style: context.minor)),
            if (!local) Tool('刷新今天', Icons.refresh, loading ? null : _load),
          ],
        ),
        Semantics(
          header: true,
          child: Text('今天', style: context.titleFace(34)),
        ),
        const SizedBox(height: 8),
        Text(
          local ? '本机工作区' : shelf.session?.account?.name ?? '作者',
          style: TextStyle(fontSize: 15, color: context.quiet),
        ),
        const SizedBox(height: 10),
        if (loading) const LinearProgressIndicator(minHeight: 2),
        if (work.message != null)
          Caption(work.message!, retry: work.refresh, action: '知道了'),
        if (failure != null)
          Caption('${failure!} 当前显示本机或上次读取的内容。', bad: true, retry: _load),
        if (summary != null && failure != null)
          Text(
            '上次同步  ${dateText(summary['asOf'], time: true)}',
            style: context.minor,
          ),
        GroupTitle(
          '继续写',
          trailing: TextButton(
            onPressed: () => work.browse((kind: null, status: 'draft')),
            child: const Text('全部草稿'),
          ),
        ),
        if (latest != null)
          Material(
            color: context.paper,
            child: Semantics(
              button: true,
              child: InkWell(
                onTap: () => work.open(latest),
                child: Container(
                  padding: const EdgeInsets.all(21),
                  decoration: BoxDecoration(
                    border: Border(
                      left: BorderSide(color: context.ink.primary, width: 3),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        latest.label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: context.titleFace(23),
                      ),
                      if (latest.title.isNotEmpty &&
                          latest.excerpt.trim().isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Text(
                          latest.excerpt.trim(),
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            height: 1.7,
                            fontSize: 15,
                            color: context.quiet,
                          ),
                        ),
                      ],
                      const SizedBox(height: 18),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${kindLabel(latest.kind)} · ${latest.local
                                  ? '本机草稿'
                                  : latest.changed && latest.url != null
                                  ? '修改待发布'
                                  : '已同步'}',
                              style: context.minor,
                            ),
                          ),
                          Icon(Icons.arrow_forward, color: context.ink.primary),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          )
        else if (!loading)
          Material(
            color: context.paper,
            child: PlaceholderPage(
              '第一篇，从这里开始',
              local ? '稿件加密保存在这台设备上。' : '新建一篇文章，或记下一条说说。',
              icon: Icons.edit_outlined,
              action: FilledButton(
                onPressed: work.newDraft,
                child: const Text('新建稿件'),
              ),
            ),
          ),
        if (!local) ...[
          const GroupTitle('评论'),
          PaperRow(
            leading: Icon(
              Icons.chat_bubble_outline,
              color: context.ink.primary,
            ),
            onTap: () => work.inbox('pending'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  pending == null
                      ? '待审评论'
                      : pending == 0
                      ? '待审已处理完'
                      : '有 $pending 条待审',
                  style: context.titleFace(17),
                ),
                if (deferred != null && deferred > 0)
                  Text('其中 $deferred 条已搁置', style: context.minor),
              ],
            ),
          ),
          if ((summary?['replies'] ?? 0) > 0)
            PaperRow(
              child: Text('回复草稿  ${summary!['replies']}'),
              onTap: () => work.inbox('draft'),
            ),
          GroupTitle(
            '最近发布',
            trailing: TextButton(
              onPressed: () => work.browse((kind: null, status: 'published')),
              child: const Text('全部原文'),
            ),
          ),
          for (final item
              in shelf
                  .merge(published, status: 'published', editing: work.selected)
                  .take(3))
            ShelfRow(
              item,
              work,
              onTap: () => showOriginal(context, item, work),
            ),
          if (published.isEmpty && !loading && failure == null)
            Text('暂时还没有公开稿件。', style: context.minor),
        ] else ...[
          if (recent.length > 1) ...[
            const GroupTitle('其他本机稿件'),
            for (final row in recent.skip(1).take(4)) ShelfRow(row, work),
          ],
          const GroupTitle('站点连接'),
          Text('可在「站点」连接作者账号。这里的稿件会保留，只有主动导入并同步后才会上传。', style: context.minor),
        ],
      ],
      storage: 'today',
      onRefresh: local ? null : _load,
    );
  }
}
