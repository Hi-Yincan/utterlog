import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api/transport.dart';
import '../model/draft.dart';
import '../model/reply.dart';
import '../model/shelf.dart';
import '../model/writer.dart';
import 'catalog.dart';
import 'discussion.dart';
import 'editor.dart';
import 'kit.dart';
import 'navigation.dart';
import 'overview.dart';
import 'site.dart';
import 'shortcuts.dart';
import 'work.dart';

class Desk extends StatefulWidget {
  const Desk({
    super.key,
    required this.shelf,
    required this.onExit,
    required this.theme,
    required this.onTheme,
    this.initialNote,
    this.commandsEnabled = true,
    this.openLocal,
  });
  final Shelf shelf;
  final ThemeMode theme;
  final Future<void> Function(ThemeMode) onTheme;
  final Future<void> Function() onExit;
  final Future<Shelf> Function()? openLocal;
  final String? initialNote;
  final bool commandsEnabled;
  @override
  State<Desk> createState() => DeskState();
}

class DeskState extends State<Desk> {
  var editor = GlobalKey<EditorState>();
  final catalog = GlobalKey<CatalogState>();
  var discussion = GlobalKey<DiscussionState>();
  Shelf get shelf => widget.shelf;
  int tab = 0, revision = 0;
  bool expanded = true;
  bool changing = false;
  String? message;
  Writer? writer;
  Reply? reply;
  Filter filter = everything;
  String bucket = 'pending';
  final visited = {0};
  bool get detail => writer != null || reply != null;
  @override
  void initState() {
    super.initState();
    message = widget.initialNote;
    if (shelf.unreadable > 0) message = '有 ${shelf.unreadable} 份副本无法验证。已保留原文件。';
  }

  // Rebuild the list beside this editor without refetching on every autosave.
  void _saved(Draft draft) {
    if (mounted && !changing && identical(writer?.draft, draft)) {
      setState(() {});
    }
  }

  Future<void> persist() async {
    await editor.currentState?.persist();
    await reply?.flush();
  }

  /// An orderly desktop exit must not drop the last debounced edit or
  /// silently accept uncommitted IME text. Never synchronize or publish here.
  Future<bool> prepareExit() async {
    if (!mounted || changing) return false;
    try {
      final current = writer;
      final discussionEntry = reply;
      if (current?.busy == true ||
          discussionEntry?.busy == true ||
          editor.currentState?.choosing == true) {
        throw const Problem('操作尚未结束，请稍后再退出。');
      }
      editor.currentState?.capture();
      discussion.currentState?.capture();
      final copy = current?.draft.content;
      final text = discussionEntry?.text;
      await persist();
      if (!mounted ||
          changing ||
          current != writer ||
          discussionEntry != reply) {
        return false;
      }
      editor.currentState?.capture();
      discussion.currentState?.capture();
      if (copy != writer?.draft.content ||
          text != reply?.text ||
          writer?.busy == true ||
          reply?.busy == true) {
        throw const Problem('稿件仍有改动，请稍后再退出。');
      }
      return true;
    } catch (e) {
      if (mounted) {
        toast(context, e is Problem ? e.message : '本机保存失败，已取消退出。请重试或导出文字。');
      }
      return false;
    }
  }

  void resumed() {
    if (!mounted || changing) return;
    if (!detail) refresh();
    if (shelf.connected) unawaited(_validate());
  }

  Future<void> _validate() async {
    final before = shelf.api.account;
    try {
      final current = await shelf.api.validate();
      if (mounted &&
          (current.review != before?.review || current.name != before?.name)) {
        setState(() {});
      }
    } catch (e) {
      if (mounted && shelf.api.account != null) {
        setState(() => message = explain(e));
      }
    }
  }

  void refresh() {
    if (mounted) {
      setState(() {
        revision++;
        message = null;
      });
    }
  }

