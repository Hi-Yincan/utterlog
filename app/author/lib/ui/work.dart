import 'package:material_ui/material_ui.dart';

import '../model/draft.dart';
import '../model/reply.dart';
import '../model/shelf.dart';
import 'kit.dart';

typedef Filter = ({String? kind, String? status});
const Filter everything = (kind: null, status: null);

/// Actions available to the list pane. Editors operate on one specific draft.
class Work {
  const Work({
    required this.shelf,
    required this.revision,
    required this.selected,
    required this.open,
    required this.comment,
    required this.newDraft,
    required this.browse,
    required this.inbox,
    required this.refresh,
    required this.message,
  });
  final Shelf shelf;
  final int revision;
  final String? selected;
  final ValueChanged<LibraryItem> open;
  final ValueChanged<ThreadId> comment;
  final VoidCallback newDraft;
  final ValueChanged<Filter> browse;
  final ValueChanged<String> inbox;
  final VoidCallback refresh;
  final String? message;
}

class ShelfRow extends StatelessWidget {
  const ShelfRow(
    this.item,
    this.work, {
    super.key,
    this.onTap,
    this.showStatus = true,
  });
  final LibraryItem item;
  final Work work;
  final VoidCallback? onTap;
  final bool showStatus;
  @override
  Widget build(BuildContext context) {
    final status = item.local
        ? '本机待同步'
        : item.url == null
        ? '草稿'
        : item.changed
        ? '修改待发布'
        : '已发布';
    return PaperRow(
      selected: item.id != null && item.id == work.selected,
      onTap: onTap ?? () => work.open(item),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            item.label,
            style: context.titleFace(18),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          if (item.title.isNotEmpty && item.excerpt.trim().isNotEmpty) ...[
            const SizedBox(height: 5),
            Text(
              item.excerpt.trim(),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                height: 1.55,
                color: context.quiet,
                fontSize: 14,
              ),
            ),
          ],
          const SizedBox(height: 9),
          Wrap(
            spacing: 10,
            runSpacing: 3,
            children: [
              Text(kindLabel(item.kind), style: context.minor),
              if (showStatus)
                Text(
                  status,
                  style: context.minor.copyWith(
                    color: item.changed || item.local
                        ? context.ink.primary
                        : context.quiet,
                  ),
                ),
              Text(dateText(item.updated ~/ 1000), style: context.minor),
            ],
          ),
        ],
      ),
    );
  }
}
