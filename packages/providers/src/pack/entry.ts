/** Entry point of the pack script. Built by `scripts/source-pack.ts`; the app never imports it. */
import { SOURCE_ROSTER } from "../source-roster";
import type { SourcePackHost } from "./host";

declare const kunaiHost: SourcePackHost;

kunaiHost.provide(() => Promise.all(SOURCE_ROSTER.map((entry) => entry.load())));
