import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:utterlog_author/api/transport.dart';
import 'package:utterlog_author/model/draft.dart';

import 'support.dart';

const phrase = '在经过反复尝试之后';
const suggestion = '经过反复尝试后';
const partial = '在经过反复尝试后';
final corrections = <Json>[
  {'start': 0, 'end': 3, 'replacement': '经过', 'reason': '精简开头'},
  {
    'start': phrase.length - 2,
    'end': phrase.length,
    'replacement': '后',
    'reason': '精简结尾',
  },
];
const excerpt = '$phrase，雨停了。\n\n$phrase，月亮升起来了。';
final offset = excerpt.lastIndexOf(phrase);
final revised = excerpt.replaceRange(
  offset,
  offset + phrase.length,
  suggestion,
);
String record(int id, String type, [Json other = const {}]) =>
    'id: $id\r\ndata: ${jsonEncode({'type': type, ...other})}\r\n\r\n';
http.Response streaming(String content) => http.Response.bytes(
  utf8.encode(content),
  200,
  headers: {'Content-Type': 'text/event-stream; charset=utf-8'},
);

/// Stand-in for a single document. No keyboard, UI, or client behavior mocked.
class ReviewStation {
  String proposal = newKey();
  final interrupt = newKey();
  List<Json>? changes;
  List<int>? received;
  bool ignoreSelection = false;
  String documentId = docId;
  String? root, thread;
  String phase = 'pending';
  bool cut = false,
      offline = false,
      loseReply = false,
      disagree = false,
      lostAck = false;
  Completer<void>? waiting;
  int revision = 1;
  int starts = 0, replays = 0;
  String original = phrase;
  String replacement = suggestion;
  Content saved = const Content(title: '初春', text: excerpt);
  final receipts = <String, Json>{};
  final keys = <String>[];
  Json get remote => {
    'documentId': documentId,
    'revision': revision,
    'draft': saved.toJson(),
    'kind': 'post',
    'changed': true,
    'updatedAt': nowSeconds,
    'conflict': false,
    'undoProposalId': revision == 2 ? proposal : null,
  };
  Json get run => {
    'runId': root,
    'threadId': thread,
    'documentId': documentId,
    'revision': 1,
    'start': offset,
    'end': offset + phrase.length,
    'phase': phase,
    'expiresAt': nowSeconds + 600,
    if (phase == 'pending') 'interruptId': interrupt,
    if (phase == 'pending' || phase == 'ready') 'proposalId': proposal,
  };
  Future<http.Response> send(http.Request r) async {
    final path = r.url.pathSegments.skip(3).toList();
    final data = r.bodyBytes.isEmpty
        ? <String, dynamic>{}
        : object(jsonDecode(utf8.decode(r.bodyBytes)));
    expect(r.headers['Authorization'], startsWith('Bearer '));
    switch (path.first) {
      case 'runs':
        if (path.length == 1 && r.method == 'GET') {
          expect(r.url.queryParameters['documentId'], documentId);
          return ok([if (root != null) run]);
        }
        if (path.length == 1) {
          expect(r.method, 'POST');
          expect(r.headers['accept'], 'text/event-stream');
          expect(utf8.decode(r.bodyBytes), isNot(contains(phrase)));
          final ids = {'runId': data['runId'], 'threadId': data['threadId']};
          if (data['parentRunId'] == null) {
            starts++;
            expect(data['forwardedProps']['selection'], {
              'documentId': documentId,
              'revision': 1,
              'start': offset,
              'end': offset + phrase.length,
            });
            root = data['runId'];
            thread = data['threadId'];
          } else {
            expect(data['parentRunId'], root);
            expect(data['threadId'], thread);
            expect(data['runId'], isNot(root));
            expect(data['resume'].single['interruptId'], interrupt);
            final indices = data['resume'].single['payload']['include'];
            if (indices != null) {
              received = List<int>.from(indices as List);
              if (!ignoreSelection) {
                expect(received, [1]);
                proposal = newKey();
                replacement = partial;
                changes = [corrections.last];
              }
            }
            phase = data['resume'].single['payload']['choice'] == 'editor'
                ? 'ready'
                : 'declined';
          }
          return streaming(
            record(1, 'RUN_STARTED', ids) +
                record(2, 'STEP_STARTED') +
                (cut ? 'data: {' : record(3, 'RUN_FINISHED', ids)),
          );
        }
        expect(path[1], root);
        if (path.last == 'events') {
          replays++;
          expect(r.headers['last-event-id'], '2');
          return streaming(
            record(3, 'RUN_FINISHED', {'runId': root, 'threadId': thread}),
          );
        }
        if (path.last == 'proposal') {
          return ok({
            'id': proposal,
            'original': original,
            if (changes != null) 'changes': changes,
            'replacement': replacement,
            'reason': '删去冗词。',
            'applicable': true,
          });
        }
        if (path.last == 'stop') {
          phase = 'stopped';
          return ok(run);
        }
        await waiting?.future;
        return ok(run);
      case 'operations':
        if (offline) throw const Problem.network();
        final receipt = receipts[path.last];
        return ok(
          receipt == null
              ? {'state': 'unknown'}
              : {'state': 'committed', 'receipt': receipt},
        );
      case 'documents':
        if (r.method == 'GET') return ok(remote);
        expect(r.method, 'PUT');
        final key = r.headers['idempotency-key']!;
        final action = data['edit'];
        if (action == 'save') {
          documentId = path.last;
          saved = Content.read(object(data['draft']));
          return ok({
            'action': action,
            'operationKey': key,
            'documentId': documentId,
            'revision': 1,
          });
        }
        expect(r.headers['if-match'], versionTag(documentId, revision));
        expect(data, {
          'edit': revision == 1 ? 'applyProposal' : 'undoProposal',
          'proposalId': proposal,
        });
        keys.add(key);
        if (offline) throw const Problem.network();
        revision++;
        saved = saved.copy(
          text: disagree
              ? '新增内容'
              : revision == 2
              ? excerpt.replaceRange(
                  offset,
                  offset + phrase.length,
                  replacement,
                )
              : excerpt,
        );
        phase = 'applied';
        receipts[key] = {
          'action': action,
          'operationKey': key,
          'documentId': documentId,
          'revision': revision,
        };
        if (lostAck) throw const Problem.network();
        if (loseReply) {
          offline = true;
          throw const Problem.network();
        }
        return ok(receipts[key]);
    }
    throw StateError('unexpected request ${r.method} $path');
  }
}
