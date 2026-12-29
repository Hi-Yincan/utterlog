import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

enum AuthorCommand {
  create(LogicalKeyboardKey.keyN),
  search(LogicalKeyboardKey.keyF),
  save(LogicalKeyboardKey.keyS),
  preview(LogicalKeyboardKey.keyP),
  sidebar(LogicalKeyboardKey.backslash),
  site(LogicalKeyboardKey.comma);

  const AuthorCommand(this.key);
  final LogicalKeyboardKey key;
}

/// The native menu also works when no Flutter control has keyboard focus.
/// Commands are scoped to the current page and never enter a confirmation sheet.
class AuthorShortcuts extends StatefulWidget {
  const AuthorShortcuts({
    super.key,
    required this.commands,
    required this.child,
  });
  final Map<AuthorCommand, VoidCallback> commands;
  final Widget child;
  @override
  State<AuthorShortcuts> createState() => _AuthorShortcutsState();
}

class _AuthorShortcutsState extends State<AuthorShortcuts> {
  static const _channel = MethodChannel('org.utterlog.author/commands');
  late final bool _native = defaultTargetPlatform == TargetPlatform.macOS;
  List<String> _last = const [];
  bool _current = false;

  @override
  void initState() {
    super.initState();
    if (_native) _channel.setMethodCallHandler(_receive);
  }

  void _run(AuthorCommand command) {
    if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    widget.commands[command]?.call();
  }

  Future<void> _receive(MethodCall call) async {
    if (call.method != 'run') throw MissingPluginException();
    for (final command in AuthorCommand.values) {
      if (call.arguments == command.name) _run(command);
    }
  }

  Future<void> _update() async {
    if (!_native) return;
    final names = _current
        ? widget.commands.keys.map((c) => c.name).toList()
        : <String>[];
    if (listEquals(_last, names)) return;
    _last = names;
    try {
      await _channel.invokeMethod<void>('enable', names);
    } on MissingPluginException {
      // Keep the in-window bindings in widget tests or older custom runners.
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _current = ModalRoute.isCurrentOf(context) == true;
    unawaited(_update());
  }

  @override
  void didUpdateWidget(AuthorShortcuts oldWidget) {
    super.didUpdateWidget(oldWidget);
    unawaited(_update());
  }

  @override
  void dispose() {
    if (_native) {
      _channel.setMethodCallHandler(null);
      _current = false;
      unawaited(_update());
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CallbackShortcuts(
    bindings: {
      if (_current)
        for (final command in widget.commands.keys)
          for (final mac in [false, true])
            SingleActivator(
              command.key,
              meta: mac,
              control: !mac,
              includeRepeats: false,
            ): () =>
                _run(command),
    },
    child: Focus(autofocus: true, child: widget.child),
  );
}
