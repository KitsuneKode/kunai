# CLI tests

| Folder         | Holds                                                     |
| -------------- | --------------------------------------------------------- |
| `unit/`        | Tests for one module, in the same folders as `src/`       |
| `integration/` | Several modules, real SQLite, child processes, installers |
| `agent/`       | A user's path through the real app                        |
| `live/`        | Opt-in checks against real providers and devices          |
| `harness/`     | Ink rendering and capture tools                           |
| `helpers/`     | Profile isolation and other shared fixtures               |
| `docker/`      | Installer runs in clean containers                        |
| `vhs/`         | Terminal recordings                                       |
| `templates/`   | Starting points for provider and service tests            |

Run chosen files with `bun run test:file <paths>` from `apps/cli`, never raw
`bun test`. The rules are in
[testing-strategy.md](../../../.docs/testing-strategy.md).

None of this ships to npm: `package.json` lists the published files.