  Future<void> _finish() async {
    if (writer?.busy == true ||
        reply?.busy == true ||
        editor.currentState?.choosing == true) {
      throw const Problem('请等待当前操作完成。');
    }
    editor.currentState?.capture();
    discussion.currentState?.capture();
    FocusManager.instance.primaryFocus?.unfocus();
    await writer?.close();
    await reply?.close();
    if (mounted) ScaffoldMessenger.of(context).removeCurrentSnackBar();
    writer = null;
    reply = null;
    editor = GlobalKey<EditorState>();
    discussion = GlobalKey<DiscussionState>();
  }

  Future<void> _transition(Future<void> Function() change) async {
    if (changing || !mounted) return;
    setState(() => changing = true);
    try {
      await change();
    } catch (e) {
      if (mounted) toast(context, explain(e));
    } finally {
      if (mounted) setState(() => changing = false);
    }
  }

  void _back() => _transition(() async {
    await _finish();
    if (mounted) refresh();
  });
  Future<void> _tab(int selected, {Filter? browse, String? inbox}) async {
    if (selected == 2) {
      _create();
      return;
    }
    if (selected == tab && !detail && browse == null && inbox == null) return;
    await _transition(() async {
      await _finish();
      if (!mounted) return;
      setState(() {
        if (browse != null) filter = browse;
        if (inbox != null) bucket = inbox;
        tab = selected;
        visited.add(selected);
        revision++;
      });
    });
  }

