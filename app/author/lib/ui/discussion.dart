import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import '../model/reply.dart';
import '../platform.dart';
import 'catalog.dart';
import 'kit.dart';
import 'work.dart';

const _buckets = {
  'pending': '待审',
  'deferred': '已搁置',
  'draft': '回复草稿',
  'approved': '已通过',
  'notifications': '通知',
  'spam': '垃圾',
  'trash': '回收站',
};

class Inbox extends StatefulWidget {
  const Inbox({
    super.key,
    required this.work,
    required this.active,
    required this.bucket,
    required this.onBucket,
  });
  final Work work;
  final bool active;
  final String bucket;
  final ValueChanged<String> onBucket;
  @override
  State<Inbox> createState() => _InboxState();
}

class _InboxState extends State<Inbox> {
  late String bucket;
  String? error;
  bool busy = false, more = false;
  int epoch = 0, page = 0;
  List<Json> rows = [];
  List<ThreadId> saved = [];
  final scroll = ScrollController();
  @override
  void initState() {
    super.initState();
    bucket = widget.bucket;
    _read();
  }

  @override
  void didUpdateWidget(Inbox old) {
    super.didUpdateWidget(old);
    if (!widget.active) return;
    if (widget.bucket != bucket) {
      bucket = widget.bucket;
      _read(reset: true);
    } else if (widget.work.revision != old.work.revision || !old.active) {
      _read(preserve: page > 1);
    }
  }

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  Future<void> _read({
    bool append = false,
    bool reset = false,
    bool preserve = false,
  }) async {
    final shelf = widget.work.shelf;
    if (!shelf.connected) return;
    final request = ++epoch;
    if (reset) {
      if (scroll.hasClients) scroll.jumpTo(0);
      rows = [];
      more = false;
      page = 0;
    }
    setState(() {
      busy = true;
      error = null;
    });
    final n = append ? page + 1 : 1;
    try {
      final local = (await shelf.archive.names('reply_'))
          .map(ThreadId.fromFile)
          .whereType<ThreadId>()
          .toList();
      if (!mounted || epoch != request) return;
      setState(() => saved = local);
      if (preserve) return;
      final data = object(
        await shelf.api.call(
          Endpoint.comments,
          query: {'bucket': bucket, 'page': '$n'},
        ),
      );
      if (!mounted || epoch != request) return;
      final next = <String, Json>{
        if (append)
          for (final item in rows) ThreadId.read(item).file: item,
        for (final item in objects(data['items']))
          ThreadId.read(item).file: item,
      };
      setState(() {
        rows = next.values.toList();
        page = n;
        more = flag(data['more']);
      });
    } catch (e) {
      if (mounted && epoch == request) setState(() => error = explain(e));
    } finally {
      if (mounted && epoch == request) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final work = widget.work;
    if (!work.shelf.connected) {
      return ColumnPage([
        Text('评论', style: context.titleFace(28)),
        const PlaceholderPage(
          '尚未连接站点',
          '连接作者站点后，可以在这里审阅评论和暂存回复。',
          icon: Icons.chat_bubble_outline,
        ),
      ]);
    }
    return ColumnPage(
      [
        Text('评论', style: context.titleFace(28)),
        const SizedBox(height: 10),
        Choices(_buckets, bucket, (value) {
          if (bucket == value) return;
          bucket = value;
          widget.onBucket(value);
          _read(reset: true);
        }),
        const SizedBox(height: 10),
        if (busy) const LinearProgressIndicator(minHeight: 2),
        if (error != null) Caption(error!, bad: true, retry: _read),
        if (saved.isNotEmpty) ...[
          const GroupTitle('本机草稿与待核实操作'),
          for (final target in saved)
            PaperRow(
              onTap: () => work.comment(target),
              child: Text('${kindLabel(target.kind)}评论 #${target.id}'),
            ),
          GroupTitle(_buckets[bucket]!),
        ],
        if (rows.isEmpty && !busy && error == null)
          PlaceholderPage(
            bucket == 'pending' ? '待审已处理完' : '暂时没有内容',
            bucket == 'pending' ? '新的读者评论会显示在这里。' : '试试其他筛选条件。',
            icon: Icons.mark_chat_read_outlined,
          ),
        for (final item in rows) _row(context, item),
        if (more && !busy)
          TextButton(
            onPressed: () => _read(append: true),
            child: const Text('加载更多'),
          ),
      ],
      storage: 'inbox',
      controller: scroll,
      onRefresh: _read,
    );
  }

  Widget _row(BuildContext context, Json row) {
    final ref = ThreadId.read(row);
    return PaperRow(
      selected: widget.work.selected == ref.file,
      onTap: () => widget.work.comment(ref),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${kindLabel(ref.kind)} · ${row['title']}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: context.minor,
          ),
          const SizedBox(height: 7),
          Text(
            '${row['name']}',
            style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
          ),
          Text(
            '${row['excerpt']}',
            maxLines: 3,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 15, height: 1.6),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              Text(
                dateText(number(row['createdAt']), time: true),
                style: context.minor,
              ),
              for (final label in [
                if (row['private'] == true) '私密',
                if (row['deferred'] == true) '已搁置',
                if (row['hasDraft'] == true) '有回复草稿',
                if (row['notice'] != null) noticeLabels[row['notice']] ?? '',
              ])
                Text(
                  label,
                  style: context.minor.copyWith(color: context.ink.primary),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class Discussion extends StatefulWidget {
  const Discussion({super.key, required this.entry, required this.back});
  final Reply entry;
  final VoidCallback back;
  @override
  State<Discussion> createState() => DiscussionState();
}

class DiscussionState extends State<Discussion> {
  Reply get entry => widget.entry;
  late final TextEditingController body;
  bool notify = false;
  @override
  void initState() {
    super.initState();
    body = TextEditingController(text: entry.text)..addListener(_input);
    entry.onChange = () {
      if (mounted) setState(() {});
    };
  }

  @override
  void dispose() {
    entry.onChange = null;
    body.dispose();
    super.dispose();
  }

  void _input() {
    if (body.value.composing.isCollapsed && body.text != entry.text) {
      entry.edit(body.text);
    }
  }

  void capture() {
    if (!body.value.composing.isCollapsed) throw const Problem('请先完成当前输入。');
    _input();
  }

  void save({bool? deferred}) => attempt(context, () async {
    capture();
    await entry.save(deferred: deferred);
    if (mounted) toast(context, deferred == true ? '已搁置，仍在待审中' : '已暂存');
  });
  void _decide(String action) => attempt(context, () async {
    capture();
    FocusScope.of(context).unfocus();
    final plan = await entry.preview(action, email: notify);
    if (!mounted) return;
    final item = entry.item;
    final label = decisionLabel(action, item['status']);
    final yes = await confirmAction(
      context,
      '确认$label',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '${entry.shelf.site.host} · ${kindLabel(entry.ref.kind)}',
            style: context.minor,
          ),
          const SizedBox(height: 8),
          Text('${item['title']}', style: context.titleFace(18)),
          const SizedBox(height: 12),
          Text(
            '${item['name']}  ·  ${item['content']}',
            style: const TextStyle(height: 1.65),
          ),
          if (action == 'reply') ...[
            const SizedBox(height: 16),
            Text('我的回复', style: context.minor),
            Text(
              entry.text,
              style: const TextStyle(fontSize: 16, height: 1.65),
            ),
            Text(
              plan['notify'] == true ? '将申请邮件通知。' : '不发送邮件通知。',
              style: context.minor,
            ),
          ],
          if (action == 'notify') const Text('只重试通知，不会再写入一条回复。'),
        ],
      ),
      label,
      destructive: action == 'trash' || action == 'spam',
    );
    if (!mounted) return;
    if (!yes) {
      entry.cancel();
      return;
    }
    await entry.confirm(plan);
    if (mounted) toast(context, '操作已确认');
  });

  @override
  Widget build(BuildContext context) {
    final item = entry.item;
    final url = entry.shelf.original(item['url'] as String?);
    final receipt = entry.receipt;
    final status = string(receipt?['state'] ?? item['status']);
    final notice = item['delivery'];
    final pending = status == 'pending';
    final mayReply = item['mayReply'] == true;
    final delivery = entry.deliveryStatus;
    return ColoredBox(
      color: context.ground,
      child: Column(
        children: [
          Bar(
            '${kindLabel(entry.ref.kind)}评论',
            leading: Tool('返回评论', Icons.arrow_back, widget.back),
            tools: [
              if (url != null)
                Tool(
                  '查看原文',
                  Icons.open_in_new,
                  () => attempt(context, () => openPage(url)),
                ),
            ],
          ),
          Expanded(
            child: ColumnPage([
              Text('${item['title']}', style: context.titleFace(22)),
              const SizedBox(height: 12),
              Text(
                '${item['name']} · ${dateText(number(item['createdAt']), time: true)}',
                style: context.minor,
              ),
              Text(
                [
                  _buckets[status],
                  if (item['private'] == true) '私密',
                  if (receipt == null && item['deferred'] == true) '已搁置',
                ].join(' · '),
                style: context.minor,
              ),
              const SizedBox(height: 14),
              SelectableText(
                string(item['content']),
                style: const TextStyle(height: 1.8, fontSize: 17),
              ),
              const SizedBox(height: 18),
              if (receipt == null && notice != null)
                Caption(
                  noticeLabels[notice['status']] ?? '请核对通知状态',
                  retry: notice['canRetry'] == true && !entry.locked
                      ? () => _decide('notify')
                      : null,
                  action: '重试通知',
                ),
              if (entry.error != null) Caption(entry.error!, bad: true),
              if (entry.localError)
                Caption(
                  receipt == null
                      ? '本机保存失败，请复制回复或暂存到站点。'
                      : '已核实提交结果，本机待查记录清理失败。无需再次提交。',
                  bad: true,
                  action: receipt == null ? '重试' : '重试清理',
                  retry: () => attempt(context, entry.flush),
                ),
              if (receipt != null) ...[
                Caption(switch (receipt['action']) {
                  'reply' =>
                    receipt['noticeId'] == null
                        ? '回复已写入原文。未申请邮件通知。'
                        : '回复已写入原文。已申请邮件通知。',
                  'notify' => '已重新申请通知，原回复保持不变。',
                  _ => switch (status) {
                    'approved' => '评论已通过。',
                    'pending' => '已退回待审。',
                    'spam' => '已标记为垃圾评论。',
                    _ => '已移至回收站。',
                  },
                }),
                if (receipt['noticeId'] != null) ...[
                  const SizedBox(height: 8),
                  Caption(
                    delivery == 'failed'
                        ? '通知失败。请在「评论」的「通知」中核对，原回复无需重发。'
                        : noticeLabels[delivery] ?? '邮件进度尚未查询。',
                    bad: delivery == 'failed' || delivery == 'uncertain',
                    retry:
                        entry.busy ||
                            !(delivery == null ||
                                delivery == 'queued' ||
                                delivery == 'sending')
                        ? null
                        : () => attempt(context, entry.refreshDelivery),
                    action: '刷新进度',
                  ),
                ],
                const SizedBox(height: 12),
                FilledButton(onPressed: widget.back, child: const Text('返回评论')),
              ] else if (entry.pending) ...[
                Caption(
                  '上次提交的结果待核实。',
                  retry: entry.busy
                      ? null
                      : () => attempt(context, entry.check),
                  action: '核对回执',
                ),
              ] else if (entry.changed) ...[
                const Caption('站点已有不同的回复草稿，请核对后选择。'),
                const GroupTitle('这台设备'),
                SelectableText(entry.text),
                const GroupTitle('站点'),
                SelectableText(string(item['draft'])),
                for (final local in [true, false])
                  TextButton(
                    onPressed: local && !mayReply
                        ? null
                        : () => attempt(context, () async {
                            await entry.choose(local);
                            body.text = entry.text;
                          }),
                    child: Text(local ? '保留本机回复' : '使用站点回复'),
                  ),
              ] else ...[
                if (mayReply) ...[
                  const GroupTitle('我的回复'),
                  Semantics(
                    label: '我的回复',
                    child: TextField(
                      controller: body,
                      readOnly: entry.locked,
                      minLines: 4,
                      maxLines: null,
                      key: const ValueKey('reply-field'),
                      textInputAction: TextInputAction.newline,
                      style: const TextStyle(fontSize: 16, height: 1.6),
                      decoration: const InputDecoration(
                        hintText: '写下回复，暂存不会发送',
                      ),
                    ),
                  ),
                  if (item['mayNotify'] == true)
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: const Text('邮件通知对方'),
                      value: notify,
                      onChanged: entry.locked
                          ? null
                          : (v) => setState(() => notify = v ?? false),
                    ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: entry.locked || entry.text.trim().isEmpty
                        ? null
                        : () => _decide('reply'),
                    child: Text(decisionLabel('reply', status)),
                  ),
                ],
                const SizedBox(height: 10),
                Wrap(
                  spacing: 3,
                  runSpacing: 4,
                  children: [
                    if (mayReply)
                      TextButton(
                        onPressed: entry.locked ? null : save,
                        child: const Text('暂存回复'),
                      ),
                    if (pending)
                      TextButton(
                        onPressed: entry.locked
                            ? null
                            : () => save(deferred: item['deferred'] != true),
                        child: Text(item['deferred'] == true ? '取消搁置' : '稍后处理'),
                      ),
                    for (final action in [
                      if (pending) 'approve',
                      if (status == 'spam' || status == 'trash') 'restore',
                      if (pending || status == 'approved') ...['spam', 'trash'],
                    ])
                      TextButton(
                        onPressed: entry.locked ? null : () => _decide(action),
                        child: Text(
                          decisionLabel(action, status),
                          style: action == 'trash'
                              ? TextStyle(color: context.ink.error)
                              : null,
                        ),
                      ),
                  ],
                ),
              ],
              if (entry.busy) const LinearProgressIndicator(minHeight: 2),
            ], width: 680),
          ),
        ],
      ),
    );
  }
}
