import { describe, expect, test } from "bun:test";
import path from "node:path";

const APP = path.resolve(import.meta.dir, "..");

/** Runs a script where loading `sharp` fails, the way it did in the deployed server. */
async function withoutSharp(script: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--eval",
      `import { mock } from "bun:test";
       mock.module("sharp", () => { throw new Error("sharp did not load"); });
       ${script}`,
    ],
    { cwd: APP, stdout: "pipe", stderr: "pipe" },
  );
  const [output, error, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { output: output.trim(), error, exit };
}

/**
 * Next loads the card files of a page to write its metadata. When one of them
 * needed `sharp` to load, every page the server drew answered 500, and that is
 * what Googlebot, Bingbot and Discord were given.
 */
describe("pages do not need sharp to answer", () => {
  test("every card file loads without it", async () => {
    const files = [...new Bun.Glob("app/**/{opengraph,twitter}-image.tsx").scanSync(APP)];
    expect(files.length).toBeGreaterThan(5);
    const { output, error } = await withoutSharp(
      `for (const file of ${JSON.stringify(files)}) await import("./" + file); console.log("loaded");`,
    );
    expect(output, error).toBe("loaded");
  });

  test("the card of a share link is drawn without it", async () => {
    const { output, error } = await withoutSharp(
      `const { default: card, contentType } = await import("./app/w/[code]/opengraph-image.tsx");
       const answer = await card({ params: Promise.resolve({ code: "damaged" }) });
       const bytes = await answer.arrayBuffer();
       console.log(JSON.stringify([contentType, answer.headers.get("content-type"), bytes.byteLength]));`,
    );
    expect(output, error).not.toBe("");
    const [declared, sent, size] = JSON.parse(output) as [string, string, number];
    expect(declared).toBe("image/png");
    expect(sent).toBe("image/png");
    // WhatsApp and others leave out a preview much larger than this.
    expect(size).toBeLessThan(600_000);
  });
});
