/**
 * Runs Kunai for iPhone in Apple's simulator on a Mac: `bun test/simulator/run.ts`.
 * Prints what the page, the script and the network did, and keeps pictures in `dist/simulator`.
 * It asks real sources, so a title that does not play says little by itself. The log says why.
 */
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { $ } from "bun";

/** `0` plays in the iPhone's full-screen player only, as some apps ask of their pages. */
const inline = process.argv[2] === "0" ? "0" : "1";
const LIMIT_MS = 9 * 60_000;
const ID = "dev.kunai.simulator";
const here = import.meta.dir;
const dist = join(here, "../../dist");
const app = join(dist, "simulator/Host.app");
const pictures = join(dist, "simulator");

await rm(pictures, { recursive: true, force: true });
await mkdir(app, { recursive: true });
const sdk = (await $`xcrun --sdk iphonesimulator --show-sdk-path`.text()).trim();
await $`xcrun swiftc -parse-as-library -swift-version 5 -sdk ${sdk} -target ${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-ios17.4-simulator ${join(here, "Host.swift")} -o ${join(app, "Host")}`;
await Bun.write(
  join(app, "Info.plist"),
  `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${ID}</string>
<key>CFBundleExecutable</key><string>Host</string>
<key>CFBundleName</key><string>Kunai</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>UILaunchScreen</key><dict/>
</dict></plist>
`,
);
for (const name of ["scriptable.js", "drive.js"]) await cp(join(here, name), join(app, name));
for (const name of ["page.html", "Kunai.js"]) await cp(join(dist, name), join(app, name));

type Phone = { readonly udid: string; readonly name: string; readonly state: string };
const { devices }: { devices: Readonly<Record<string, readonly Phone[]>> } =
  await $`xcrun simctl list devices available --json`.json();
const system = Object.keys(devices)
  .filter(
    (name) =>
      /iOS-\d/.test(name) && devices[name]?.some((phone) => phone.name.startsWith("iPhone")),
  )
  .sort((one, two) => one.localeCompare(two, "en", { numeric: true }))
  .at(-1);
const phone = devices[system ?? ""]?.find(({ name }) => /^iPhone \d+( Pro)?$/.test(name));
if (!phone) throw new Error("this Mac has no iPhone simulator");
console.log(`${phone.name}, ${system?.split(".").at(-1)}`);
if (phone.state !== "Booted") await $`xcrun simctl boot ${phone.udid}`;
await $`xcrun simctl bootstatus ${phone.udid}`.quiet();
await $`xcrun simctl install ${phone.udid} ${app}`;

const running = Bun.spawn(
  [
    "env",
    `SIMCTL_CHILD_INLINE=${inline}`,
    "xcrun",
    "simctl",
    "launch",
    "--console-pty",
    phone.udid,
    ID,
  ],
  {
    stdout: "pipe",
    stderr: "inherit",
  },
);
const limit = setTimeout(() => running.kill(), LIMIT_MS);
const start = performance.now();
let rest = "";
let finished = "";
const shots: Promise<number>[] = [];
for await (const chunk of running.stdout.pipeThrough(new TextDecoderStream())) {
  const lines = (rest + chunk).split(/\r?\n/);
  rest = lines.pop() ?? "";
  for (const line of lines) {
    // The simulator says this about its own player, hundreds of times.
    if (line.includes("hasMediaCharacteristic")) continue;
    console.log(`${((performance.now() - start) / 1000).toFixed(1).padStart(6)} ${line}`);
    const shot = /DRIVE SHOT (\w+) ?(\d*)/.exec(line);
    // Bun starts a command when something waits for it.
    if (shot)
      shots.push(
        $`xcrun simctl io ${phone.udid} screenshot ${join(pictures, `${shot[1]}${shot[2]}.png`)}`
          .quiet()
          .nothrow()
          .then(({ exitCode }) => exitCode),
      );
    finished ||= /DRIVE FINISHED (.*)/.exec(line)?.[1] ?? "";
  }
  if (finished) break;
}
clearTimeout(limit);
await Promise.all(shots);
running.kill();
await $`xcrun simctl terminate ${phone.udid} ${ID}`.quiet().nothrow();
console.log(finished ? `Played ${finished}.` : "It did not get to the end.");
process.exitCode = finished && !finished.startsWith("0") ? 0 : 1;
