import 'package:characters/characters.dart';

import '../api/endpoints.dart';
import '../api/events.dart';
import '../api/transport.dart';
import 'draft.dart';
import 'edit.dart';
import 'writer.dart';

/// Flutter selections already use the UTF-16 coordinates of the stored string.
/// Preserve CRLF and combining characters rather than normalizing the draft.
String selectedText(String value, int start, int end) {
  if (start < 0 || start >= end || end > value.length) {
    throw const Problem('请在正文中选中一段文字。');
  }
  if (end - start > 3000) throw const Problem('选段过长，请分成较短的段落检查。');
  final text = value.substring(start, end);
  if (text.trim().isEmpty ||
      text != CharacterRange.at(value, start, end).currentCharacters.string) {
    throw const Problem('请选中完整文字，避免截断组合字符。');
  }
  return text;
}

const phases = <String, String>{
  'running': '正在检查，可以稍后回来继续。',
  'pending': '检查完成。请选择保留原句或带回编辑器。',
  'ready': '已带回编辑器，确认后才会修改私有草稿。',
  'unchanged': '这段文字没有命中站内规则。',
  'declined': '已保留原句。',
  'stopped': '本次检查已停止。',
  'applied': '建议已处理。请以当前工作副本为准。',
  'expired': '建议已过期，请重新检查。',
  'interrupted': '检查中断，可以重新发起。',
  'stale': '稿件已有新版，请先核对版本。',
};

class Run {
  Run._(
    this.id,
    this.thread,
    this.document,
    this.revision,
    this.start,
    this.end,
    this.phase,
    this.until,
    this.interrupt,
    this.proposal,
  );
  factory Run.read(Json row, String document) {
    final phase = string(row['phase']);
    final from = number(row['start']), to = number(row['end']);
    final interrupt = row['interruptId'] == null
        ? null
        : idOf(row['interruptId']);
    final proposal = row['proposalId'] == null ? null : idOf(row['proposalId']);
    if (!phases.containsKey(phase) ||
        row['documentId'] != document ||
        row['parentRunId'] != null ||
        from >= to ||
        to - from > 3000 ||
        to > 400000 ||
        (phase == 'pending') != (interrupt != null) ||
        (phase == 'pending' || phase == 'ready') != (proposal != null)) {
      throw const Problem.invalid();
    }
    return Run._(
      idOf(row['runId']),
      idOf(row['threadId']),
      document,
      number(row['revision'], minimum: 1),
      from,
      to,
      phase,
      number(row['expiresAt'], minimum: 1),
      interrupt,
      proposal,
    );
  }
  final String id, thread, document, phase;
  final String? interrupt, proposal;
  final int revision, start, end, until;
  bool get active => phase == 'running' || proposal != null;
  String get status => phases[phase]!;
}

/// Offsets refer to the selection, not to repeated words elsewhere in the draft.
class ReviewChange {
  const ReviewChange._(
    this.start,
    this.end,
    this.before,
    this.after,
    this.reason,
  );
  final int start, end;
  final String before, after, reason;
  static List<ReviewChange> read(Object? raw, ReviewEdit edit) {
    // Older proposals only contain a single replacement.
    if (raw == null) return const [];
    if (raw is! List || raw.isEmpty || raw.length > 24) {
      throw const Problem.invalid();
    }
    final result = <ReviewChange>[];
    var cursor = 0;
    final combined = StringBuffer();
    for (final row in objects(raw)) {
      final start = number(row['start']), end = number(row['end']);
      final after = string(row['replacement']), reason = string(row['reason']);
      if (start < cursor ||
          end <= start ||
          end > edit.before.length ||
          after.isEmpty ||
          after.length > 6000 ||
          reason.length > 240 ||
          after.contains('\u0000')) {
        throw const Problem.invalid();
      }
      final before = selectedText(edit.before, start, end);
      if (before == after) throw const Problem.invalid();
      result.add(ReviewChange._(start, end, before, after, reason));
      combined
        ..write(edit.before.substring(cursor, start))
        ..write(after);
      cursor = end;
    }
    combined.write(edit.before.substring(cursor));
    if (combined.toString() != edit.after) throw const Problem.invalid();
    return List.unmodifiable(result);
  }
}

