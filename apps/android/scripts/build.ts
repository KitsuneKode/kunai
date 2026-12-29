#!/usr/bin/env bun
// Builds the Android app: a small screen around Kunai's own Android program.
//
//   bun run scripts/build.ts --program <kunai-android-arm64> [--out <file.apk>] [--debug]
//
// --debug lets test/device.ts look inside the page. Never publish such a build.
//
// Needs a JDK (JAVA_HOME) and the Android SDK (ANDROID_HOME). No Gradle and no
// libraries. Android's own tools are enough.
//
// Android installs an update only when it is signed with the same key as the app
// it replaces. KUNAI_ANDROID_KEYSTORE and KUNAI_ANDROID_KEYSTORE_PASSWORD name
// that key. Without them the app gets a key made on this computer, for testing.

import { mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { $ } from "bun";

import { getKunaiPaths } from "../../../packages/storage/src/paths";
import cli from "../../cli/package.json";

const ROOT = join(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
const WORK = join(DIST, "work");
const BUILD_TOOLS = "36.0.0";
const TARGET_SDK = "36";
const MIN_SDK = "28";

/** The ELF header's machine field, and what Android calls that processor. */
const PROCESSORS: Record<number, string> = { 0xb7: "arm64-v8a", 0x3e: "x86_64" };

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`[android] set ${name}`);
  return value;
}

async function processorOf(program: string): Promise<string> {
  const header = new DataView(await Bun.file(program).slice(0, 20).arrayBuffer());
  const isElf = header.byteLength === 20 && header.getUint32(0) === 0x7f454c46;
  const name = isElf ? PROCESSORS[header.getUint16(18, true)] : undefined;
  if (!name) throw new Error(`[android] ${program} is not an Android program`);
  return name;
}

/** 0.5.1 becomes 5001: Android compares whole numbers and never goes back. */
function versionCode(version: string): string {
  const [major = 0, minor = 0, patch = 0] = version.split(/[.-]/).map(Number);
  return String(major * 1_000_000 + minor * 1_000 + patch);
}

async function signingKey(): Promise<{ store: string; password: string }> {
  const store = process.env.KUNAI_ANDROID_KEYSTORE;
  if (store) return { store: resolve(store), password: setting("KUNAI_ANDROID_KEYSTORE_PASSWORD") };
  const test = join(DIST, "test-key.p12");
  const secret = Bun.file(join(DIST, "test-key.txt"));
  if (!(await secret.exists())) await secret.write(crypto.randomUUID());
  const password = await secret.text();
  if (!(await Bun.file(test).exists())) {
    await $`${java("keytool")} -genkeypair -alias kunai -dname ${"CN=Kunai test build"} \
  -keyalg RSA -keysize 3072 -validity 10000 -storetype PKCS12 \
  -keystore ${test} -storepass ${password}`.quiet();
  }
  return { store: test, password };
}

const { values } = parseArgs({
  options: {
    program: { type: "string" },
    out: { type: "string" },
    version: { type: "string" },
    "version-code": { type: "string" },
    debug: { type: "boolean", default: false },
  },
});
if (!values.program) throw new Error("[android] --program needs Kunai's Android program");
if (!values.debug && (values.version || values["version-code"])) {
  throw new Error("[android] test version overrides need --debug");
}
const appVersion = values.version ?? cli.version;
const appVersionCode = values["version-code"] ?? versionCode(appVersion);
const program = resolve(values.program);
const processor = await processorOf(program);
const out = resolve(values.out ?? join(DIST, `kunai-${processor}.apk`));

const javaHome = setting("JAVA_HOME");
const sdk = setting("ANDROID_HOME");
const java = (tool: string) => join(javaHome, "bin", tool);
const android = (tool: string) => join(sdk, "build-tools", BUILD_TOOLS, tool);
const platform = join(sdk, "platforms", `android-${TARGET_SDK}`, "android.jar");

await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, "classes"), { recursive: true });
await mkdir(join(WORK, "app/lib", processor), { recursive: true });
$.cwd(WORK);
// d8 and apksigner look for java on the PATH.
const env = { ...process.env, PATH: `${join(javaHome, "bin")}:${process.env.PATH}` };
$.env(env);

await $`${android("aapt2")} compile --dir ${join(ROOT, "res")} -o res.zip`;
await $`${android("aapt2")} link -o app.apk --java generated -I ${platform} \
  --manifest ${join(ROOT, "AndroidManifest.xml")} \
  --min-sdk-version ${MIN_SDK} --target-sdk-version ${TARGET_SDK} \
  --version-code ${appVersionCode} --version-name ${appVersion} \
  ${values.debug ? ["--debug-mode"] : []} res.zip`;

const files = async (directory: string) =>
  (await readdir(directory)).map((name) => join(directory, name));
async function writePathsJava() {
  // Engine sets HOME to getFilesDir(). The job also runs when the engine is stopped.
  const paths = getKunaiPaths({ platform: "linux", homeDir: "/app", env: {} });
  await Bun.write(
    join(WORK, "Paths.java"),
    `package in.kitsunekode.kunai;
final class Paths { static final String CONFIG = ${JSON.stringify(paths.configPath.slice("/app/".length))}; }
`,
  );
}
await writePathsJava();
// Older phones need calls that newer Android versions deprecate, so that warning is off.
await $`${java("javac")} --release 17 -Xlint:all,-options,-deprecation -Werror -encoding UTF-8 \
  -classpath ${platform} -d classes Paths.java generated/in/kitsunekode/kunai/R.java \
  ${await files(join(ROOT, "src/in/kitsunekode/kunai"))}`;
await $`${android("d8")} --release --min-api ${MIN_SDK} --lib ${platform} --output app \
  ${await files(join(WORK, "classes/in/kitsunekode/kunai"))}`;

await Bun.write(join(WORK, "app/lib", processor, "libkunai.so"), Bun.file(program));
await $`${java("jar")} --update --no-manifest --file app.apk -C app .`;
await $`${android("zipalign")} -f 4 app.apk aligned.apk`;
const key = await signingKey();
await $`${android("apksigner")} sign --ks ${key.store} --ks-pass env:KEY_PASSWORD \
  --v4-signing-enabled false --out ${out} aligned.apk`.env({
  ...env,
  KEY_PASSWORD: key.password,
});
await rm(WORK, { recursive: true, force: true });
const size = (Bun.file(out).size / 1024 / 1024).toFixed(1);
console.log(`[android] ${out} (${size} MiB, ${processor}, version ${appVersion})`);
