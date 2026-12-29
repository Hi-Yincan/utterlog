import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import '../model/shelf.dart';
import '../platform.dart';
import 'kit.dart';
import 'photos.dart';
import 'work.dart';

class Site extends StatefulWidget {
  const Site({
    super.key,
    required this.work,
    required this.active,
    required this.theme,
    required this.change,
    required this.exit,
    required this.edit,
    this.openLocal,
  });
  final Work work;
  final bool active;
  final ThemeMode theme;
  final Future<void> Function(ThemeMode) change;
  final Future<void> Function() exit;
  final Future<Shelf> Function()? openLocal;
  final ValueChanged<Draft> edit;
  @override
  State<Site> createState() => _SiteState();
}

const _themes = {
  ThemeMode.system: '跟随系统',
  ThemeMode.light: '浅色',
  ThemeMode.dark: '深色',
};

class _SiteState extends State<Site> {
  bool busy = false;
  int serial = 0;
  String? reportError;
  String? devicesError;
  List<Json> devices = [];
  Shelf get shelf => widget.work.shelf;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(Site old) {
    super.didUpdateWidget(old);
    if (widget.active &&
        (!old.active || old.work.revision != widget.work.revision)) {
      _load();
    }
  }

  Future<void> _load() async {
    if (!shelf.connected) return;
    final id = ++serial;
    setState(() {
      busy = true;
      reportError = null;
      devicesError = null;
      devices = [];
    });
    await Future.wait([_report(id), _devices(id)]);
    if (mounted && id == serial) setState(() => busy = false);
  }

  Future<void> _report(int id) async {
    String? failure;
    try {
      await shelf.reports.refresh();
    } catch (e) {
      failure = explain(e);
    }
    if (mounted && id == serial) setState(() => reportError = failure);
  }

  Future<void> _devices(int id) async {
    try {
      final list = objects(await shelf.api.call(Endpoint.devices));
      if (!mounted || id != serial) return;
      for (final item in list) {
        idOf(item['id']);
        string(item['label']);
        if (number(item['lastSeen']) > 253402300799) {
          throw const Problem.invalid();
        }
        flag(item['current']);
      }
      setState(() => devices = list);
    } catch (e) {
      if (mounted && id == serial) setState(() => devicesError = explain(e));
    }
  }

