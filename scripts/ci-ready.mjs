// Runs with the runner's Node, without installing workspace dependencies.
// Keep this policy aligned with job conditions; ci-ready.test.ts checks wiring.
function main() {
  const needs = JSON.parse(process.env.CI_NEEDS ?? "{}");
  const event = process.env.GITHUB_EVENT_NAME;
  const outputs = needs.changes?.outputs ?? {};
  const errors = [];
  for (const key of ["cli", "installer", "docs", "analytics", "release-scripts"]) {
    if (!["true", "false"].includes(outputs[key]))
      errors.push(`Invalid or missing path filter: ${key}`);
  }
  if (!["pull_request", "push"].includes(event)) errors.push(`Unsupported CI event: ${event}`);
  const onMain = event === "push";
  const cli = outputs.cli === "true";
  const installer = outputs.installer === "true";
  const required = {
    changes: true,
    static: true,
    test: true,
    "cli-integration": cli || installer,
    "analytics-postgres": outputs.analytics === "true",
    "agent-real-mpv": onMain && (cli || installer),
    "windows-cli": cli || installer,
    "installer-pwsh": cli || installer,
    "windows-binary": cli || installer,
    "macos-cli": cli || installer,
    "macos-mpv": cli || installer,
    "macos-binary": cli || installer,
    "installer-lint": cli || installer,
    "installer-scripts": cli || installer,
    "build-cli": cli || installer,
    "checks-docs": outputs.docs === "true",
    "build-binaries": cli || installer,
    "installer-docker": installer,
    "installer-scenarios": installer,
    // PR-only smoke of the release-only scripts (ci.yml `release-scripts`):
    // required when a pull request touches them, an expected skip otherwise.
    "release-scripts": !onMain && outputs["release-scripts"] === "true",
  };
  for (const [id, mustRun] of Object.entries(required)) {
    const result = needs[id]?.result;
    if (result !== "success" && !(result === "skipped" && !mustRun)) {
      errors.push(`${id}: ${result ?? "missing"}${mustRun ? " (required)" : ""}`);
    }
  }
  for (const id of Object.keys(needs)) {
    if (!(id in required)) errors.push(`Unclassified CI dependency: ${id}`);
  }
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("All required CI jobs passed; only expected path-filter skips were accepted.");
  }
}

main();
