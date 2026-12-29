import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../api/transport.dart';

extension Paper on BuildContext {
  ColorScheme get ink => Theme.of(this).colorScheme;
  Color get quiet => ink.onSurfaceVariant;
  Color get rule => ink.outlineVariant;
  Color get paper => ink.surface;
  Color get ground => Theme.of(this).scaffoldBackgroundColor;
  double get scale => MediaQuery.textScalerOf(this).scale(16) / 16;
  bool get reduced => MediaQuery.disableAnimationsOf(this);
  TextStyle titleFace(double size) => TextStyle(
    color: ink.onSurface,
    fontFamily: 'Georgia',
    fontFamilyFallback: const ['Songti SC', 'Noto Serif CJK SC', 'serif'],
    fontSize: size,
    fontWeight: FontWeight.w600,
    height: 1.33,
  );
  TextStyle get minor => TextStyle(fontSize: 13, height: 1.5, color: quiet);
}

ThemeData paperTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  final ink = ColorScheme.fromSeed(
    seedColor: const Color(0xff185e49),
    brightness: brightness,
    primary: dark ? const Color(0xffa1dbc0) : const Color(0xff185e49),
    onPrimary: dark ? const Color(0xff113426) : Colors.white,
    primaryContainer: dark ? const Color(0xff243d31) : const Color(0xffe3eee6),
    onPrimaryContainer: dark
        ? const Color(0xffb4d7c2)
        : const Color(0xff275440),
    surface: dark ? const Color(0xff202522) : Colors.white,
    onSurface: dark ? const Color(0xffe8ede8) : const Color(0xff202721),
    surfaceContainer: dark ? const Color(0xff2a302c) : const Color(0xffeeefea),
    onSurfaceVariant: dark ? const Color(0xffacb6ad) : const Color(0xff626b63),
    outlineVariant: dark ? const Color(0xff363d38) : const Color(0xffdde1da),
    error: dark ? const Color(0xffffa58e) : const Color(0xffa43826),
  );
  const shape = RoundedRectangleBorder(
    borderRadius: BorderRadius.all(Radius.circular(6)),
  );
  const size = Size(48, 48);
  const action = TextStyle(fontSize: 15, fontWeight: FontWeight.w600);
  return ThemeData(
    colorScheme: ink,
    fontFamilyFallback: const ['PingFang SC', 'Noto Sans CJK SC', 'sans-serif'],
    scaffoldBackgroundColor: dark
        ? const Color(0xff181b19)
        : const Color(0xfff8f8f5),
    dividerTheme: DividerThemeData(
      color: ink.outlineVariant,
      space: 1,
      thickness: 1,
    ),
    iconTheme: IconThemeData(color: ink.onSurface, size: 21),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        minimumSize: size,
        shape: shape,
        iconSize: 21,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: size,
        shape: shape,
        textStyle: action,
        padding: const EdgeInsets.symmetric(horizontal: 17, vertical: 10),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: size,
        shape: shape,
        textStyle: action,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: size,
        shape: shape,
        textStyle: action,
        padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 10),
      ),
    ),
    inputDecorationTheme: InputDecorationThemeData(
      filled: true,
      fillColor: ink.surface,
      hintStyle: TextStyle(color: ink.onSurfaceVariant),
      contentPadding: const EdgeInsets.all(14),
      enabledBorder: OutlineInputBorder(
        borderSide: BorderSide(color: ink.outlineVariant),
        borderRadius: BorderRadius.circular(6),
      ),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(6)),
    ),
    tooltipTheme: const TooltipThemeData(
      waitDuration: Duration(milliseconds: 420),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: ink.surface,
      showDragHandle: false,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(14)),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: ink.onSurface,
      contentTextStyle: TextStyle(color: ink.surface, fontSize: 15),
      behavior: SnackBarBehavior.floating,
    ),
  );
}

class Tool extends StatelessWidget {
  const Tool(
    this.label,
    this.symbol,
    this.action, {
    super.key,
    this.active = false,
  });
  final String label;
  final IconData symbol;
  final VoidCallback? action;
  final bool active;
  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: label,
    onPressed: action,
    // iOS already appends Flutter's tooltip to the accessibility label.
    // AppKit and Android need a name on the icon even without a visible tip.
    icon: Icon(
      symbol,
      semanticLabel: Theme.of(context).platform == TargetPlatform.iOS
          ? null
          : label,
    ),
    color: active ? context.ink.primary : context.ink.onSurface,
  );
}

class Bar extends StatelessWidget {
  const Bar(
    this.title, {
    super.key,
    this.leading,
    this.tools = const [],
    this.detail,
  });
  final String title;
  final Widget? leading;
  final List<Widget> tools;
  final String? detail;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: context.paper,
      border: Border(bottom: BorderSide(color: context.rule)),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
      child: Row(
        children: [
          leading ?? const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w600,
                      color: context.ink.onSurface,
                    ),
                  ),
                ),
                if (detail != null)
                  Text(
                    detail!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: context.minor,
                  ),
              ],
            ),
          ),
          ...tools,
        ],
      ),
    ),
  );
}

class GroupTitle extends StatelessWidget {
  const GroupTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 18, bottom: 6),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              text,
              style: TextStyle(
                fontWeight: FontWeight.w600,
                fontSize: 15,
                color: context.quiet,
              ),
            ),
          ),
        ),
        ?trailing,
      ],
    ),
  );
}

