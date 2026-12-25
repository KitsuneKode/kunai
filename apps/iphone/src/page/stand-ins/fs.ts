/** `node:fs` and `node:fs/promises` over the files in memory. */
import { Buffer } from "node:buffer";

import { files, put } from "../disk";

type Data = string | Uint8Array;
type ReadOptions = string | { readonly encoding?: string | null } | null;

const folders = new Set<string>(["/"]);

function missing(path: string): never {
  throw Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), {
    code: "ENOENT",
  });
}

function info(path: string) {
  const file = files.get(path);
  if (!file && !folders.has(path)) return undefined;
  return {
    size: file?.length ?? 0,
    mtimeMs: 0,
    mtime: new Date(0),
    isFile: () => file !== undefined,
    isDirectory: () => file === undefined,
    isSymbolicLink: () => false,
  };
}

export const existsSync = (path: string) => info(path) !== undefined;

export function readFileSync(path: string, options?: ReadOptions): string | Buffer {
  const file = files.get(path) ?? missing(path);
  const encoding = typeof options === "string" ? options : options?.encoding;
  return encoding ? new TextDecoder().decode(file) : Buffer.from(file);
}

export function writeFileSync(
  path: string,
  data: Data,
  options?: string | { readonly flag?: string },
): void {
  if (typeof options === "object" && options.flag === "wx" && files.has(path))
    throw Object.assign(new Error(`EEXIST: file already exists, '${path}'`), { code: "EEXIST" });
  put(path, new Uint8Array(typeof data === "string" ? new TextEncoder().encode(data) : data));
}

export function appendFileSync(path: string, data: Data): void {
  const before = files.get(path) ?? new Uint8Array();
  const more = typeof data === "string" ? new TextEncoder().encode(data) : data;
  put(path, new Uint8Array([...before, ...more]));
}

export function mkdirSync(path: string): void {
  for (let folder = path; folder.length > 1; folder = folder.slice(0, folder.lastIndexOf("/")))
    folders.add(folder);
}

export function renameSync(from: string, to: string): void {
  put(to, files.get(from) ?? missing(from));
  files.delete(from);
}

export function unlinkSync(path: string): void {
  if (!files.delete(path)) missing(path);
}

export function rmSync(path: string): void {
  for (const name of files.keys())
    if (name === path || name.startsWith(`${path}/`)) files.delete(name);
  folders.delete(path);
}

export function readdirSync(path: string): string[] {
  if (!folders.has(path)) missing(path);
  const inside = [...files.keys(), ...folders].filter((name) => name.startsWith(`${path}/`));
  return [...new Set(inside.map((name) => name.slice(path.length + 1).split("/")[0] ?? ""))];
}

export const statSync = (path: string) => info(path) ?? missing(path);
export function lstatSync(path: string, options?: { readonly throwIfNoEntry?: boolean }) {
  return options?.throwIfNoEntry === false ? info(path) : statSync(path);
}
export const realpathSync = (path: string) => path;
export function chmodSync(): void {}
export function accessSync(path: string): void {
  statSync(path);
}
export function copyFileSync(from: string, to: string): void {
  put(to, new Uint8Array(files.get(from) ?? missing(from)));
}

/** Nothing on the phone holds a file open; a caller that must is one that does not belong here. */
function noHandles(): never {
  throw new Error("open files are not available on the phone");
}
export {
  noHandles as closeSync,
  noHandles as utimesSync,
  noHandles as fchmodSync,
  noHandles as createReadStream,
  noHandles as createWriteStream,
  noHandles as fsyncSync,
  noHandles as openSync,
  noHandles as readSync,
  noHandles as watch,
  noHandles as writeSync,
};
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 } as const;
