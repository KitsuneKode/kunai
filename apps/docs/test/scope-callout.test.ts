import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const DOCS_APP_ROOT = path.resolve(import.meta.dir, "..");

describe("docs scope callouts", () => {
  test("ScopeCallout supports custom title and body overrides", () => {
    const source = fs.readFileSync(
      path.join(DOCS_APP_ROOT, "components/docs/scope-callout.tsx"),
      "utf-8",
    );
    expect(source).toContain("title ?? entry.title");
    expect(source).toContain("children ?? entry.body");
  });

  test("the pages with the beta callout still show both installers", () => {
    const read = (file: string) => fs.readFileSync(path.resolve(DOCS_APP_ROOT, file), "utf-8");
    // Getting started carries them in its quick start, the install page in its own text.
    expect(read("../../docs/users/getting-started.mdx")).toContain("<QuickStartSteps />");
    const quickStart = read("components/docs/quick-start-steps.tsx");
    expect(quickStart).toContain("NATIVE_INSTALL_SH");
    expect(quickStart).toContain("NATIVE_INSTALL_PS1");
    const install = read("../../docs/users/install-and-update.mdx");
    expect(install).toContain("install.sh");
    expect(install).toContain("install.ps1");
  });

  test("share-links uses protocol handler override", () => {
    const shareLinks = fs.readFileSync(
      path.resolve(DOCS_APP_ROOT, "../../docs/users/share-links.mdx"),
      "utf-8",
    );
    expect(shareLinks).toContain('title="Protocol handler is Linux-only"');
    expect(shareLinks).toContain("kunai --install-protocol-handler");
  });
});
