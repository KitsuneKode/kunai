/** Writes the sponsor list in `lib/sponsors.ts` into the README. Run with `bun run sponsors`. */
import fs from "node:fs";
import path from "node:path";

import { docsSiteUrl } from "../lib/site";
import { readmeSponsors, withSponsors } from "../lib/sponsors";

const README = path.resolve(import.meta.dir, "../../../README.md");
const before = fs.readFileSync(README, "utf-8");
const after = withSponsors(before, readmeSponsors(docsSiteUrl));
if (after === before) console.log("The README already shows every sponsor.");
else {
  fs.writeFileSync(README, after);
  console.log("Updated the sponsors in README.md.");
}
