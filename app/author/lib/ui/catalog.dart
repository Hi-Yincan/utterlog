import 'package:material_ui/material_ui.dart';

import '../api/endpoints.dart';
import '../api/transport.dart';
import '../model/draft.dart';
import '../platform.dart';
import 'kit.dart';
import 'work.dart';

Future<void> showOriginal(
  BuildContext context,
  LibraryItem item,
  Work work,
) async {
  final url = work.shelf.original(item.url);
  final what = await panel<String>(
    context,
    '已发布的${kindLabel(item.kind)}',
    (ctx) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(item.label, style: ctx.titleFace(21)),
        const SizedBox(height: 12),
        Text(
          item.excerpt,
          style: TextStyle(fontSize: 16, height: 1.7, color: ctx.quiet),
        ),
        const SizedBox(height: 12),
        if (item.changed) const Caption('另有修改待发布，读者看到的仍是原文。'),
        if (url != null) SelectableText(url.toString(), style: ctx.minor),
        const SizedBox(height: 20),
        FilledButton(
          onPressed: url == null ? null : () => Navigator.pop(ctx, 'read'),
          child: const Text('查看原文'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(ctx, 'edit'),
          child: Text(item.changed ? '继续修改' : '编辑副本'),
        ),
      ],
    ),
  );
  if (!context.mounted) return;
  if (what == 'edit') work.open(item);
  if (what == 'read' && url != null) {
    await attempt(context, () => openPage(url));
  }
}

