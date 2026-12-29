import 'dart:async';
import 'dart:io';
import 'dart:ui' show AppExitResponse;

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import 'api/grant.dart';
import 'api/session.dart';
import 'api/transport.dart';
import 'model/shelf.dart';
import 'platform.dart';
import 'storage/archive.dart';
import 'storage/keychain.dart';
import 'storage/secrets.dart';
import 'ui/desk.dart';
import 'ui/kit.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AuthorApp());
}

const configured = String.fromEnvironment('AUTHOR_ORIGIN');
const _entry = 'utterlog.last-entry';

class AuthorApp extends StatefulWidget {
  const AuthorApp({
    super.key,
    this.secrets = const DeviceKeychain(),
    this.base,
    this.connect,
    this.login,
  });
  final Secrets secrets;
  final Future<Directory> Function()? base;
  final Session Function(Uri)? connect;
  final Future<String> Function(Grant)? login;

  @override
  State<AuthorApp> createState() => _AuthorAppState();
}

class _AuthorAppState extends State<AuthorApp> with WidgetsBindingObserver {
  final host = TextEditingController(text: configured);
  final desk = GlobalKey<DeskState>();
  final loginPanel = GlobalKey<NavigatorState>();
  GlobalKey<NavigatorState> navigator = GlobalKey();
  Shelf? shelf;
  ThemeMode theme = ThemeMode.system;
  bool busy = true;
  bool openingLocal = false;
  bool waitingForStorage = false;
  bool hidden = false;
  String? error;
  String? recovered;
  Session _session(Uri uri) =>
      widget.connect?.call(uri) ??
      Session(Transport(uri, http.Client()), widget.secrets);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_run(_resume));
  }

  @override
  Future<AppExitResponse> didRequestAppExit() async {
    if (exiting) return AppExitResponse.cancel;
    final page = desk.currentState;
    if (page == null) return AppExitResponse.exit;
    return await page.prepareExit()
        ? AppExitResponse.exit
        : AppExitResponse.cancel;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final hide =
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        (state == AppLifecycleState.inactive && !Platform.isMacOS);
    if (hidden != hide && mounted) setState(() => hidden = hide);
    final page = desk.currentState;
    if (page == null) return;
    if (state != AppLifecycleState.resumed) {
      unawaited(
        page.persist().catchError((Object _) {
          /* Show unsaved state on return. */
        }),
      );
    } else {
      page.resumed();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    host.dispose();
    final current = shelf;
    if (current != null) unawaited(current.close());
    super.dispose();
  }

  Future<void> _run(Future<void> Function() task, {bool local = false}) async {
    if (!mounted) return;
    setState(() {
      busy = true;
      openingLocal = local;
      error = null;
    });
    try {
      await task();
    } catch (e) {
      if (mounted) setState(() => error = explain(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<T> _openingStorage<T>(Future<T> Function() access) async {
    if (defaultTargetPlatform != TargetPlatform.macOS) return access();
    final message = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => waitingForStorage = true);
    });
    try {
      return await access();
    } on Problem {
      rethrow;
    } catch (_) {
      throw const Problem('本机存储不可用。请检查钥匙串和磁盘空间后重试。', code: 'STORAGE');
    } finally {
      message.cancel();
      if (waitingForStorage && mounted) {
        setState(() => waitingForStorage = false);
      }
    }
  }

  Future<void> _resume() async {
    final last = await _openingStorage(() => widget.secrets.read(_entry));
    if (last == 'offline') {
      await _enter(null);
      return;
    }
    if (configured.isEmpty && last != null) host.text = last;
    // Explicit sign-out clears the entry marker before attempting remote
    // revocation. A fixed deployment hint alone must never restore a session.
    if (host.text.isEmpty || last == null) return;
    final origin = siteOrigin(host.text);
    if (last != origin.origin) return;
    final session = _session(origin);
    try {
      if (await session.restore()) await _enter(session);
    } finally {
      if (shelf?.session != session) session.close();
    }
  }

  Future<void> _enter(Session? session) async {
    final account = session?.account;
    if (session != null && account == null) throw const Problem.expired();
    final base = await (widget.base ?? getApplicationSupportDirectory)();
    final scope = session == null
        ? 'local-only'
        : '${session.issuer.origin}/${account!.namespace}';
    final archive = await _openingStorage(
      () => Archive.open(base, widget.secrets, scope),
    );
    final current = Shelf(archive, session);
    try {
      await current.restore();
      final settings = await archive.load('preferences');
      final selected = ThemeMode.values
          .where((v) => v.name == settings?['theme'])
          .firstOrNull;
      await checkedWrite(
        widget.secrets,
        _entry,
        session?.issuer.origin ?? 'offline',
      );
      String? message;
      try {
        final draft = await recoverImages(current, widget.secrets);
        if (draft != null) message = '已将相册里的照片找回《${draft.label}》。';
      } catch (e) {
        message = explain(e);
      }
      if (!mounted) {
        await current.close();
        return;
      }
      if (session != null) {
        session.onLocked = () {
          if (mounted && shelf == current) unawaited(_exit(expired: true));
        };
      }
      setState(() {
        shelf = current;
        recovered = message;
        theme = selected ?? ThemeMode.system;
        navigator = GlobalKey();
      });
    } catch (_) {
      await current.close();
      rethrow;
    }
  }

  Future<void> _connect() async {
    final raw = host.text.trim();
    if (raw.isEmpty) throw const Problem('请输入独立作者站点的地址。');
    final origin = siteOrigin(raw.contains('://') ? raw : 'https://$raw');
    host.text = origin.origin;
    final grant = await Grant.begin(
      origin,
      defaultTargetPlatform.name.toLowerCase(),
    );
    final ctx = loginPanel.currentContext;
    if (ctx == null || !ctx.mounted) return;
    final go = await confirmAction(
      ctx,
      '核对登录标识',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(origin.host, style: ctx.minor),
          const SizedBox(height: 12),
          SelectableText(
            grant.label,
            style: TextStyle(
              fontFamily: 'monospace',
              fontSize: 24,
              fontWeight: FontWeight.w600,
              color: ctx.ink.primary,
              letterSpacing: 1.2,
            ),
          ),
          const SizedBox(height: 12),
          const Text(
            '即将打开系统浏览器。请核对站点和这 8 位字符，确认一致后再登录。',
            style: TextStyle(height: 1.65),
          ),
        ],
      ),
      '在浏览器中登录',
    );
    if (!go || !mounted) return;
    final response = await (widget.login ?? authorize)(grant);
    if (!mounted) return;
    final session = _session(origin);
    try {
      await session.login(grant, response);
      await _enter(session);
    } finally {
      if (shelf?.session != session) session.close();
    }
  }

  bool exiting = false;
  Future<void> _exit({bool expired = false}) async {
    if (exiting) return;
    final current = shelf;
    if (current == null) return;
    setState(() => exiting = true);
    String? message;
    try {
      final page = desk.currentState;
      if (page != null) {
        try {
          await page.persist();
        } catch (_) {
          if (!expired) rethrow;
          message = '登录已失效，本机最后一次保存失败。';
        }
      }
      if (!expired) {
        await checkedWrite(widget.secrets, _entry, null);
        current.session?.onLocked = null;
        if (current.connected) {
          try {
            if (!await current.api.signOut()) {
              message = '已从本机退出。未确认服务器状态，请在网页「站点」撤销这台设备。';
            }
          } catch (_) {
            message = '本机登录已关闭，无法确认凭据已清除。请在网页「站点」撤销这台设备。';
          }
        }
      }
      if (mounted) {
        setState(() {
          error = message ?? (expired ? '登录已失效。重新登录同一个账号可以找回本机稿件。' : null);
          shelf = null;
          navigator = GlobalKey();
          theme = ThemeMode.system;
          recovered = null;
        });
      }
      await current.close();
    } finally {
      if (mounted) setState(() => exiting = false);
    }
  }

  Future<Shelf> _openLocal() async {
    final base = await (widget.base ?? getApplicationSupportDirectory)();
    final offline = Shelf(
      await Archive.open(base, widget.secrets, 'local-only'),
      null,
    );
    try {
      await offline.restore();
      return offline;
    } catch (_) {
      await offline.close();
      rethrow;
    }
  }

  Future<void> _theme(ThemeMode mode) async {
    await shelf?.archive.save('preferences', {'theme': mode.name});
    if (mounted) setState(() => theme = mode);
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    navigatorKey: shelf == null ? loginPanel : navigator,
    title: 'Utterlog',
    debugShowCheckedModeBanner: false,
    locale: const Locale('zh', 'CN'),
    supportedLocales: const [Locale('zh', 'CN'), Locale('en')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    theme: paperTheme(Brightness.light),
    darkTheme: paperTheme(Brightness.dark),
    themeMode: theme,
    builder: (ctx, child) => Stack(
      fit: StackFit.expand,
      children: [
        if (child != null)
          ExcludeSemantics(excluding: hidden || exiting, child: child),
        if (hidden || exiting)
          ColoredBox(
            color: ctx.ground,
            child: Center(child: Icon(Icons.lock_outline, color: ctx.quiet)),
          ),
      ],
    ),
    home: shelf == null
        ? Builder(builder: (ctx) => _welcome(ctx))
        : Desk(
            key: desk,
            commandsEnabled: !hidden && !exiting,
            shelf: shelf!,
            theme: theme,
            onTheme: _theme,
            onExit: () => _exit(),
            initialNote: recovered,
            openLocal: _openLocal,
          ),
  );

  Widget _welcome(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(26),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 380),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.auto_stories_outlined,
                      color: context.ink.primary,
                      size: 22,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text('Utterlog', style: context.titleFace(21)),
                    ),
                  ],
                ),
                const SizedBox(height: 44),
                Text('作者工作区', style: context.titleFace(31)),
                const SizedBox(height: 12),
                Text(
                  '连接你的博客，继续写作和处理评论。',
                  style: TextStyle(
                    fontSize: 16,
                    height: 1.6,
                    color: context.quiet,
                  ),
                ),
                const SizedBox(height: 32),
                TextField(
                  controller: host,
                  enabled: !busy,
                  readOnly: configured.isNotEmpty,
                  autocorrect: false,
                  enableSuggestions: false,
                  keyboardType: TextInputType.url,
                  textInputAction: TextInputAction.done,
                  decoration: const InputDecoration(
                    labelText: '作者站点',
                    hintText: 'https://author.example.com',
                    prefixIcon: Icon(Icons.lock_outline, size: 20),
                  ),
                ),
                const SizedBox(height: 10),
                Text('使用单独配置的作者域名。密码只在站点的登录页面填写。', style: context.minor),
                if (waitingForStorage) ...[
                  const SizedBox(height: 18),
                  const Caption('正在打开本机存储。如果 macOS 显示钥匙串提示，请核对应用名称。取消后仍可重试。'),
                ],
                if (error != null) ...[
                  const SizedBox(height: 18),
                  Caption(error!, bad: true),
                ],
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: busy ? null : () => _run(_connect),
                  child: Text(busy && !openingLocal ? '正在打开…' : '继续登录'),
                ),
                const SizedBox(height: 10),
                TextButton(
                  onPressed: busy
                      ? null
                      : () => _run(() => _enter(null), local: true),
                  child: Text(busy && openingLocal ? '正在打开本机稿件…' : '先在本机写作'),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
