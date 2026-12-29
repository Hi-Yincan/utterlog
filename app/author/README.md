# Utterlog 私有作者端

这是用于 P2 验证的 Flutter 应用。Android、iOS 和 macOS 共用一套文稿、评论和会话逻辑。主站的 Bun 构建不依赖 Flutter。安装包签名、分发和生产授权均独立于本目录。

## 先试本机写作

使用 Flutter 3.50 或更高的兼容版本，保留仓库中的 `pubspec.lock`。本轮使用 Flutter 3.50.4。Apple 两端由 Xcode 和 Swift Package Manager 解析依赖。按 [Flutter 平台安装说明](https://docs.flutter.dev/install) 准备需要的设备环境。

```sh
cd app/author
flutter pub get
flutter devices
flutter run -d macos
```

在手机上，将最后一条命令的 `macos` 换成设备编号。首次启动选「先在本机写作」，从「新建」进入文章或说说。输入自动保存到本机，离线校阅展示 Markdown 原文。离开本机模式后，登录作者站点，在「站点 → 导入本机稿件」逐篇复制。原稿和图片保留，复制后需要手动同步。

| 入口 | 用法 |
| --- | --- |
| 今天 | 接着写最近的草稿，查看待审评论与最近发布的文章 |
| 内容 | 按文章、说说、状态或关键词检索。编辑已发布内容会打开工作副本 |
| 新建 | 选择长文或说说。稿件选项内可设置分类、标签、图片说明与封面，导出文字或调用系统分享 |
| 评论 | 区分文章与说说，查看上下文、暂存回复、搁置或确认处理。通知需另行开启和勾选 |
| 站点 | 查看七个完整自然日、待办和已登录设备，浏览媒体库，切换外观，打开作者网页重新验证并撤销其他设备 |

## Mac 上写作

宽窗口可同时看列表和正文，窄窗或大字号自动使用单栏。新建文章后可以直接输入标题，说说从正文开始。存盘后，左侧摘要同步更新。可以将照片拖入编辑区。分享或复制会把文字交给应用外部，文字导出不附带本机待上传图片的字节。

从系统菜单「稿件」选择操作，也可按 ⌘N 新建、⌘F 搜索、⌘S 保存、⌘P 预览、⌘\\ 收展侧栏、⌘, 打开站点与外观。外接键盘也可使用 Ctrl。弹窗和确认页打开时，菜单不会在底下的编辑器中触发这些操作。

⌘W 关闭窗口和 ⌘Q 正常退出前会先写入尚未保存的本机修改，不触发站点同步、回复或发布。输入法仍在组词、正在执行写操作或存盘失败时，会取消退出。强制终止可能跳过[应用退出回调](https://api.flutter.dev/flutter/widgets/WidgetsBindingObserver/didRequestAppExit.html)，操作前请核对保存状态。

## 连接隔离的作者站点

服务器按[工作区部署与接口约束](../../contracts/author-workspace.md)配置。`APP_URL` 是公开博客源。`AUTHOR_ORIGIN` 使用不同的 HTTPS 主机名，完整反代到同一 Bun 服务。客户端只接收网址的源部分，不接收路径、账号口令、查询串或片段。

```dotenv
APP_URL=https://blog.example.test
AUTHOR_WORKSPACE=1
AUTHOR_ORIGIN=https://write.example.test
AUTHOR_NATIVE=1
AUTHOR_REVIEW=0
AUTHOR_REPLY_MAIL=0
```

示例使用保留域名。第一次联调应使用隔离数据库和测试账号。构建时可用 `--dart-define=AUTHOR_ORIGIN=https://write.example.test` 固定作者源。此参数只传公开的源地址，切勿打包用户密码、部署密钥或令牌。

1. 核对应用显示的域名和八位标识。仅在系统浏览器中输入密码及动态验证码。确认页面匹配后，在 90 秒内点「返回 Utterlog」。
2. [系统浏览器适配器](https://pub.dev/packages/flutter_web_auth_2)返回固定回调 `org.utterlog.author:/complete`。应用核验来源、状态与唯一参数，向原站点交换短期凭据。无跨域重定向。授权码被其他应用拦截时，仍需原始 PKCE 校验串才能兑换。
3. [系统安全存储](https://pub.dev/packages/flutter_secure_storage)保留设备凭据和分区密钥。工作区按作者源、公开站点和作者编号隔离。本机副本、回复和照片用 AES-GCM 加密后原子替换。系统密钥丢失时保留已有文件，拒绝用新密钥覆盖。Android 禁止系统备份。Mac 调试与性能测试版使用独立应用标识和本机钥匙串，发行版依赖 Data Protection Keychain 和对应签名能力。
4. 设备总授权最长 14 天。断网时可继续处理已保存的本机草稿。刷新交换一旦开始却没有可验证的应答，需要重新登录。被撤销的设备在下次与站点核对时退出。网络中断期间无法远程擦除设备上的副本。卸载应用、清除数据、丢失系统密钥前应同步或自行保存稿件。
5. 关闭 `AUTHOR_NATIVE` 会停用原生端访问，作者网页仍可使用。永久撤权需在作者网页「站点」操作。停用功能不会删除稿件或撤销已经提交的发布。

## 修改和发布

| 当前状态 | 可以做什么 |
| --- | --- |
| 仅本机、待上传 | 继续编辑。连接站点后手动点「同步草稿」「预览」「同步并检查」或单张图片的上传操作，才会向站点传输相应内容 |
| 已同步 | 服务端有私有工作副本。「预览」按当前稿件、站点和版本生成阅读块。取消保留草稿 |
| 有新版 | 对照版本并另存本机稿。原版本和本机改动都保留，不自动覆盖 |
| 同步待核实、发布待核实 | 查原操作回执。私人保存重试沿用原编号与内容。公开操作不自动重发 |
| 校稿待核实 | 保留本机原句，先核对回执和服务器版本。没有回执时可以明确重试这一次修改 |
| 已发布 | 打开原文核对。后续修改通过工作副本和新的确认进行 |
| 本机保存失败 | 保持当前页面，解锁或释放空间后重试。离开前复制或导出文字 |

相册使用 [image_picker](https://pub.dev/packages/image_picker)。Android 在作者端重新回到前台后领取选图结果，先核对请求标识和工作区中的稿件版本。如果系统没有交回照片，首页会提示重新选择。此时请先核对原稿的照片数量。已加入的图片保留，恢复时不会自动上传。站点预览遵循共用的 Markdown 清洗规则。客户端不执行 HTML 和外部播放器，版面仍以公开主题为准。

「今天」和「站点」共用一份加密的统计摘要，只缓存七个完整自然日、数量、时区与上次同步时间。断网时会注明上次读取的时间。没有完整采集的日期会显示数据不足，真实的零次浏览单独标明。设备清单不写入统计缓存，撤销设备时需要在作者网页重新验证。

「站点 → 媒体库」可以查看图片尺寸、大小及来源，不会更改稿件。需要插入图片时，从编辑器的「图片与封面」进入媒体库。

## 选段校稿

作者服务器另外开启 `AUTHOR_REVIEW=1` 后，在正文选中一段普通文字，点工具栏的「选段校稿」或从「稿件选项」进入。支持至多 3,000 个 UTF-16 代码单元，选区需要包含完整字符。空选区不会自动扩大为全文。

1. 核对选段，点「同步并检查」。已有同步版本时直接点「检查选段」。站内规则只检查选段，不调用外部模型。
2. 检查中可以停止。等待选择或已经带回的建议仍可点「终止任务」，原稿保持不变。另一台已登录设备打开同一版本后，点「查看上次校稿」可以接续。保留原句会结束本次建议。
3. 点「带回编辑器」，再点「只替换选段」才会修改私有工作副本。设备核对操作回执、完整正文和元数据后更新编辑器。预览发布仍需本人单独确认。
4. 在采纳的设备上重新进入校稿可「撤销上次校稿」。仅限这次修改后没有再编辑的版本。之后的编辑或新版本会结束这一次撤销机会。

跨端共享[任务、候选建议和版本检查](../../contracts/author-workspace.md#接续选段校稿)。断线时应用只补读事件与任务快照，不重发启动或接续请求。

## 开发与验证

```sh
# 在 app/author 运行
dart format --output=none --set-exit-if-changed lib test integration_test tool
flutter analyze --no-pub
flutter test --no-pub
flutter test --no-pub --no-uninstall -d macos integration_test/writing_test.dart
```

最后一条还需分别换用 Android 测试设备和 iOS 模拟器。**设备集成测试请使用专用测试环境。** 默认运行可能在测试结束时卸载应用，带有 `--no-uninstall` 的命令才保留测试安装。测试会使用本包标识安装专门的入口，避免在有日常稿件的设备上执行。系统存储用临时前缀和独立目录，照片使用测试文件。真实输入法候选、相册授权、系统分享、浏览器返回、切后台和跨设备撤权还要走[试用清单](../../contracts/author-verification.md)。

### 覆盖升级

需要两份代码目录、同一台专用测试机和同一应用标识。保持签名方式一致，新构建号高于旧版。将本目录中的 `integration_test/update_test.dart` 同时放入两份代码，在各自的 `app/author` 先运行 `flutter pub get`。下述示例使用同一终端，手机请替换设备编号。两次调用之间禁止卸载、清理应用数据或更换标识。

```sh
device=macos
sample=$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')
run_update_check() {
  flutter test --no-pub --no-uninstall -d "$device" \
    --dart-define="UPDATE_SAMPLE=$sample" --dart-define="UPDATE_STAGE=$1" \
    integration_test/update_test.dart
}
# 在旧版目录
run_update_check write
# 进入新版目录后，在同一终端运行
run_update_check read
```

测试先写入自有的临时分区。新版在打开分区前检查旧目录和系统密钥是否仍在，核对长文、反向选择、阅读位置、图片原始字节和待查操作。全部通过后仅清除此分区。重复演练使用新的样本编号。测试安装包替换了常规应用入口，结束后请在测试设备上恢复普通构建。

### 跨端 HTTP

接口联调从仓库根目录单独运行。先按项目的 PostgreSQL 集成测试说明配置本机**可丢弃**的测试数据库，数据库名须含 `test`。测试使用编译后的 Start 服务，在回环接口的随机端口启动作者入口。它通过标准输入将临时账号传给 Dart，验证真实 HTTP、数据库写入和回执，结束时删除这次创建的测试作者。保留数据库的实际连接信息在本机，避免将真实配置带入测试。

```sh
bun run start:build
APP_URL=http://127.0.0.1:9260 NODE_ENV=test AUTHOR_REPLY_MAIL=0 \
  UTTERLOG_TRANSACTION_INTEGRATION_DB=1 UTTERLOG_FLUTTER_TEST=1 \
  bun test --isolate app/start/test/author-flutter.integration.test.ts
```

- `lib/api/endpoints.dart` 是客户端可调用的路由清单。改动时从仓库根目录执行 `bun run verify`，同步[接口目录和开发规范](../../contracts/README.md)。
- `lib/api` 处理来源、授权、传输和受信任错误。`lib/storage` 负责系统密钥和本机日志。`lib/model` 管理工作副本、图片、待查回执和回复。`lib/ui` 保持作者确认入口固定。
- 图标由 `bun app/author/tool/icons.ts` 生成。各平台使用同一支羽毛的轮廓，原始路径随代码保存。
- Android 项目没有配置发行签名。iOS 设备的未签名构建只能验证编译。正式分发前还要核对平台签名、权限、依赖清单与隐私声明。