typedef ReviewFragment = ({String before, String after});

class Review {
  Review._(
    this.run, {
    this.change,
    this.reason,
    this.applicable = false,
    this.changes = const [],
    this.truncated = false,
  });
  final Run run;
  final ReviewEdit? change;
  final String? reason;
  final bool applicable, truncated;
  final List<ReviewChange> changes;
  bool get waiting => run.phase == 'pending';
  bool get ready => run.phase == 'ready';
  bool get selectable => waiting && applicable && changes.length > 1;

  // The preview, copyable text and the handoff check use the same pieces.
  List<ReviewFragment> fragments(List<int>? include) {
    final edit = change;
    if (edit == null) throw const Problem.invalid();
    if (changes.isEmpty) {
      if (include != null) throw const Problem.invalid();
      return [(before: edit.before, after: edit.after)];
    }
    final result = <ReviewFragment>[];
    var previous = -1, cursor = 0;
    void unchanged(int end) {
      if (end <= cursor) return;
      final text = edit.before.substring(cursor, end);
      result.add((before: text, after: text));
    }

    for (final i in include ?? Iterable<int>.generate(changes.length)) {
      if (i <= previous || i >= changes.length) throw const Problem.invalid();
      final item = changes[i];
      unchanged(item.start);
      result.add((before: item.before, after: item.after));
      cursor = item.end;
      previous = i;
    }
    unchanged(edit.before.length);
    return result;
  }

  String preview(List<int> include) =>
      fragments(include).map((e) => e.after).join();
}

typedef ReviewProgress = void Function(String runId, String label);

/// The event stream describes progress only. Re-read the authenticated
/// snapshot and proposal before every decision. Only Writer may change text.
class Proofreader {
  Proofreader(this.writer);
  final Writer writer;
  Draft get _draft => writer.draft;
  bool get enabled => writer.shelf.session?.account?.review == true;
  bool get synced => !_draft.unsynced && _draft.revision > 0;
  void _check({int? revision}) {
    if (!enabled) throw const Problem('站点未启用选段校稿。');
    if (writer.frozen ||
        writer.conflict != null ||
        writer.busy ||
        _draft.pending != null ||
        revision != null && (!synced || _draft.revision != revision)) {
      throw const Problem('稿件已有变化，请先核对当前版本。');
    }
  }

  Future<Review> _inspect(Run run) async {
    if (run.proposal == null) return Review._(run);
    _check(revision: run.revision);
    final json = object(
      await writer.shelf.api.call(Endpoint.suggestion, params: {'id': run.id}),
    );
    _check(revision: run.revision);
    final edit = ReviewEdit.read({
      'id': json['id'],
      'start': run.start,
      'before': json['original'],
      'after': json['replacement'],
      'undo': false,
    });
    if (edit.id != run.proposal ||
        edit.before != selectedText(_draft.content.text, run.start, run.end)) {
      throw const Problem('原句与建议不匹配，已停止本次校稿。');
    }
    return Review._(
      run,
      change: edit,
      reason: string(json['reason']),
      applicable: flag(json['applicable']),
      changes: ReviewChange.read(json['changes'], edit),
      truncated: json.containsKey('truncated') && flag(json['truncated']),
    );
  }

  Future<Review?> latest() async {
    _check();
    if (!synced) throw const Problem('请先同步这份稿件。');
    final rows = objects(
      await writer.shelf.api.call(
        Endpoint.runs,
        query: {'documentId': _draft.id},
      ),
    );
    final tasks = rows.map((e) => Run.read(e, _draft.id)).toList();
    if (tasks.isEmpty) return null;
    return _inspect(
      tasks.firstWhere((s) => s.active, orElse: () => tasks.first),
    );
  }

  Future<Review> _load(String id, {bool stop = false}) async {
    _check();
    final run = Run.read(
      object(
        await writer.shelf.api.call(
          stop ? Endpoint.stopRun : Endpoint.run,
          params: {'id': idOf(id)},
        ),
      ),
      _draft.id,
    );
    if (run.id != id) throw const Problem.invalid();
    return _inspect(run);
  }

  Future<Review> stop(String id) => _load(id, stop: true);
  Future<Review> refresh(String id) => _load(id);

