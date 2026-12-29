import '../api/endpoints.dart';
import '../api/session.dart';
import '../api/transport.dart';
import '../storage/archive.dart';

/// Only the seven completed days and counters may be retained. Device names,
/// credentials and prose never appear in this cache.
Json _summary(Object? response) {
  final row = object(response);
  final days = objects(row['days']);
  if (days.length != 7) throw const Problem.invalid();
  DateTime? last;
  final series = <Json>[];
  for (final item in days) {
    final label = string(item['date']);
    final date = DateTime.tryParse('${label}T00:00:00Z');
    if (date == null ||
        date.toIso8601String().split('T').first != label ||
        last != null && date.difference(last).inDays != 1) {
      throw const Problem.invalid();
    }
    last = date;
    series.add({
      'date': label,
      'visits': item['visits'] == null ? null : number(item['visits']),
    });
  }
  final stamp = number(row['asOf'], minimum: 1);
  final zone = string(row['zone']);
  if (stamp > 253402300799 || zone.isEmpty || zone.length > 128) {
    throw const Problem.invalid();
  }
  return {
    'asOf': stamp,
    'zone': zone,
    'days': series,
    for (final key in [
      'mediaBytes',
      'mediaLimit',
      'posts',
      'moments',
      'drafts',
      'pending',
      'deferred',
      'replies',
      'notifications',
    ])
      key: number(row[key]),
  };
}

class SiteReports {
  SiteReports(this._archive, this._api);
  final Archive _archive;
  final Session _api;
  static const _key = 'summary_v1';
  Json? _last;
  Json? get cached => _last;
  Future<Json>? _pending;
  bool _closed = false;

  Future<void> restore() async {
    try {
      final snapshot = await _archive.load(_key);
      if (snapshot != null && !_closed && _last == null) {
        _last = _summary(snapshot);
      }
    } catch (_) {
      // A disposable summary must not prevent access to private manuscripts.
    }
  }

  Future<Json> refresh() =>
      _pending ??= _fetch().whenComplete(() => _pending = null);
  Future<Json> _fetch() async {
    if (_closed) throw const Problem.expired();
    final fresh = _summary(await _api.call(Endpoint.overview));
    if (_closed) throw const Problem.expired();
    _last = fresh;
    try {
      await _archive.save(_key, fresh);
    } catch (_) {
      // Show the verified response even if caching is unavailable.
    }
    if (_closed) throw const Problem.expired();
    return fresh;
  }

  void close() {
    _closed = true;
    _last = null;
  }
}