class Choices<T> extends StatelessWidget {
  const Choices(this.values, this.value, this.onChange, {super.key});
  final Map<T, String> values;
  final T value;
  final ValueChanged<T> onChange;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      children: [
        for (final e in values.entries)
          Semantics(
            selected: e.key == value,
            button: true,
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => onChange(e.key),
                child: Container(
                  constraints: const BoxConstraints(
                    minWidth: 48,
                    minHeight: 48,
                  ),
                  alignment: Alignment.center,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    border: Border(
                      bottom: BorderSide(
                        width: 2,
                        color: e.key == value
                            ? context.ink.primary
                            : Colors.transparent,
                      ),
                    ),
                  ),
                  child: Text(
                    e.value,
                    style: TextStyle(
                      fontSize: 15,
                      color: e.key == value
                          ? context.ink.primary
                          : context.quiet,
                      fontWeight: e.key == value
                          ? FontWeight.bold
                          : FontWeight.normal,
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

class Catalog extends StatefulWidget {
  const Catalog({
    super.key,
    required this.work,
    required this.active,
    required this.filter,
    required this.onFilter,
  });
  final Work work;
  final bool active;
  final Filter filter;
  final ValueChanged<Filter> onFilter;
  @override
  State<Catalog> createState() => CatalogState();
}

class CatalogState extends State<Catalog> {
  final query = TextEditingController();
  final focus = FocusNode();
  final scroll = ScrollController();
  final rows = <LibraryItem>[];
  late Filter filter;
  int epoch = 0, page = 0;
  String searchText = '';
  bool busy = false, more = false;
  String? problem;
  @override
  void initState() {
    super.initState();
    filter = widget.filter;
    _load();
  }

  @override
  void didUpdateWidget(Catalog oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.active) return;
    if (widget.filter != filter) {
      query.clear();
      searchText = '';
      filter = widget.filter;
      _load(reset: true);
    } else if (page <= 1 &&
        (oldWidget.work.revision != widget.work.revision ||
            !oldWidget.active)) {
      _load();
    }
  }

  @override
  void dispose() {
    query.dispose();
    focus.dispose();
    scroll.dispose();
    super.dispose();
  }

  void search() => focus.requestFocus();
  Future<void> _load({bool next = false, bool reset = false}) async {
    final id = ++epoch;
    final shelf = widget.work.shelf;
    if (reset) {
      rows.clear();
      more = false;
      page = 0;
      if (scroll.hasClients) scroll.jumpTo(0);
    }
    final n = next ? page + 1 : 1;
    if (!shelf.connected) {
      if (mounted) setState(() {});
      return;
    }
    setState(() {
      busy = true;
      problem = null;
    });
    try {
      final data = object(
        await shelf.api.call(
          Endpoint.documents,
          query: {
            'page': '$n',
            if (filter.kind != null) 'kind': filter.kind!,
            if (filter.status != null) 'status': filter.status!,
            if (searchText.isNotEmpty) 'search': searchText,
          },
        ),
      );
      if (!mounted || epoch != id) return;
      final list = objects(data['items']).map(LibraryItem.read).toList();
      setState(() {
        if (!next) rows.clear();
        rows.addAll(list);
        page = n;
        more = flag(data['more']);
      });
    } catch (e) {
      if (mounted && epoch == id) setState(() => problem = explain(e));
    } finally {
      if (mounted && epoch == id) setState(() => busy = false);
    }
  }

  void _submit() {
    if (!query.value.composing.isCollapsed) return;
    searchText = query.text.trim();
    focus.unfocus();
    _load(reset: true);
  }

  void _filter(String value) {
    filter = switch (value) {
      'moment' || 'post' => (kind: value, status: null),
      'draft' || 'published' => (kind: null, status: value),
      _ => everything,
    };
    widget.onFilter(filter);
    _load(reset: true);
  }

  @override
  Widget build(BuildContext context) {
    final shelf = widget.work.shelf;
    final list = shelf.merge(
      rows,
      kind: filter.kind,
      status: filter.status,
      search: searchText,
      editing: widget.work.selected,
      offline: !shelf.connected || problem != null,
    );
    return ColumnPage(
      [
        Text('内容', style: context.titleFace(28)),
        const SizedBox(height: 16),
        Semantics(
          label: '搜索内容',
          child: TextField(
            controller: query,
            focusNode: focus,
            style: const TextStyle(fontSize: 16),
            maxLength: 100,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: '搜索标题和正文',
              counterText: '',
              prefixIcon: Tool('搜索', Icons.search, _submit),
              suffixIcon: ValueListenableBuilder(
                valueListenable: query,
                builder: (_, v, child) => v.text.isEmpty && searchText.isEmpty
                    ? const SizedBox.shrink()
                    : Tool('清除搜索', Icons.close, () {
                        query.clear();
                        _submit();
                      }),
              ),
            ),
            onSubmitted: (_) => _submit(),
          ),
        ),
        const SizedBox(height: 6),
        Choices(
          {
            'all': '全部',
            'post': '文章',
            'moment': '说说',
            'draft': '草稿',
            if (shelf.connected) 'published': '已发布',
          },
          filter.kind ?? filter.status ?? 'all',
          _filter,
        ),
        const SizedBox(height: 10),
        if (busy) const LinearProgressIndicator(minHeight: 2),
        if (problem != null)
          Caption('${problem!} 当前列表可能不完整。', bad: true, retry: _load),
        if (list.isEmpty && !busy)
          PlaceholderPage(
            searchText.isEmpty ? '暂无内容' : '没有找到相关内容',
            problem != null
                ? '联网后可重新查询。'
                : searchText.isEmpty
                ? '可以从新建开始写作。'
                : '试试更短的关键词，或选择其他筛选条件。',
          ),
        for (final item in list)
          ShelfRow(
            item,
            widget.work,
            onTap: () =>
                item.url != null &&
                    (filter.status == 'published' ||
                        !item.local && filter.status == null)
                ? showOriginal(context, item, widget.work)
                : widget.work.open(item),
          ),
        if (more && !busy)
          TextButton(
            onPressed: () => _load(next: true),
            child: const Text('加载更多'),
          ),
      ],
      controller: scroll,
      storage: 'catalog',
      onRefresh: shelf.connected ? _load : null,
    );
  }
}