  Future<Review> start(int start, int end, {ReviewProgress? progress}) async {
    _check();
    final prior = _draft.content.text;
    selectedText(prior, start, end);
    if (!synced) await writer.save();
    _check(revision: _draft.revision);
    if (_draft.content.text != prior) throw const Problem('正文已有变化，请重新选择。');
    return _run(start, end, progress);
  }

  void _matching(Review review) {
    final run = review.run;
    _check(revision: run.revision);
    if (run.until <= nowSeconds ||
        run.document != _draft.id ||
        run.proposal != review.change?.id ||
        selectedText(_draft.content.text, run.start, run.end) !=
            review.change?.before) {
      throw const Problem('该建议已失效，请重新检查。');
    }
  }

  Future<Review> choose(
    Review review, {
    required bool bringBack,
    List<int>? include,
    ReviewProgress? progress,
  }) async {
    _matching(review);
    final run = review.run;
    if (!review.waiting ||
        bringBack && !review.applicable ||
        (include != null &&
            (!review.selectable || !bringBack || include.isEmpty)) ||
        (review.selectable && bringBack && include == null)) {
      throw const Problem('这项建议不能带回编辑器。');
    }
    return _run(
      run.start,
      run.end,
      progress,
      previous: review,
      choice: bringBack ? 'editor' : 'keep',
      include: include == null ? null : List<int>.unmodifiable(include),
    );
  }

  Future<Review> _run(
    int start,
    int end,
    ReviewProgress? notify, {
    Review? previous,
    String? choice,
    List<int>? include,
  }) async {
    final expected = include == null
        ? previous?.change?.after
        : previous!.preview(include);
    final partial =
        include != null && include.length < previous!.changes.length;
    final parent = previous?.run;
    final id = newKey(), thread = parent?.thread ?? newKey();
    final root = parent?.id ?? id;
    final revision = _draft.revision;
    final input = <String, dynamic>{
      'runId': id,
      'threadId': thread,
      'protocolVersion': '1.0',
      'state': {},
      'messages': [],
      'tools': [],
      'context': [],
      'forwardedProps': {
        if (parent == null)
          'selection': {
            'documentId': _draft.id,
            'revision': revision,
            'start': start,
            'end': end,
          },
      },
      if (parent != null) ...{
        'parentRunId': root,
        'resume': [
          {
            'interruptId': parent.interrupt,
            'status': 'resolved',
            'payload': {'choice': choice, 'include': ?include},
          },
        ],
      },
    };
    final stream = RunEvents(id, thread, (label) => notify?.call(root, label));
    final api = writer.shelf.api;
    try {
      await api.call(Endpoint.startRun, body: input, feed: stream.feed);
    } on Problem catch (e) {
      if (!e.uncertain) rethrow;
      // Never replay a potentially accepted POST. Fetch only missing events,
      // then rely on the authoritative snapshot even if the stream is gone.
      try {
        await api.call(Endpoint.events, params: {'id': id}, feed: stream.feed);
      } on Problem catch (replay) {
        if (replay.status == 401 || replay.status == 403) rethrow;
      }
    }
    final next = await _load(root);
    final run = next.run;
    if (run.thread != thread ||
        run.revision != revision ||
        run.start != start ||
        run.end != end) {
      throw const Problem.invalid();
    }
    if (previous != null && run.active) {
      // A subset is a new proposal. Never confirm the earlier, larger edit.
      final idChanged = previous.change?.id != next.change?.id;
      final shouldRotate = partial && next.ready;
      final replacement = next.ready ? expected : previous.change?.after;
      if ((next.ready && choice != 'editor') ||
          idChanged != shouldRotate ||
          previous.change?.before != next.change?.before ||
          replacement != next.change?.after) {
        throw const Problem.invalid();
      }
    }
    return next;
  }

  Future<void> apply(Review review) async {
    _matching(review);
    if (!review.ready || !review.applicable || review.change == null) {
      throw const Problem('请先带回编辑器并核对建议。');
    }
    await writer.revise(review.change!, review.run.revision);
  }

  Future<void> undo() async {
    final edit = _draft.undoReview;
    if (edit == null || !edit.undo) throw const Problem('没有可以撤销的校稿。');
    await writer.revise(edit, _draft.revision);
  }
}
