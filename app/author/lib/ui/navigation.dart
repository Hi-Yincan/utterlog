import 'package:material_ui/material_ui.dart';

import 'kit.dart';

const tabs = ['今天', '内容', '新建', '评论', '站点'];
const icons = [
  Icons.today_outlined,
  Icons.library_books_outlined,
  Icons.add,
  Icons.chat_bubble_outline,
  Icons.tune_outlined,
];

class Navigation extends StatelessWidget {
  const Navigation({
    super.key,
    required this.current,
    required this.choose,
    this.vertical = false,
    this.expanded = false,
    this.toggle,
  });
  final int current;
  final ValueChanged<int> choose;
  final bool vertical;
  final bool expanded;
  final VoidCallback? toggle;
  @override
  Widget build(BuildContext context) {
    final short = !vertical && MediaQuery.sizeOf(context).height < 400;
    Widget item(int index) {
      final active = index == current;
      final create = index == 2;
      final color = active || create ? context.ink.primary : context.quiet;
      final icon = Icon(icons[index], size: create ? 26 : 21, color: color);
      final label = Text(
        tabs[index],
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: vertical ? 15 : 12,
          fontWeight: active ? FontWeight.w700 : FontWeight.w500,
          color: color,
        ),
      );
      return Tooltip(
        key: ValueKey('nav-$index'),
        message: tabs[index],
        excludeFromSemantics: true,
        child: Semantics(
          label: tabs[index],
          button: true,
          selected: active,
          child: InkWell(
            onTap: () => choose(index),
            child: ExcludeSemantics(
              child: Container(
                constraints: const BoxConstraints(minHeight: 50, minWidth: 48),
                alignment: Alignment.center,
                decoration: vertical && active
                    ? BoxDecoration(
                        color: context.ink.primaryContainer,
                        border: Border(
                          left: BorderSide(color: color, width: 3),
                        ),
                      )
                    : null,
                padding: EdgeInsets.symmetric(
                  vertical: short ? 5 : 8,
                  horizontal: vertical && expanded ? 16 : 0,
                ),
                child: vertical && expanded
                    ? Row(
                        children: [
                          SizedBox(width: 26, child: icon),
                          const SizedBox(width: 12),
                          Expanded(child: label),
                        ],
                      )
                    : Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          icon,
                          if (!vertical && !short) ...[
                            const SizedBox(height: 3),
                            label,
                          ],
                        ],
                      ),
              ),
            ),
          ),
        ),
      );
    }

    if (vertical) {
      return Material(
        color: context.paper,
        child: Container(
          width: expanded ? 186 : 66,
          decoration: BoxDecoration(
            border: Border(right: BorderSide(color: context.rule)),
          ),
          child: ListView(
            primary: false,
            children: [
              const SizedBox(height: 6),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (toggle != null)
                    Tool(
                      expanded ? '收起侧栏' : '展开侧栏',
                      Icons.view_sidebar_outlined,
                      toggle,
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Icon(
                        Icons.auto_stories_outlined,
                        color: context.ink.primary,
                        semanticLabel: 'Utterlog',
                      ),
                    ),
                  if (expanded)
                    Expanded(
                      child: Text(
                        'Utterlog',
                        style: context.titleFace(19),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 16),
              for (int i = 0; i < tabs.length; i++) item(i),
            ],
          ),
        ),
      );
    }
    return Material(
      color: context.paper,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: context.rule)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                for (int i = 0; i < tabs.length; i++) Expanded(child: item(i)),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
