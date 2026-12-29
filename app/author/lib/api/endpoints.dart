/// The API audit reads this closed list. All authenticated traffic stays on the
/// configured author origin. Neither a server URL nor free text can be a route.
enum Endpoint {
  token('POST', 'native/token'),
  session('GET', 'session'),
  signOut('DELETE', 'session'),
  devices('GET', 'devices'),
  overview('GET', 'overview'),
  documents('GET', 'documents'),
  document('GET', 'documents/{documentId}'),
  save('PUT', 'documents/{documentId}'),
  preview('POST', 'documents/{documentId}/preview'),
  publish('POST', 'documents/{documentId}/publish'),
  receipt('GET', 'operations/{key}'),
  categories('GET', 'categories'),
  media('GET', 'media'),
  image('GET', 'media/{id}'),
  upload('PUT', 'media/{id}'),
  comments('GET', 'comments'),
  detail('GET', 'comments/{kind}/{id}'),
  draftReply('PUT', 'comments/{kind}/{id}/draft'),
  decision('POST', 'comments/{kind}/{id}/preview'),
  moderate('POST', 'comments/{kind}/{id}/commit'),
  startRun('POST', 'runs'),
  runs('GET', 'runs'),
  run('GET', 'runs/{id}'),
  events('GET', 'runs/{id}/events'),
  suggestion('GET', 'runs/{id}/proposal'),
  stopRun('POST', 'runs/{id}/stop');

  const Endpoint(this.method, this.template);
  final String method;
  final String template;

  Uri resolve(
    Uri origin,
    Map<String, String> params,
    Map<String, String>? query,
  ) {
    final segments = template.split('/').map((p) {
      if (!p.startsWith('{')) return p;
      final value = params[p.substring(1, p.length - 1)];
      if (value == null || !RegExp(r'^[a-zA-Z0-9-]{1,80}$').hasMatch(value)) {
        throw const FormatException('无效的对象标识');
      }
      return value;
    });
    return origin.replace(
      pathSegments: ['api', 'v1', 'author', ...segments],
      queryParameters: query,
    );
  }
}