  Future<void> _chooseTheme() async {
    final choice = await panel<ThemeMode>(
      context,
      '外观',
      (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final e in _themes.entries)
            PaperRow(
              onTap: () => Navigator.pop(ctx, e.key),
              trailing: Icon(
                e.key == widget.theme
                    ? Icons.check
                    : Icons.radio_button_unchecked,
                color: ctx.ink.primary,
              ),
              child: Text(e.value),
            ),
        ],
      ),
    );
    if (choice != null && mounted) await widget.change(choice);
  }

  Future<void> _exit() async {
    final online = shelf.connected;
    final count = shelf.visible.where((d) => d.unsynced).length;
    final proceed = await confirmAction(
      context,
      online ? '退出当前设备' : '返回登录页',
      Text(
        online
            ? '${count > 0 ? '还有 $count 份稿件待同步。' : ''}本机稿件会加密保留。下次请登录同一站点的同一账号。'
            : '本机稿件会保留。登录后可以选择要导入的稿件。',
        style: const TextStyle(height: 1.6),
      ),
      online ? '退出登录' : '返回登录页',
      destructive: online,
    );
    if (proceed && mounted) await widget.exit();
  }

  Future<void> _import() async {
    final local = await widget.openLocal!();
    try {
      if (!mounted) return;
      final rows = local.visible.toList()
        ..sort((a, b) => b.touched.compareTo(a.touched));
      final draft = await panel<Draft>(
        context,
        '导入本机稿件',
        (ctx) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '复制到 ${shelf.site.host} · ${shelf.api.account?.name} 的本机工作区。原稿保留，手动同步后才会上传。',
              style: ctx.minor,
            ),
            const SizedBox(height: 16),
            if (rows.isEmpty) const Text('没有可导入的本机稿件。'),
            for (final row in rows)
              PaperRow(
                onTap: () => Navigator.pop(ctx, row),
                child: Text(
                  row.label,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
        ),
      );
      if (draft != null && mounted) {
        final fresh = await shelf.importLocal(local, draft);
        if (mounted) widget.edit(fresh);
      }
    } finally {
      await local.close();
    }
  }

  @override
  Widget build(BuildContext context) {
    final work = widget.work;
    final report = shelf.connected ? shelf.reports.cached : null;
    final current = shelf.session?.account;
    return ColumnPage(
      [
        Row(
          children: [
            Expanded(child: Text('站点', style: context.titleFace(28))),
            if (current != null)
              Tool('刷新站点', Icons.refresh, busy ? null : _load),
          ],
        ),
        const SizedBox(height: 8),
        Text(
          current == null ? '本机工作区' : '${current.name} · ${current.site.host}',
          style: context.minor,
        ),
        if (busy) const LinearProgressIndicator(minHeight: 2),
        if (reportError != null)
          Caption(
            '站点统计暂不可用。$reportError${report == null ? '' : '以下为上次读取的结果。'}',
            bad: true,
            retry: busy ? null : _load,
          ),
        if (report != null) ...[
          Text(
            '上次同步  ${dateText(report['asOf'], time: true)}',
            style: context.minor,
          ),
          const GroupTitle('近七个完整自然日'),
          _Week(report),
          const GroupTitle('内容与待办'),
          for (final e in <(String, String, VoidCallback)>[
            ('文章', 'posts', () => work.browse((kind: 'post', status: null))),
            (
              '说说',
              'moments',
              () => work.browse((kind: 'moment', status: null)),
            ),
            (
              '站点草稿',
              'drafts',
              () => work.browse((kind: null, status: 'draft')),
            ),
            ('待审评论', 'pending', () => work.inbox('pending')),
            ('已搁置', 'deferred', () => work.inbox('deferred')),
            ('回复草稿', 'replies', () => work.inbox('draft')),
            ('需要核对的通知', 'notifications', () => work.inbox('notifications')),
          ])
            PaperRow(onTap: e.$3, child: Text('${e.$1}   ${report[e.$2]}')),
          PaperRow(
            child: Text(
              '工作区图片  ${byteText(report['mediaBytes'])} / ${byteText(report['mediaLimit'])}',
            ),
          ),
        ],
        const GroupTitle('工作区'),
        if (current != null)
          PaperRow(
            leading: const Icon(Icons.photo_library_outlined),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(builder: (_) => MediaLibrary(shelf)),
            ),
            child: const Text('媒体库'),
          ),
        PaperRow(
          leading: const Icon(Icons.contrast),
          onTap: () => attempt(context, _chooseTheme),
          child: Text('外观   ${_themes[widget.theme]}'),
        ),
        if (current != null && widget.openLocal != null)
          PaperRow(
            leading: const Icon(Icons.file_copy_outlined),
            onTap: () => attempt(context, _import),
            child: const Text('导入本机稿件'),
          ),
        if (current == null) ...[
          const SizedBox(height: 18),
          Text('稿件和照片加密保存在当前设备。连接私人站点后可导入，移除应用前请先导出或同步。', style: context.minor),
        ] else ...[
          const GroupTitle('已登录设备'),
          if (devicesError != null)
            Caption(
              '设备列表暂不可用。$devicesError',
              bad: true,
              retry: busy ? null : _load,
            ),
          for (final d in devices)
            PaperRow(
              leading: Icon(
                d['platform'] == 'macos'
                    ? Icons.laptop_mac
                    : Icons.devices_outlined,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${d['label']}${d['current'] == true ? ' · 当前设备' : ''}',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  Text(
                    '最近使用  ${dateText(d['lastSeen'], time: true)}',
                    style: context.minor,
                  ),
                ],
              ),
            ),
          TextButton.icon(
            onPressed: () => attempt(
              context,
              () => openPage(
                shelf.api.issuer.replace(path: '/', fragment: 'devices'),
              ),
            ),
            icon: const Icon(Icons.open_in_new, size: 18),
            label: const Text('在作者网页验证并撤销设备'),
          ),
        ],
        const SizedBox(height: 27),
        OutlinedButton(
          onPressed: () => attempt(context, _exit),
          child: Text(current == null ? '连接作者站点' : '退出当前设备'),
        ),
      ],
      storage: 'site',
      onRefresh: current == null ? null : _load,
    );
  }
}

class _Week extends StatelessWidget {
  const _Week(this.data);
  final Json data;
  @override
  Widget build(BuildContext context) {
    final days = objects(data['days']);
    final counts = days.map((d) => d['visits']).whereType<int>().toList();
    final peak = counts.fold(1, math.max);
    final total = counts.fold(0, (a, b) => a + b);
    return Material(
      color: context.paper,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              counts.length == 7 ? '浏览 $total 次' : '数据不足',
              style: context.titleFace(23),
            ),
            Text(
              '${data['zone']} · 截至 ${days.last['date']}',
              style: context.minor,
            ),
            const SizedBox(height: 18),
            for (final day in days)
              Semantics(
                label:
                    '${day['date']}，${day['visits'] == null ? '记录不完整' : '浏览 ${day['visits']} 次'}',
                child: ExcludeSemantics(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(
                      children: [
                        Text(
                          string(day['date']).substring(5),
                          style: context.minor,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: day['visits'] == null
                              ? Text(
                                  '无完整记录',
                                  style: context.minor,
                                  textAlign: TextAlign.right,
                                )
                              : Row(
                                  children: [
                                    Expanded(
                                      child: LinearProgressIndicator(
                                        value: day['visits'] / peak,
                                        minHeight: 6,
                                        backgroundColor: context.rule,
                                        color: context.ink.primary,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Flexible(
                                      child: Text(
                                        '${day['visits']}',
                                        style: context.minor,
                                        textAlign: TextAlign.right,
                                      ),
                                    ),
                                  ],
                                ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
