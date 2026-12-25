/** Bun's `path` for browsers has no Windows half. Nothing on a phone has a Windows path. */
// oxlint-disable-next-line unicorn/prefer-node-protocol -- `node:path` leads back to this file
import path from "path";

export const {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  parse,
  relative,
  resolve,
  sep,
} = path;
export const posix = path;
export const win32 = path;
export default path;
