// What an install is doing right now
//
// One install runs at a time, and it can start by itself in the background.
// Someone who opens /update then should see that one, already part way, so the
// step is kept here and not passed down from whoever started it.

export type InstallStep =
  | {
      readonly kind: "downloading";
      readonly receivedBytes: number;
      /** Null when the server does not say how much there is. */
      readonly totalBytes: number | null;
    }
  | { readonly kind: "checking" }
  | { readonly kind: "installing" };

type InstallWatcher = (step: InstallStep) => void;

const watchers = new Set<InstallWatcher>();
let current: InstallStep | null = null;

/** Null once nothing is being installed. */
export function reportInstallStep(step: InstallStep | null): void {
  current = step;
  if (step) for (const watcher of watchers) watcher(step);
}

/** Hears the step under way at once, then every change. Returns how to stop. */
export function watchInstall(watcher: InstallWatcher): () => void {
  watchers.add(watcher);
  if (current) watcher(current);
  return () => void watchers.delete(watcher);
}

const MEGABYTE = 1_000_000;
/** The download is nearly all of the wait; the rest keeps the bar from sitting full. */
const DOWNLOAD_SHARE = 0.94;

export type InstallStepView = {
  /** How far along the whole install is, or null when nobody can say. */
  readonly share: number | null;
  readonly words: string;
};

export function describeInstallStep(step: InstallStep): InstallStepView {
  switch (step.kind) {
    case "downloading": {
      const size = step.receivedBytes < MEGABYTE ? 1000 : MEGABYTE;
      const unit = size === MEGABYTE ? "MB" : "kB";
      const got = Math.floor(step.receivedBytes / size);
      if (!step.totalBytes || step.totalBytes < 0) {
        return { share: null, words: "Downloading, " + got + " " + unit + " so far" };
      }
      const share = Math.min(1, step.receivedBytes / step.totalBytes) * DOWNLOAD_SHARE;
      const total = Math.ceil(step.totalBytes / size);
      return { share, words: "Downloading, " + got + " of " + total + " " + unit };
    }
    case "checking":
      return { share: DOWNLOAD_SHARE, words: "Checking the download" };
    case "installing":
      return { share: 0.98, words: "Installing" };
  }
}
