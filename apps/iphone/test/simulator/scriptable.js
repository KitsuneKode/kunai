// oxlint-disable no-undef, no-unused-vars -- `Host.swift` gives the `__` names, and Kunai.js reads these
class Data {
  constructor(held) {
    this.held = held;
  }
  static fromBase64String(text) {
    return new Data(text);
  }
  static fromString(text) {
    return new Data(__encode(text));
  }
  toBase64String() {
    return this.held;
  }
  toRawString() {
    return __text(this.held);
  }
  getBytes() {
    return __bytes(this.held);
  }
}

const manager = {
  documentsDirectory: () => __documents(),
  joinPath: (first, second) => `${first}/${second}`,
  fileExists: (path) => __exists(path),
  createDirectory: () => {},
  isFileStoredIniCloud: () => false,
  read: (path) => new Data(__read(path)),
  readString: (path) => __text(__read(path)),
  write: (path, data) => __write(path, data.held),
  writeString: (path, text) => __write(path, __encode(text)),
  remove: (path) => __remove(path),
  move: (from, to) => __move(from, to),
};
const FileManager = { local: () => manager, iCloud: () => manager };

class Request {
  constructor(url) {
    Object.assign(this, { url, method: "GET", headers: {}, timeoutInterval: 60 });
  }
  load() {
    const { url, method, headers, timeoutInterval: timeout, body, onRedirect } = this;
    return new Promise((done, failed) => {
      __load(
        { url, method, headers, timeout, body: body?.held, follow: !onRedirect },
        (error, response, held) => {
          if (error) return failed(new Error(error));
          this.response = response;
          done(new Data(held));
        },
      );
    });
  }
}

class WebView {
  loadHTML(html, base) {
    return new Promise((done) => __html(html, base, done));
  }
  evaluateJavaScript(code, waits = false) {
    return new Promise((done, failed) =>
      __evaluate(code, waits, (error, value) => (error ? failed(new Error(error)) : done(value))),
    );
  }
  /** Goes on until someone closes the page. */
  present() {
    __present();
    return new Promise(() => {});
  }
}

const Timer = { schedule: (time, again, act) => __later(time, act) };
const Script = { complete: () => __say("script complete"), setWidget() {} };
const config = { runsInWidget: false };
const module = { filename: `${__documents()}/Kunai.js` };
