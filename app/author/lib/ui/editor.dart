import 'dart:async';
import 'dart:io';

import 'package:desktop_drop/desktop_drop.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../api/transport.dart';
import '../model/draft.dart';
import '../model/writer.dart';
import '../platform.dart';
import 'kit.dart';
import 'photos.dart';
import 'properties.dart';
import 'reader.dart';
import 'review.dart';

class Editor extends StatefulWidget {
  const Editor({
    super.key,
    required this.writer,
    required this.back,
    required this.fork,
  });
  final Writer writer;
  final VoidCallback back;
  final VoidCallback fork;
  @override
  State<Editor> createState() => EditorState();
}

class EditorState extends State<Editor> {
  Writer get w => widget.writer;
  Draft get draft => w.draft;
  bool get post => draft.kind == 'post';
  late final TextEditingController title, body;
  late final ScrollController scroll;
  final focus = FocusNode();
  final titleFocus = FocusNode();
  final undo = UndoHistoryController();
  Timer? _fade;
  String? _feedback;
  void _report(String message) {
    _fade?.cancel();
    setState(() => _feedback = message);
    _fade = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => _feedback = null);
    });
  }

  bool dragging = false;
  bool choosing = false;
  bool get composing =>
      !body.value.composing.isCollapsed || !title.value.composing.isCollapsed;

  @override
  void initState() {
    super.initState();
    title = TextEditingController(text: draft.content.title)
      ..addListener(_input);
    final text = draft.content.text;
    body = TextEditingController.fromValue(
      TextEditingValue(
        text: text,
        selection: TextSelection(
          baseOffset: draft.anchor.clamp(0, text.length),
          extentOffset: draft.focus.clamp(0, text.length),
        ),
      ),
    )..addListener(_input);
    scroll = ScrollController(
      initialScrollOffset: draft.scroll,
      keepScrollOffset: false,
    )..addListener(_remember);
    focus.addListener(_update);
    titleFocus.addListener(_update);
    w.onChange = _update;
    w.onRevision = _replaceFromDraft;
    if (draft.revision == 0 && !draft.content.any) {
      // The new-draft dialog restores focus as it leaves. Target only the
      // first field of a fresh desktop draft after it has joined the tree.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            w.frozen ||
            Theme.of(context).platform != TargetPlatform.macOS ||
            ModalRoute.of(context)?.isCurrent != true) {
          return;
        }
        (titleFocus.context == null ? focus : titleFocus).requestFocus();
      });
    }
  }

  @override
  void dispose() {
    _fade?.cancel();
    w.onChange = null;
    w.onRevision = null;
    title.dispose();
    body.dispose();
    scroll.dispose();
    focus.dispose();
    titleFocus.dispose();
    undo.dispose();
    super.dispose();
  }

  void _replaceFromDraft() {
    if (!mounted) return;
    final offset = scroll.hasClients ? scroll.offset : draft.scroll;
    body.value = TextEditingValue(
      text: draft.content.text,
      selection: TextSelection(
        baseOffset: draft.anchor,
        extentOffset: draft.focus,
      ),
    );
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && scroll.hasClients) {
        scroll.jumpTo(offset.clamp(0, scroll.position.maxScrollExtent));
      }
    });
  }

  void _update() {
    if (mounted) setState(() {});
  }

  void _remember() {
    if (composing) return;
    final s = body.selection;
    w.position(
      s.isValid ? s.baseOffset : draft.anchor,
      s.isValid ? s.extentOffset : draft.focus,
      scroll.hasClients ? scroll.offset : draft.scroll,
    );
  }

  void _input() {
    // Never rewrite a composing buffer. The platform IME owns it until it
    // commits. A candidate selection or a newline is not a save command.
    if (composing || w.frozen) return;
    final content = draft.content;
    if (content.title != title.text || content.text != body.text) {
      _feedback = null;
      w.edit(content.copy(title: title.text, text: body.text));
    }
    _remember();
  }

  void capture() {
    if (composing) throw const Problem('请先确认输入法候选词。');
    _input();
  }

  Future<void> persist() async {
    _input();
    await w.flush();
  }

  void save() => attempt(context, () async {
    capture();
    await w.save();
    if (mounted) {
      _report(
        w.shelf.connected
            ? (draft.dirty ? '已同步提交时的版本，后续编辑仍在本机。' : '草稿已同步')
            : '已保存在本机',
      );
    }
  });
  void preview({bool local = false}) => attempt(context, () async {
    capture();
    if (w.busy || choosing) return;
    await persist();
    final plan = local || !w.shelf.connected || w.conflict != null
        ? null
        : await w.prepare();
    if (!mounted) return;
    final selection = body.selection;
    final offset = scroll.hasClients ? scroll.offset : draft.scroll;
    FocusScope.of(context).unfocus();
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => Reader(w, plan)),
    );
    if (!mounted) return;
    w.preview = null;
    if (selection.isValid && selection.end <= body.text.length) {
      body.selection = selection;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && scroll.hasClients) {
        scroll.jumpTo(offset.clamp(0, scroll.position.maxScrollExtent));
      }
    });
  });

  void _insert(String left, [String right = '']) {
    if (w.frozen || composing) return;
    final current = body.value;
    final selection = current.selection;
    final start = selection.isValid
        ? selection.start
        : draft.anchor.clamp(0, current.text.length);
    final end = selection.isValid ? selection.end : start;
    final before = current.text.substring(start, end);
    final next = '$left$before$right';
    body.value = TextEditingValue(
      text: current.text.replaceRange(start, end, next),
      selection: TextSelection(
        baseOffset: start + left.length,
        extentOffset: end + left.length,
      ),
    );
    focus.requestFocus();
  }

  Future<void> _choose() async {
    if (choosing || w.busy || w.frozen) return;
    capture();
    setState(() => choosing = true);
    try {
      await pick(w);
    } finally {
      if (mounted) setState(() => choosing = false);
    }
  }

  void _album() => attempt(context, () async {
    capture();
    FocusScope.of(context).unfocus();
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => PhotoManager(w, _choose)),
    );
    if (mounted) await w.flush();
  });
  void _compare() async {
    final data = w.conflict;
    if (data == null) return;
    final fork = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => Comparison(draft, data)),
    );
    if (mounted && fork == true) widget.fork();
  }

  bool get _withReview =>
      !w.frozen &&
      w.conflict == null &&
      draft.pending == null &&
      (w.shelf.session?.account?.review == true || draft.undoReview != null);
  void _review([TextSelection? saved]) => attempt(context, () async {
    capture();
    if (choosing || w.busy || !_withReview) return;
    final selection = saved ?? body.selection;
    await w.flush();
    if (!mounted || !_withReview) return;
    FocusScope.of(context).unfocus();
    final result = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: (_) => ReviewPage(w, selection)),
    );
    if (mounted &&
        result != null &&
        w.conflict == null &&
        draft.pending == null &&
        w.local != LocalState.failed) {
      _report(result);
    }
  });

  void _more() => attempt(context, () async {
    capture();
    _remember();
    final url = w.shelf.original(draft.url);
    final selection = body.selection;
    final actions = <String, (IconData, String)>{
      if (post && !w.frozen) 'details': (Icons.sell_outlined, '分类与标签'),
      if (!w.frozen) 'photos': (Icons.photo_library_outlined, '图片与封面'),
      if (_withReview && !w.busy) 'review': (Icons.spellcheck_outlined, '选段校稿'),
      'check': (Icons.menu_book_outlined, '本机文本校阅'),
      if (url != null) 'original': (Icons.open_in_new, '查看已发布原文'),
      'copy': (Icons.copy, '复制 Markdown'),
      'share': (Icons.ios_share, '系统分享草稿'),
    };
    final result = await panel<String>(
      context,
      '稿件',
      (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '${draft.content.text.characters.length} 个字符 · ${draft.content.photos.length} 张图片 · ${w.status}',
            style: ctx.minor,
          ),
          const SizedBox(height: 10),
          for (final e in actions.entries)
            PaperRow(
              leading: Icon(e.value.$1),
              onTap: () => Navigator.pop(ctx, e.key),
              child: Text(e.value.$2),
            ),
        ],
      ),
    );
    if (!mounted) return;
    switch (result) {
      case 'photos':
        _album();
      case 'details':
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => Properties(w)),
        );
      case 'review':
        _review(selection);
      case 'check':
        preview(local: true);
      case 'original':
        await openPage(url!);
      case 'copy':
        await Clipboard.setData(
          ClipboardData(text: draft.content.exportMarkdown()),
        );
        if (mounted) {
          toast(
            context,
            '已复制 Markdown${draft.content.needsUpload ? '，不含待上传的照片' : ''}',
          );
        }
      case 'share':
        await shareText(context, draft.content.exportMarkdown());
    }
  });

  Widget? _notice() {
    if (w.local == LocalState.failed) {
      return Caption(
        '本机保存失败，请先复制稿件。',
        bad: true,
        retry: () => attempt(context, persist),
      );
    }
    if (w.published != null) {
      return Caption(
        '已发布到 ${w.shelf.site.host}',
        action: '查看原文',
        retry: () => attempt(context, () => openPage(Uri.parse(w.published!))),
      );
    }
    final op = draft.pending;
    if (op?.change != null && !w.busy) {
      return Caption(
        '上次校稿结果待核实，已保留原文。',
        bad: true,
        action: '核对回执',
        retry: () => attempt(context, () async {
          try {
            await w.check();
          } on Problem catch (e) {
            if (e.code != 'NO_RECEIPT' || !mounted) rethrow;
            final retry = await confirmAction(
              context,
              '仍未收到回执',
              const Text('可以稍后再查，或使用同一操作编号重试上次校稿。重试只会修改当时的私有草稿。'),
              '重试上次校稿',
            );
            if (mounted && retry && draft.pending == op) await w.retryReview();
          }
        }),
      );
    }
    if (op != null && !w.busy) {
      final retry = op.publishing && op.until <= nowSeconds;
      return Caption(
        op.publishing ? '发布结果待核实，请勿重复提交。' : '上次同步的结果待核实。',
        bad: true,
        action: retry ? '核对版本' : '核对回执',
        retry: () => attempt(context, () async {
          if (retry) {
            await w.recheckPublication();
          } else {
            await w.check();
          }
        }),
      );
    }
    if (w.conflict != null) {
      return Caption('已有新版，未覆盖你的修改。', retry: _compare, action: '核对修改');
    }
    if (w.error != null) return Caption(w.error!, bad: true);
    if (w.cached && !draft.dirty) return const Caption('离线副本。联网后同步时会核对版本。');
    return null;
  }

  Widget _tools(BuildContext ctx) {
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: ctx.rule)),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            Tool(
              '选择照片',
              Icons.add_photo_alternate_outlined,
              choosing || w.busy ? null : () => attempt(ctx, _choose),
            ),
            if (_withReview)
              Tool(
                '选段校稿',
                Icons.spellcheck_outlined,
                choosing || w.busy ? null : () => _review(),
              ),
            if (draft.content.photos.isNotEmpty)
              TextButton.icon(
                onPressed: w.busy || choosing ? null : _album,
                icon: const Icon(Icons.photo_library_outlined, size: 18),
                label: Text(
                  '${draft.content.photos.length} 张${draft.content.needsUpload ? ' · 待上传' : ''}',
                ),
              ),
            ValueListenableBuilder(
              valueListenable: undo,
              builder: (ctx, current, _) => Tool(
                '撤销',
                Icons.undo,
                current.canUndo
                    ? () {
                        if (!composing) undo.undo();
                      }
                    : null,
              ),
            ),
            ValueListenableBuilder(
              valueListenable: undo,
              builder: (ctx, current, _) => Tool(
                '重做',
                Icons.redo,
                current.canRedo
                    ? () {
                        if (!composing) undo.redo();
                      }
                    : null,
              ),
            ),
            if (post) ...[
              Tool('加粗', Icons.format_bold, () => _insert('**', '**')),
              Tool('二级标题', Icons.title, () => _insert('## ')),
              Tool('引用', Icons.format_quote, () => _insert('> ')),
              Tool('列表', Icons.format_list_bulleted, () => _insert('- ')),
              Tool('插入链接', Icons.link, () => _insert('[', '](https://)')),
              Tool('行内代码', Icons.code, () => _insert('`', '`')),
            ],
          ],
        ),
      ),
    );
  }

  Widget _content(BuildContext context, BoxConstraints size) {
    final tight =
        size.maxHeight < 280 || size.maxHeight < 410 && context.scale > 1.45;
    final compact = size.maxHeight < 192;
    final locked = w.frozen || choosing;
    final status = _notice();
    final margin = size.maxWidth > 540 ? 34.0 : 18.0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Bar(
          (w.busy ||
                  w.local != LocalState.saved ||
                  draft.pending != null ||
                  w.frozen ||
                  w.error != null ||
                  w.conflict != null)
              ? w.status
              : _feedback ?? w.status,
          leading: Tool(
            '返回列表',
            Icons.arrow_back,
            choosing ? null : widget.back,
          ),
          tools: [
            if (!w.frozen)
              Tool(
                w.shelf.connected ? '同步草稿' : '保存到本机',
                Icons.save_outlined,
                w.busy || choosing || w.conflict != null ? null : save,
              ),
            if (!w.frozen)
              Tool(
                '预览',
                Icons.visibility_outlined,
                w.busy || choosing ? null : preview,
              ),
            Tool('稿件选项', Icons.more_horiz, choosing ? null : _more),
          ],
        ),
        if (status != null && !compact)
          ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: size.maxHeight * (tight ? 0.24 : 0.31),
            ),
            child: SingleChildScrollView(primary: false, child: status),
          ),
        if (w.busy || choosing) const LinearProgressIndicator(minHeight: 2),
        Expanded(
          child: Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 850),
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: margin),
                child: LayoutBuilder(
                  builder: (ctx, bodySize) {
                    final titleHeight = 56 * ctx.scale;
                    final showTitle =
                        post &&
                        (titleFocus.hasFocus ||
                            bodySize.maxHeight > titleHeight + 86);
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (showTitle)
                          ConstrainedBox(
                            constraints: BoxConstraints(
                              maxHeight: bodySize.maxHeight,
                            ),
                            child: Semantics(
                              label: '文章标题',
                              child: TextField(
                                controller: title,
                                focusNode: titleFocus,
                                readOnly: locked,
                                key: const ValueKey('title'),
                                textInputAction: TextInputAction.next,
                                onSubmitted: (_) {
                                  if (!composing) focus.requestFocus();
                                },
                                style: ctx.titleFace(tight ? 20 : 25),
                                decoration: InputDecoration(
                                  hintText: '文章标题',
                                  hintStyle: ctx
                                      .titleFace(tight ? 20 : 25)
                                      .copyWith(color: ctx.quiet),
                                  isDense: true,
                                  filled: false,
                                  border: InputBorder.none,
                                  enabledBorder: InputBorder.none,
                                  contentPadding: EdgeInsets.only(
                                    top: tight ? 6 : 20,
                                    bottom: 10,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        Expanded(
                          child: Semantics(
                            label: post ? '文章正文' : '说说正文',
                            child: TextField(
                              controller: body,
                              focusNode: focus,
                              undoController: undo,
                              scrollController: scroll,
                              readOnly: locked,
                              key: const ValueKey('body'),
                              textAlignVertical: TextAlignVertical.top,
                              keyboardType: TextInputType.multiline,
                              textInputAction: TextInputAction.newline,
                              maxLines: null,
                              minLines: null,
                              expands: true,
                              smartDashesType: SmartDashesType.disabled,
                              smartQuotesType: SmartQuotesType.disabled,
                              autocorrect: false,
                              style: TextStyle(
                                fontSize: 17,
                                height: 1.77,
                                color: ctx.ink.onSurface,
                              ),
                              decoration: InputDecoration(
                                hintText: post ? '写下正文…' : '这一刻，想记点什么？',
                                hintMaxLines: 2,
                                hintStyle: TextStyle(
                                  color: ctx.quiet,
                                  height: 1.77,
                                  fontSize: 17,
                                ),
                                isDense: true,
                                filled: false,
                                border: InputBorder.none,
                                enabledBorder: InputBorder.none,
                                contentPadding: EdgeInsets.only(
                                  top: post ? 4 : 20,
                                  bottom: tight ? 8 : 32,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ),
            ),
          ),
        ),
        if (!w.frozen && !compact) _tools(context),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final paper = ColoredBox(
      color: context.paper,
      child: LayoutBuilder(builder: _content),
    );
    if (!Platform.isMacOS) return paper;
    return DropTarget(
      enable: !w.frozen && !choosing && !w.busy,
      onDragEntered: (_) => setState(() => dragging = true),
      onDragExited: (_) => setState(() => dragging = false),
      onDragDone: (details) {
        setState(() => dragging = false);
        attempt(context, () async {
          capture();
          setState(() => choosing = true);
          try {
            await attach(w, details.files);
          } finally {
            if (mounted) setState(() => choosing = false);
          }
        });
      },
      child: Stack(
        fit: StackFit.expand,
        children: [
          paper,
          if (dragging)
            IgnorePointer(
              child: ColoredBox(
                color: context.ink.primaryContainer.withValues(alpha: 0.95),
                child: Center(
                  child: Text('松开以添加照片', style: context.titleFace(22)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
