import '../api/transport.dart';

/// A single authorized splice on a specific working copy. Only its proposal ID
/// and operation name cross the wire. The original text stays in local storage.
class ReviewEdit {
  const ReviewEdit._(this.id, this.start, this.before, this.after, this.undo);

  factory ReviewEdit.read(Json input) {
    final id = idOf(input['id']);
    final start = number(input['start']);
    final before = string(input['before']);
    final after = string(input['after']);
    final undo = flag(input['undo']);
    if (before == after ||
        before.trim().isEmpty ||
        after.trim().isEmpty ||
        before.length > (undo ? 6000 : 3000) ||
        after.length > (undo ? 3000 : 6000) ||
        before.contains('\u0000') ||
        after.contains('\u0000')) {
      throw const Problem.invalid();
    }
    return ReviewEdit._(id, start, before, after, undo);
  }
  final String id;
  final int start;
  final String before;
  final String after;
  final bool undo;
  int get end => start + before.length;
  int get insertedEnd => start + after.length;
  String get action => undo ? 'undoProposal' : 'applyProposal';
  Json get request => {'edit': action, 'proposalId': id};
  Json toJson() => {
    'id': id,
    'start': start,
    'before': before,
    'after': after,
    'undo': undo,
  };
  ReviewEdit get inverse => ReviewEdit._(id, start, after, before, !undo);

  String replace(String text) {
    if (end > text.length || !text.startsWith(before, start)) {
      throw const Problem('选区已有变动，请重新检查。');
    }
    final result = text.replaceRange(start, end, after);
    if (result.length > 400000) throw const Problem('修改后的正文超过长度限制。');
    return result;
  }
}
