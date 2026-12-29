import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  private var commands: FlutterMethodChannel?
  private var enabledCommands = Set<String>()
  private var commandItems = [String: NSMenuItem]()

  // Closing the only window goes through the same cancelable exit as Cmd-Q.
  // Flutter keeps the editor visible if the final local write fails.
  override func performClose(_ sender: Any?) {
    NSApp.terminate(sender)
  }

  private func installAuthorMenu() {
    guard let main = NSApp.mainMenu, commandItems.isEmpty else { return }
    let entry = NSMenuItem()
    let menu = NSMenu(title: "稿件")
    menu.autoenablesItems = false
    main.insertItem(entry, at: min(1, main.items.count))
    entry.submenu = menu

    func command(_ name: String, _ label: String, _ key: String) {
      let item = NSMenuItem(title: label, action: #selector(runAuthorCommand(_:)), keyEquivalent: key)
      item.target = self
      item.representedObject = name
      item.isEnabled = enabledCommands.contains(name)
      commandItems[name] = item
      menu.addItem(item)
    }
    command("create", "新建稿件…", "n")
    command("search", "搜索内容", "f")
    menu.addItem(.separator())
    command("save", "保存草稿", "s")
    command("preview", "预览", "p")
    menu.addItem(.separator())
    command("sidebar", "显示或隐藏侧栏", "\\")
    command("site", "站点与外观", ",")
    menu.addItem(.separator())
    let close = NSMenuItem(title: "关闭窗口", action: #selector(performClose(_:)), keyEquivalent: "w")
    close.target = self
    menu.addItem(close)
  }

  @objc private func runAuthorCommand(_ sender: NSMenuItem) {
    guard let name = sender.representedObject as? String, enabledCommands.contains(name) else { return }
    commands?.invokeMethod("run", arguments: name)
  }

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    contentViewController = flutterViewController
    contentMinSize = NSSize(width: 360, height: 390)
    let frameName = "UtterlogAuthor"
    if !setFrameUsingName(frameName) {
      let area = (screen ?? NSScreen.main)?.visibleFrame ?? frame
      setContentSize(NSSize(
        width: min(1120, area.width * 0.88),
        height: min(780, area.height * 0.84)
      ))
      center()
    }
    setFrameAutosaveName(frameName)

    RegisterGeneratedPlugins(registry: flutterViewController)

    let channel = FlutterMethodChannel(
      name: "org.utterlog.author/commands",
      binaryMessenger: flutterViewController.engine.binaryMessenger)
    commands = channel
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self, call.method == "enable", let names = call.arguments as? [String] else {
        result(FlutterMethodNotImplemented)
        return
      }
      self.enabledCommands = Set(names)
      for (name, item) in self.commandItems {
        item.isEnabled = self.enabledCommands.contains(name)
      }
      result(nil)
    }
    super.awakeFromNib()
    DispatchQueue.main.async { [weak self] in self?.installAuthorMenu() }
  }
}
