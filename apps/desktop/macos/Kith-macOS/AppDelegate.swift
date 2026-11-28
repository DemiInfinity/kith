import SwiftUI
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

// Kith for the Mac, in React Native: one window, native views, no web view. The look follows
// docs/macos.md: about 1500×920 to start, never narrower than the desktop layout (1100), the
// title bar blended into Kith's hearth background (#1C1219) with the title hidden.

@main
struct KithApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

  var body: some Scene {
    Window("Kith", id: "main") {
      ReactNativeView(factory: appDelegate.reactNativeFactory)
        .frame(minWidth: 1100, minHeight: 640)
        .background(Color(red: 0x1C / 255, green: 0x12 / 255, blue: 0x19 / 255))
        .ignoresSafeArea()
    }
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 1500, height: 920)
  }
}

// MARK: - App Delegate

class AppDelegate: NSObject, NSApplicationDelegate {
  private let reactNativeDelegate: ReactNativeDelegate
  let reactNativeFactory: RCTReactNativeFactory

  override init() {
    // Stored properties first, then super.init() (Swift's rule for subclasses).
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()
    reactNativeDelegate = delegate
    reactNativeFactory = factory
    super.init()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    // Phase 3 keeps Kith in the menu bar (as the Tauri app does) so notifications still arrive.
    true
  }
}

// MARK: - React Native Delegate

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

// MARK: - React Native SwiftUI View

struct ReactNativeView: NSViewRepresentable {
  let factory: RCTReactNativeFactory

  func makeNSView(context: Context) -> NSView {
    factory.rootViewFactory.view(withModuleName: "Kith")
  }

  func updateNSView(_ nsView: NSView, context: Context) {}
}
