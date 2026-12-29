import 'dart:convert';

import 'transport.dart';

/// Only translate progress into local labels. The stream cannot present
/// markup, change document state, execute tools, or enable an action.
class RunEvents {
  RunEvents(this.runId, this.threadId, this.notify);
  final String runId;
  final String threadId;
  final void Function(String message) notify;
  int _cursor = 0;
  int get cursor => _cursor;
  bool _done = false;
  ProgressFeed get feed => (after: cursor, receive: _read);
  static const _labels = {
    'RUN_STARTED': '已接收选段',
    'STEP_STARTED': '正在检查选段',
    'STEP_FINISHED': '正在核对修改范围',
    'RUN_FINISHED': '正在读取建议',
    'RUN_ERROR': '正在核对任务状态',
  };

  Future<void> _read(Stream<List<int>> bytes) async {
    var total = 0;
    final chunks = bytes.map((chunk) {
      total += chunk.length;
      if (total > 131072) throw const Problem.invalid();
      return chunk;
    });
    int? id;
    final lines = <String>[];
    await for (final line
        in chunks.transform(utf8.decoder).transform(const LineSplitter())) {
      if (line.startsWith('id:')) {
        if (id != null) throw const Problem.invalid();
        final value = line.substring(3).trim();
        if (!RegExp(r'^[1-9][0-9]{0,5}$').hasMatch(value)) {
          throw const Problem.invalid();
        }
        id = int.parse(value);
      } else if (line.startsWith('data:')) {
        lines.add(line.substring(5).trimLeft());
      } else if (line.isEmpty) {
        if (lines.isEmpty && id == null) continue;
        if (_done || lines.isEmpty || id != _cursor + 1) {
          throw const Problem.invalid();
        }
        final event = object(jsonDecode(lines.join('\n')));
        final type = string(event['type']);
        final scoped = type == 'RUN_STARTED' || type == 'RUN_FINISHED';
        if ((scoped || event.containsKey('runId')) && event['runId'] != runId ||
            (scoped || event.containsKey('threadId')) &&
                event['threadId'] != threadId ||
            (_cursor == 0) != (type == 'RUN_STARTED')) {
          throw const Problem.invalid();
        }
        _cursor++;
        final label = _labels[type];
        _done = type == 'RUN_FINISHED' || type == 'RUN_ERROR';
        if (label != null) notify(label);
        id = null;
        lines.clear();
      }
    }
    if (!_done || id != null || lines.isNotEmpty) throw const Problem.invalid();
  }
}
