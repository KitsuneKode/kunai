import * as sync from "./fs";

const later =
  <A extends readonly unknown[], R>(act: (...given: A) => R) =>
  async (...given: A): Promise<R> =>
    act(...given);

export const access = later(sync.accessSync);
export const appendFile = later(sync.appendFileSync);
export const chmod = later(sync.chmodSync);
export const copyFile = later(sync.copyFileSync);
export const lstat = later(sync.lstatSync);
export const mkdir = later(sync.mkdirSync);
export const readdir = later(sync.readdirSync);
export const readFile = later(sync.readFileSync);
export const realpath = later(sync.realpathSync);
export const rename = later(sync.renameSync);
export const rm = later(sync.rmSync);
export const stat = later(sync.statSync);
export const unlink = later(sync.unlinkSync);
export const utimes = later(sync.accessSync);
export const writeFile = later(sync.writeFileSync);
export const constants = sync.constants;

/** Only for writing a whole file and letting go of it, which is how settings are saved. */
export async function open(path: string, flag: string) {
  if (flag === "wx") sync.writeFileSync(path, "", { flag });
  return {
    writeFile: later((data: string | Uint8Array) => sync.writeFileSync(path, data)),
    sync: later(() => {}),
    datasync: later(() => {}),
    chmod: later(() => {}),
    close: later(() => {}),
  };
}
