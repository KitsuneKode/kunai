export const stdinManager = {
  _refCount: 0,
  _isSetup: false,

  setup() {
    if (this._isSetup || !process.stdin.isTTY) return;
    this._isSetup = true;
    // Keep one persistent ref to prevent event loop drainage between shell
    // transitions. We do NOT add a "data" listener here — doing so puts stdin
    // into flowing mode, which conflicts with Ink's "readable" + read() pattern
    // and prevents Ink from receiving key events in the built binary. Ctrl+C is
    // handled inside the AppRoot useInput hook instead.
    process.stdin.ref();
  },

  enterShell() {
    this._refCount++;
    this.setup();
  },

  exitShell() {
    this._refCount--;
  },

  /** Ink queries the keyboard before raw mode is on; without this the reply is echoed. */
  hush(raw: boolean) {
    if (process.stdin.isTTY) process.stdin.setRawMode(raw);
  },

  cleanup() {
    if (!process.stdin.isTTY) return;
    process.stdin.unref();
  },
};

// Initialize on module load
stdinManager.setup();
