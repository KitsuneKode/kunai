import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("closing takes along the picture files no terminal has read", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pictures-"));
  const transport = join(import.meta.dir, "../../src/image/kitty-transport.ts");
  const script = `
    import { readdirSync } from "node:fs";
    const { transmitKittyTempFile } = await import(${JSON.stringify(transport)});
    await transmitKittyTempFile("a=t,f=100,i=1,", new Uint8Array(64));
    await transmitKittyTempFile("a=t,f=100,i=2,", new Uint8Array(64));
    console.error(readdirSync(${JSON.stringify(folder)}).length);
    process.exit(0);`;
  try {
    const child = Bun.spawn([process.execPath, "-e", script], {
      cwd: join(import.meta.dir, "../.."),
      env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder },
      stdout: "ignore",
      stderr: "pipe",
    });
    const written = await new Response(child.stderr).text();
    expect(await child.exited).toBe(0);
    expect(written.trim()).toBe("2");
    expect(await readdir(folder)).toEqual([]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