class PaperRow extends StatelessWidget {
  const PaperRow({
    super.key,
    required this.child,
    this.onTap,
    this.leading,
    this.trailing,
    this.selected = false,
    this.padding = const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    this.tail = true,
  });
  final Widget child;
  final VoidCallback? onTap;
  final Widget? leading;
  final Widget? trailing;
  final bool selected;
  final EdgeInsets padding;
  final bool tail;
  @override
  Widget build(BuildContext context) => Material(
    color: selected ? context.ink.primaryContainer : context.paper,
    child: Semantics(
      button: onTap == null ? null : true,
      selected: selected ? true : null,
      child: InkWell(
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 52),
          padding: padding,
          decoration: tail
              ? BoxDecoration(
                  border: Border(
                    bottom: BorderSide(color: context.rule, width: 0.7),
                  ),
                )
              : null,
          child: Row(
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 12)],
              Expanded(child: child),
              if (trailing != null) ...[
                const SizedBox(width: 8),
                trailing!,
              ] else if (onTap != null)
                Icon(Icons.chevron_right, size: 20, color: context.quiet),
            ],
          ),
        ),
      ),
    ),
  );
}

class Caption extends StatelessWidget {
  const Caption(
    this.message, {
    super.key,
    this.bad = false,
    this.retry,
    this.action = '重试',
  });
  final String message;
  final bool bad;
  final VoidCallback? retry;
  final String action;
  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      color: bad ? context.ink.errorContainer : context.ink.primaryContainer,
      child: Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 8,
        children: [
          Text(
            message,
            style: TextStyle(
              fontSize: 14,
              height: 1.5,
              color: bad
                  ? context.ink.onErrorContainer
                  : context.ink.onPrimaryContainer,
            ),
          ),
          if (retry != null) TextButton(onPressed: retry, child: Text(action)),
        ],
      ),
    ),
  );
}

class ColumnPage extends StatelessWidget {
  const ColumnPage(
    this.children, {
    super.key,
    this.width = 760,
    this.onRefresh,
    this.controller,
    this.storage,
  });
  final double width;
  final List<Widget> children;
  final Future<void> Function()? onRefresh;
  final ScrollController? controller;
  final String? storage;
  @override
  Widget build(BuildContext context) {
    final page = LayoutBuilder(
      builder: (context, size) {
        final inset = math.min(36.0, math.max(15.0, size.maxWidth * 0.05));
        return Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: width),
            child: ListView(
              key: storage == null ? null : PageStorageKey(storage),
              controller: controller,
              primary: false,
              padding: EdgeInsets.fromLTRB(inset, 16, inset, 36),
              physics: const AlwaysScrollableScrollPhysics(),
              children: children,
            ),
          ),
        );
      },
    );
    return onRefresh == null
        ? page
        : RefreshIndicator(onRefresh: onRefresh!, child: page);
  }
}

class PlaceholderPage extends StatelessWidget {
  const PlaceholderPage(
    this.title,
    this.body, {
    super.key,
    this.icon = Icons.notes_outlined,
    this.action,
  });
  final String title;
  final String body;
  final IconData icon;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 30),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 31, color: context.ink.primary),
        const SizedBox(height: 14),
        Text(title, textAlign: TextAlign.center, style: context.titleFace(20)),
        const SizedBox(height: 6),
        Text(body, textAlign: TextAlign.center, style: context.minor),
        if (action != null) ...[const SizedBox(height: 20), action!],
      ],
    ),
  );
}

void toast(BuildContext context, String message) {
  if (!context.mounted) return;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

Future<void> attempt(
  BuildContext context,
  Future<void> Function() action,
) async {
  try {
    await action();
  } catch (e) {
    if (context.mounted) toast(context, explain(e));
  }
}

String dateText(int seconds, {bool time = false}) {
  final d = DateTime.fromMillisecondsSinceEpoch(seconds * 1000);
  String two(int v) => v.toString().padLeft(2, '0');
  final date =
      '${d.year == DateTime.now().year ? '' : '${d.year} 年 '}${d.month} 月 ${d.day} 日';
  return time ? '$date  ${two(d.hour)}:${two(d.minute)}' : date;
}

String byteText(int n) => n >= 1024 * 1024
    ? '${(n / 1024 / 1024).toStringAsFixed(1)} MB'
    : '${(n / 1024).ceil()} KB';

/// Actions are in the same scroll view as the explanation. Short landscape
/// viewports, a keyboard and very large text can always reach both buttons.
Future<T?> panel<T>(
  BuildContext context,
  String title,
  Widget Function(BuildContext) body,
) {
  final desktop = MediaQuery.sizeOf(context).width >= 720;
  Widget contents(BuildContext ctx) => SingleChildScrollView(
    padding: EdgeInsets.fromLTRB(
      22,
      20,
      22,
      22 + (desktop ? 0 : MediaQuery.viewInsetsOf(ctx).bottom),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(title, style: ctx.titleFace(22)),
              ),
            ),
            Tool('关闭', Icons.close, () => Navigator.of(ctx).pop()),
          ],
        ),
        const SizedBox(height: 14),
        body(ctx),
      ],
    ),
  );
  if (desktop) {
    return showDialog<T>(
      context: context,
      builder: (ctx) => Dialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        backgroundColor: ctx.paper,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 490),
          child: contents(ctx),
        ),
      ),
    );
  }
  return showModalBottomSheet<T>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    builder: (ctx) => SafeArea(top: false, child: contents(ctx)),
  );
}

Future<bool> confirmAction(
  BuildContext context,
  String title,
  Widget explanation,
  String action, {
  bool destructive = false,
}) async {
  return await panel<bool>(
        context,
        title,
        (ctx) => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            explanation,
            const SizedBox(height: 24),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              style: destructive
                  ? FilledButton.styleFrom(
                      backgroundColor: ctx.ink.error,
                      foregroundColor: ctx.ink.onError,
                    )
                  : null,
              child: Text(action, textAlign: TextAlign.center),
            ),
            const SizedBox(height: 6),
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('取消'),
            ),
          ],
        ),
      ) ??
      false;
}
