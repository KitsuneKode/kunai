// Runs Kunai.js the way Scriptable does: the script in JavaScriptCore, its page in a
// web view, its requests through URLSession. Only the parts Kunai.js uses are here.
// What the page and the script do is printed, one line each, for `run.ts` to read.
import JavaScriptCore
import UIKit
import WebKit

func say(_ words: String) {
  print(words)
  fflush(stdout)
}

let settings = ProcessInfo.processInfo.environment

final class Redirects: NSObject, URLSessionTaskDelegate {
  let follow: Bool
  init(follow: Bool) { self.follow = follow }
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(follow ? request : nil) }
}

@main
final class Host: UIResponder, UIApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
  var window: UIWindow?
  let script = JSContext()!
  var web: WKWebView!
  var loaded: JSValue?
  var calls: [Int: JSValue] = [:]
  var count = 0
  let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

  func bundled(_ name: String) -> String {
    try! String(contentsOf: Bundle.main.bundleURL.appendingPathComponent(name), encoding: .utf8)
  }

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let kept = documents.appendingPathComponent("kunai")
    try? FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
    try? bundled("page.html").write(
      to: kept.appendingPathComponent("page.html"), atomically: true, encoding: .utf8)

    let shape = WKWebViewConfiguration()
    // Nobody outside Scriptable knows which way it sets this, so both are tried.
    shape.allowsInlineMediaPlayback = settings["INLINE"] != "0"
    for name in ["done", "note"] { shape.userContentController.add(self, name: name) }
    shape.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "capture")
    shape.userContentController.addUserScript(
      WKUserScript(
        source: """
          for (const level of ["log", "warn", "error", "info"]) {
            const before = console[level];
            console[level] = (...words) => {
              before(...words);
              webkit.messageHandlers.note.postMessage(level + " " + words.map(String).join(" ").slice(0, 600));
            };
          }
          addEventListener("error", (event) => console.error("uncaught", event.message, event.filename, event.lineno));
          addEventListener("unhandledrejection", (event) => console.error("unhandled", event.reason?.stack ?? event.reason));
          """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: UIScreen.main.bounds, configuration: shape)
    web.navigationDelegate = self
    web.isInspectable = true
    let controller = UIViewController()
    controller.view = web
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = controller
    window?.makeKeyAndVisible()

    prepare()
    script.evaluateScript(bundled("scriptable.js"))
    script.evaluateScript("(async () => {\(bundled("Kunai.js"))\n})().catch((error) => __say('script failed: ' + error))")
    return true
  }

  func prepare() {
    script.exceptionHandler = { _, error in say("script error: \(error?.toString() ?? "")") }
    func give(_ name: String, _ block: Any) {
      script.setObject(block, forKeyedSubscript: name as NSString)
    }
    let words: @convention(block) (String) -> Void = { say($0) }
    give("__say", words)
    let place: @convention(block) () -> String = { [documents] in documents.path }
    give("__documents", place)
    let exists: @convention(block) (String) -> Bool = { FileManager.default.fileExists(atPath: $0) }
    give("__exists", exists)
    let read: @convention(block) (String) -> String? = {
      FileManager.default.contents(atPath: $0)?.base64EncodedString()
    }
    give("__read", read)
    let write: @convention(block) (String, String) -> Void = {
      try? Data(base64Encoded: $1)?.write(to: URL(fileURLWithPath: $0))
    }
    give("__write", write)
    let remove: @convention(block) (String) -> Void = {
      try? FileManager.default.removeItem(atPath: $0)
    }
    give("__remove", remove)
    let move: @convention(block) (String, String) -> Void = {
      try? FileManager.default.removeItem(atPath: $1)
      try? FileManager.default.moveItem(atPath: $0, toPath: $1)
    }
    give("__move", move)
    let bytes: @convention(block) (String) -> [UInt8] = { [UInt8](Data(base64Encoded: $0) ?? Data()) }
    give("__bytes", bytes)
    let text: @convention(block) (String) -> String? = {
      String(data: Data(base64Encoded: $0) ?? Data(), encoding: .utf8)
    }
    give("__text", text)
    let encode: @convention(block) (String) -> String = { Data($0.utf8).base64EncodedString() }
    give("__encode", encode)
    let later: @convention(block) (Double, JSValue) -> Void = { time, act in
      DispatchQueue.main.asyncAfter(deadline: .now() + time / 1000) { act.call(withArguments: []) }
    }
    give("__later", later)
    let load: @convention(block) (JSValue, JSValue) -> Void = { [weak self] in self?.load($0, $1) }
    give("__load", load)
    let html: @convention(block) (String, String, JSValue) -> Void = { [weak self] page, base, done in
      self?.loaded = done
      self?.web.loadHTMLString(page, baseURL: URL(string: base))
    }
    give("__html", html)
    let evaluate: @convention(block) (String, Bool, JSValue) -> Void = { [weak self] in
      self?.evaluate($0, $1, $2)
    }
    give("__evaluate", evaluate)
    let present: @convention(block) () -> Void = { [weak self] in
      guard let self else { return }
      self.web.evaluateJavaScript(self.bundled("drive.js")) { _, error in
        if let error { say("driver failed: \(error)") }
      }
    }
    give("__present", present)
  }

  func load(_ asked: JSValue, _ done: JSValue) {
    let address = asked.forProperty("url").toString()!
    guard let url = URL(string: address) else {
      say("request - bad address \(address)")
      done.call(withArguments: ["bad address"])
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = asked.forProperty("method").toString()
    request.timeoutInterval = asked.forProperty("timeout").toDouble()
    for (name, value) in asked.forProperty("headers").toDictionary() ?? [:] {
      request.setValue("\(value)", forHTTPHeaderField: "\(name)")
    }
    if let body = asked.forProperty("body"), body.isString {
      request.httpBody = Data(base64Encoded: body.toString())
    }
    let start = Date()
    let watch = Redirects(follow: asked.forProperty("follow").toBool())
    let task = URLSession.shared.dataTask(with: request) { data, answer, error in
      DispatchQueue.main.async {
        let time = Int(Date().timeIntervalSince(start) * 1000)
        let name = "\(url.host ?? "")\(url.path.prefix(60))"
        guard let answer = answer as? HTTPURLResponse else {
          say("request - \(time) ms \(name) \(error?.localizedDescription ?? "")")
          done.call(withArguments: [error?.localizedDescription ?? "no answer"])
          return
        }
        say("request \(answer.statusCode) \(time) ms \(data?.count ?? 0) B \(name)")
        let headers = answer.allHeaderFields as? [String: String] ?? [:]
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: url).map {
          ["name": $0.name, "value": $0.value]
        }
        let response: [String: Any] = [
          "statusCode": answer.statusCode, "headers": headers, "cookies": cookies,
          "url": answer.url?.absoluteString ?? address,
        ]
        done.call(withArguments: [NSNull(), response, (data ?? Data()).base64EncodedString()])
      }
    }
    task.delegate = watch
    task.resume()
  }

  func evaluate(_ code: String, _ waits: Bool, _ done: JSValue) {
    if waits {
      count += 1
      calls[count] = done
      let id = count
      web.evaluateJavaScript(
        "window.completion = (value) => webkit.messageHandlers.done.postMessage([\(id), value ?? null]);\(code);0"
      ) { _, error in
        if let error {
          self.calls.removeValue(forKey: id)?.call(withArguments: [error.localizedDescription])
          say("evaluate failed: \(error.localizedDescription)")
        }
      }
      return
    }
    web.evaluateJavaScript(code) { value, error in
      done.call(withArguments: [error?.localizedDescription ?? NSNull(), value ?? NSNull()])
    }
  }

  func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
    loaded?.call(withArguments: [])
    loaded = nil
  }

  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { say("the page's process ended") }

  // Save the current web view before the driver moves on. A separate simctl
  // command can take longer than the entire screen is on display.
  func userContentController(
    _ all: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
  ) {
    guard let directory = settings["CAPTURE_DIR"], let name = message.body as? String,
          name.range(of: "^[a-z]+[0-9]*$", options: .regularExpression) != nil else {
      replyHandler(nil, "Invalid screenshot request")
      return
    }
    let target = documents.appendingPathComponent(directory).appendingPathComponent(name + ".png")
    let config = WKSnapshotConfiguration()
    config.afterScreenUpdates = true
    web.takeSnapshot(with: config) { image, error in
      guard let png = image?.pngData() else {
        replyHandler(nil, error?.localizedDescription ?? "No image for \(name)")
        return
      }
      do {
        try png.write(to: target, options: .atomic)
        replyHandler(true, nil)
      } catch {
        replyHandler(nil, error.localizedDescription)
      }
    }
  }

  func userContentController(_ all: WKUserContentController, didReceive message: WKScriptMessage) {
    if message.name == "done", let body = message.body as? [Any], let id = body[0] as? Int {
      calls.removeValue(forKey: id)?.call(withArguments: [NSNull(), body[1]])
      return
    }
    let note = "\(message.body)"
    // A click made this way counts as a finger's: video may start with sound after it.
    if let tap = note.range(of: "log TAP ") {
      let name = String(note[tap.upperBound...])
      let quoted = String(data: try! JSONEncoder().encode(name), encoding: .utf8)!
      web.evaluateJavaScript("document.querySelector(\(quoted))?.click();0")
    }
    say("page \(note)")
  }
}