  void _create() async {
    if (changing) return;
    final kind = await panel<String>(
      context,
      '新建',
      (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final type in ['post', 'moment'])
            PaperRow(
              key: ValueKey('new-$type'),
              leading: Icon(
                type == 'post' ? Icons.article_outlined : Icons.short_text,
                color: ctx.ink.primary,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(kindLabel(type), style: ctx.titleFace(18)),
                  const SizedBox(height: 4),
                  Text(
                    type == 'post' ? '用 Markdown 写一篇长文' : '记一句话，或选几张照片',
                    style: ctx.minor,
                  ),
                ],
              ),
              onTap: () => Navigator.of(ctx).pop(type),
            ),
        ],
      ),
    );
    if (kind != null && mounted) _edit(Draft.fresh(kind));
  }

  void _edit(Draft draft) => _transition(() async {
    await _finish();
    if (mounted) {
      setState(() {
        if (tab > 1) {
          tab = 1;
          visited.add(1);
        }
        writer = Writer(shelf, draft, onPersisted: _saved);
        revision++;
      });
    }
  });

  void _open(LibraryItem item) => _transition(() async {
    if (item.id != null && item.id == writer?.draft.id) return;
    await _finish();
    final loaded = await shelf.open(item);
    if (mounted) {
      setState(() {
        writer = Writer(
          shelf,
          loaded.draft,
          cached: loaded.cached,
          onPersisted: _saved,
          conflict: loaded.conflict,
        );
        if (tab > 1) {
          tab = 1;
          visited.add(1);
        }
        revision++;
      });
    }
  });

  void _comment(ThreadId id) => _transition(() async {
    if (reply?.ref.file == id.file) return;
    await _finish();
    final active = await Reply.open(shelf, id);
    if (mounted) {
      setState(() {
        reply = active;
        revision++;
      });
    }
  });

  void _fork() => _transition(() async {
    final active = writer;
    if (active == null || active.conflict == null) return;
    await _finish();
    final next = await shelf.fork(active.draft, active.conflict!);
    if (mounted) {
      setState(() {
        writer = Writer(shelf, next, onPersisted: _saved);
        revision++;
      });
    }
  });

  void _search() async {
    if (changing) return;
    await _tab(1, browse: everything);
    if (!mounted || tab != 1 || detail) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) catalog.currentState?.search();
    });
  }

  @override
  void dispose() {
    writer?.onChange = null;
    reply?.onChange = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final work = Work(
      shelf: shelf,
      revision: revision,
      selected: writer?.draft.id ?? reply?.ref.file,
      open: _open,
      comment: _comment,
      newDraft: _create,
      browse: (f) => _tab(1, browse: f),
      inbox: (bucket) => _tab(3, inbox: bucket),
      refresh: refresh,
      message: message,
    );
    final pages = <Widget>[
      Overview(work: work, active: tab == 0 && !detail),
      if (visited.contains(1))
        Catalog(
          key: catalog,
          work: work,
          filter: filter,
          active: tab == 1,
          onFilter: (f) => filter = f,
        )
      else
        const SizedBox(),
      const SizedBox(),
      if (visited.contains(3))
        Inbox(
          work: work,
          bucket: bucket,
          onBucket: (value) => bucket = value,
          active: tab == 3,
        )
      else
        const SizedBox(),
      if (visited.contains(4))
        Site(
          work: work,
          active: tab == 4 && !detail,
          theme: widget.theme,
          change: widget.onTheme,
          exit: widget.onExit,
          openLocal: widget.openLocal,
          edit: _edit,
        )
      else
        const SizedBox(),
    ];
    final master = IndexedStack(index: tab, children: pages);
    final active = writer != null
        ? Editor(key: editor, writer: writer!, back: _back, fork: _fork)
        : reply != null
        ? Discussion(key: discussion, entry: reply!, back: _back)
        : null;
    final metrics = MediaQuery.of(context);
    final width = metrics.size.width - metrics.padding.horizontal;
    final height =
        metrics.size.height -
        metrics.padding.vertical -
        metrics.viewInsets.vertical;
    final rail = width >= 760 && height >= 410;
    final canExpand = rail && width >= 1030 && context.scale < 1.5;
    final openRail = expanded && canExpand;
    final nav = Navigation(
      current: tab,
      choose: _tab,
      vertical: rail,
      expanded: openRail,
      toggle: canExpand ? () => setState(() => expanded = !expanded) : null,
    );
    final commands = <AuthorCommand, VoidCallback>{
      AuthorCommand.create: _create,
      AuthorCommand.search: _search,
      AuthorCommand.site: () => _tab(4),
      if (detail)
        AuthorCommand.save: () {
          editor.currentState?.save();
          discussion.currentState?.save();
        },
      if (writer != null)
        AuthorCommand.preview: () => editor.currentState?.preview(),
      if (canExpand)
        AuthorCommand.sidebar: () => setState(() => expanded = !expanded),
    };
    return PopScope(
      canPop: !detail && tab == 0,
      onPopInvokedWithResult: (popped, result) {
        if (!popped) {
          if (detail) {
            _back();
          } else if (tab != 0) {
            _tab(0);
          }
        }
      },
      child: AuthorShortcuts(
        commands: changing || !widget.commandsEnabled ? const {} : commands,
        child: Scaffold(
          bottomNavigationBar:
              !rail && !detail && metrics.viewInsets.bottom < 60
              ? ColoredBox(
                  color: context.paper,
                  child: SafeArea(top: false, child: nav),
                )
              : null,
          body: SafeArea(
            child: LayoutBuilder(
              builder: (ctx, size) {
                final split =
                    rail &&
                    active != null &&
                    size.maxWidth - (openRail ? 186 : 66) >= 820 &&
                    ctx.scale < 1.65;
                return AbsorbPointer(
                  absorbing: changing,
                  child: Stack(
                    children: [
                      Positioned.fill(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (rail) nav,
                            Expanded(
                              flex: split ? 35 : 1,
                              child: Offstage(
                                offstage: active != null && !split,
                                child: ExcludeFocus(
                                  excluding: active != null && !split,
                                  child: master,
                                ),
                              ),
                            ),
                            if (split) ...[
                              const VerticalDivider(width: 1),
                              Expanded(flex: 65, child: active),
                            ],
                          ],
                        ),
                      ),
                      if (active != null && !split)
                        Positioned.fill(
                          left: rail ? (openRail ? 186 : 66) : 0,
                          child: active,
                        ),
                      if (changing)
                        const Positioned(
                          top: 0,
                          left: 0,
                          right: 0,
                          child: LinearProgressIndicator(minHeight: 2),
                        ),
                    ],
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
