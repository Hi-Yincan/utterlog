import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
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

    super.awakeFromNib()
  }
}
