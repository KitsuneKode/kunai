/**
 * Export and import your Kunai library as one JSON file.
 *
 * @import { PhoneBackupResult, PhoneBackupSummary } from "../phone-types"
 */

import { dismiss, sheet } from "./layers.js";
import { h, message } from "./parts.js";
import { app, ask, askRaw } from "./talk.js";

/** @param {PhoneBackupSummary} summary */
function summaryLines(summary) {
  const parts = [
    ["My list", summary.watchlist],
    ["Favorites", summary.favorites],
    ["History", summary.history],
    ["Up Next", summary.upNext],
    ["Saved filters", summary.savedFilters],
    ["Settings", summary.settings],
  ].filter(([, count]) => Number(count) > 0);
  if (parts.length === 0) return "Nothing new to add. Everything in this file is already here.";
  return parts.map(([label, count]) => `${label}: ${count}`).join(", ");
}

/** @param {HTMLElement} status @param {AbortSignal} [signal] */
async function exportLibrary(status, signal) {
  status.className = "small dim";
  status.textContent = "Preparing backup…";
  try {
    const response = await askRaw("/api/library/export", signal);
    if (!response.ok) throw new Error("Could not export your library.");
    const content = await response.text();
    const header = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(header);
    const filename = match?.[1] ?? `kunai-library-${new Date().toISOString().slice(0, 10)}.json`;

    const globalInside =
      /** @type {{ KunaiInside?: { exportFile?: (name: string, body: string) => Promise<boolean> } }} */ (
        globalThis
      ).KunaiInside;
    if (globalInside?.exportFile) {
      const saved = await globalInside.exportFile(filename, content);
      status.className = saved ? "ok small" : "small dim";
      status.textContent = saved ? "Backup shared." : "Export cancelled.";
      return;
    }
    if (app?.saveFile) {
      app.saveFile(filename, "application/json", content);
      status.className = "small dim";
      status.textContent = "Choose where to save your backup.";
      return;
    }
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = h("a", { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.className = "ok small";
    status.textContent = "Backup downloaded.";
  } catch (error) {
    status.className = "bad small";
    status.textContent = message(error);
  }
}

/** @param {unknown} payload @param {HTMLElement} status */
async function previewAndConfirmImport(payload, status) {
  if (!(payload instanceof Object) || Array.isArray(payload)) {
    status.className = "bad small";
    status.textContent = "That file is not a Kunai library backup.";
    return;
  }
  status.className = "small dim";
  status.textContent = "Checking backup…";
  try {
    /** @type {PhoneBackupSummary} */
    const summary = await ask("/api/library/import/preview", payload);
    const total =
      summary.watchlist +
      summary.favorites +
      summary.history +
      summary.upNext +
      summary.savedFilters +
      summary.settings;
    const detail = h("p", { class: "small" }, summaryLines(summary));
    const note = h(
      "p",
      { class: "small dim" },
      "Merges with your current library. Nothing is deleted, and later resume points are kept.",
    );
    const youtubeNote = h(
      "p",
      { class: "small dim" },
      summary.skippedYoutube && summary.skippedYoutube > 0
        ? `YouTube history is left out (${summary.skippedYoutube} skipped).`
        : "YouTube history is left out of library files.",
    );
    const ignored =
      summary.ignoredFields && summary.ignoredFields.length > 0
        ? h("p", { class: "small dim" }, `Ignored for safety: ${summary.ignoredFields.join(", ")}.`)
        : null;
    const skippedSettings =
      summary.skippedSettings && summary.skippedSettings.length > 0
        ? h(
            "p",
            { class: "small dim" },
            `Skipped invalid settings: ${summary.skippedSettings.join(", ")}.`,
          )
        : null;
    const skippedFilters =
      summary.skippedFilters && summary.skippedFilters > 0
        ? h(
            "p",
            { class: "small dim" },
            `Skipped ${summary.skippedFilters} invalid saved filter${summary.skippedFilters === 1 ? "" : "s"}.`,
          )
        : null;
    const errorLine = h("p", { class: "bad small", role: "alert", hidden: true });
    const confirm = h(
      "button",
      {
        class: "go",
        type: "button",
        disabled: total === 0,
        click: async () => {
          confirm.disabled = true;
          errorLine.hidden = true;
          try {
            /** @type {PhoneBackupResult} */
            const result = await ask("/api/library/import", payload);
            dismiss();
            status.className = "ok small";
            const skippedParts = [];
            if (result.added.skippedSettings && result.added.skippedSettings.length > 0) {
              skippedParts.push(`Skipped settings: ${result.added.skippedSettings.join(", ")}.`);
            }
            if (result.added.skippedFilters && result.added.skippedFilters > 0) {
              skippedParts.push(
                `Skipped ${result.added.skippedFilters} invalid saved filter${result.added.skippedFilters === 1 ? "" : "s"}.`,
              );
            }
            const skippedNote = skippedParts.length > 0 ? ` ${skippedParts.join(" ")}` : "";
            status.textContent = `Imported. ${summaryLines(result.added)}${skippedNote}`;
            dispatchEvent(new Event("librarychange"));
          } catch (error) {
            errorLine.textContent = message(error);
            errorLine.hidden = false;
            confirm.disabled = false;
          }
        },
      },
      total === 0 ? "Nothing to add" : "Import",
    );
    status.textContent = "";
    sheet(
      "Import library",
      h(
        "div",
        { class: "source" },
        detail,
        note,
        youtubeNote,
        ignored,
        skippedSettings,
        skippedFilters,
        errorLine,
        confirm,
        h("button", { class: "quiet", type: "button", click: dismiss }, "Cancel"),
      ),
    );
  } catch (error) {
    status.className = "bad small";
    status.textContent = message(error);
  }
}

/** @param {HTMLElement} status */
async function pickAndImport(status) {
  const globalInside =
    /** @type {{ KunaiInside?: { pickFile?: () => Promise<string | null> } }} */ (globalThis)
      .KunaiInside;
  if (globalInside?.pickFile) {
    try {
      const raw = await globalInside.pickFile();
      if (raw === null) return;
      await previewAndConfirmImport(JSON.parse(raw), status);
    } catch (error) {
      status.className = "bad small";
      status.textContent =
        error instanceof SyntaxError ? "That file is not valid JSON." : message(error);
    }
    return;
  }
  const input = h("input", {
    type: "file",
    accept: ".json,application/json",
    hidden: true,
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try {
      const text = await file.text();
      await previewAndConfirmImport(JSON.parse(text), status);
    } catch (error) {
      status.className = "bad small";
      status.textContent =
        error instanceof SyntaxError ? "That file is not valid JSON." : message(error);
    }
  });
  document.body.append(input);
  input.click();
}

/** Builds the library backup controls for Settings. @param {AbortSignal} [signal] */
export function backupSection(signal) {
  const status = h("p", { class: "small dim", role: "status" });
  addEventListener(
    "kunaisavefile",
    (event) => {
      if (!(event instanceof CustomEvent)) return;
      if (event.detail === "saved") {
        status.className = "ok small";
        status.textContent = "Backup saved.";
      } else if (event.detail === "failed") {
        status.className = "bad small";
        status.textContent = "Could not save the backup file.";
      }
    },
    signal ? { signal } : undefined,
  );
  return [
    h("h2", {}, "Library"),
    h(
      "div",
      { class: "backup-actions" },
      h(
        "button",
        {
          class: "quiet",
          type: "button",
          click: () => void exportLibrary(status, signal),
        },
        "Export library",
      ),
      h(
        "button",
        {
          class: "quiet",
          type: "button",
          click: () => void pickAndImport(status),
        },
        "Import library",
      ),
    ),
    h("p", { class: "small dim" }, "Your list, history and settings in one file."),
    status,
  ];
}
