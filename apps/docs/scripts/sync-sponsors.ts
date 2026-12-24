/**
 * Brings the pictures and the README in line with `lib/sponsors.ts`, and names
 * anybody who sponsors publicly on GitHub and is not in it, and any monthly logo
 * whose sponsor has stopped. Run with `bun run sponsors`.
 */
import fs from "node:fs";
import path from "node:path";

import { docsSiteUrl } from "../lib/site";
import { facePath, readmeSponsors, sponsors, withSponsors } from "../lib/sponsors";
import { SPONSOR_URL } from "../lib/support";

const ROOT = path.resolve(import.meta.dir, "../../..");
const README = path.join(ROOT, "README.md");
const PUBLIC = path.join(ROOT, "apps/docs/public");

async function fetchFace(github: string): Promise<void> {
  const file = path.join(PUBLIC, facePath(github));
  if (fs.existsSync(file)) return;
  const response = await fetch(`https://github.com/${encodeURIComponent(github)}.png?size=128`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub has no picture for ${github} (${response.status}).`);
  // A picture cut short would look finished to the next run.
  const partial = `${file}.partial`;
  try {
    await Bun.write(partial, await response.arrayBuffer());
    fs.renameSync(partial, file);
  } finally {
    fs.rmSync(partial, { force: true });
  }
  console.log(`Saved the picture of ${github}.`);
}

/**
 * Every page of public sponsors, through the `gh` command, and whether each still
 * gives. A private one is never asked for.
 */
async function publicSponsors(): Promise<ReadonlyMap<string, boolean> | null> {
  const login = new URL(SPONSOR_URL).pathname.split("/").pop();
  const query = `query($endCursor:String){user(login:"${login}"){sponsorshipsAsMaintainer(first:100,after:$endCursor,includePrivate:false,activeOnly:false){nodes{isActive sponsorEntity{... on User{login} ... on Organization{login}}}pageInfo{hasNextPage endCursor}}}}`;
  const jq =
    ".data.user.sponsorshipsAsMaintainer.nodes[] | [.sponsorEntity.login, .isActive] | @tsv";
  const { exitCode, stdout } = await Bun.$`gh api graphql --paginate -f query=${query} --jq ${jq}`
    .nothrow()
    .quiet();
  if (exitCode !== 0) return null;
  const active = new Map<string, boolean>();
  for (const line of stdout.toString().split("\n").filter(Boolean)) {
    const [name = "", state] = line.split("\t");
    // Someone can have an ended sponsorship and a running one.
    active.set(name, state === "true" || active.get(name) === true);
  }
  return active;
}

for (const { github } of sponsors) if (github) await fetchFace(github);

const before = fs.readFileSync(README, "utf-8");
const after = withSponsors(before, readmeSponsors(docsSiteUrl));
if (after === before) console.log("The README already shows everyone.");
else {
  fs.writeFileSync(README, after);
  console.log("Updated README.md.");
}

const onGithub = await publicSponsors();
const listed = new Set(sponsors.flatMap(({ github }) => (github ? [github.toLowerCase()] : [])));
const missing =
  onGithub && [...onGithub.keys()].filter((login) => !listed.has(login.toLowerCase()));
const stopped = new Set(
  [...(onGithub ?? [])].flatMap(([login, active]) => (active ? [] : [login.toLowerCase()])),
);
for (const sponsor of sponsors) {
  const monthly = sponsor.spot === "home" || sponsor.spot === "readme";
  if (monthly && !sponsor.ended && sponsor.github && stopped.has(sponsor.github.toLowerCase()))
    console.log(
      `${sponsor.name} stopped on GitHub. Set \`ended\` on their entry and run this again.`,
    );
}
if (!missing)
  console.log("Could not ask GitHub who sponsors publicly. Sign in with `gh auth login`.");
else if (missing.length > 0) console.log(`Not on the wall yet: ${missing.join(", ")}`);
else console.log("Everybody who sponsors publicly on GitHub is on the wall.");
