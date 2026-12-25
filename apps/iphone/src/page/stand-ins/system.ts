/** The parts of a computer an iPhone page does not have: programs, ports, its own name lookups. */

function notHere(): never {
  throw new Error("not available on the phone");
}

/** The phone looks names up itself; `network.ts` puts the name back into the address. */
export const lookup = async () => [{ address: "1.1.1.1", family: 4 }];

export const homedir = () => "/kunai";
export const tmpdir = () => "/kunai/tmp";
export const hostname = () => "iphone";
export const networkInterfaces = () => ({});
export const userInfo = () => ({ username: "phone" });
export const cpus = () => [];
export const totalmem = () => 0;
export const release = () => "";
export const isIP = (host: string) =>
  host.includes(":") ? 6 : /^\d+(\.\d+){3}$/.test(host) ? 4 : 0;

export {
  notHere as brotliDecompress,
  notHere as brotliDecompressSync,
  notHere as createBrotliDecompress,
  notHere as createGunzip,
  notHere as createInflate,
  notHere as createServer,
  notHere as exec,
  notHere as execFile,
  notHere as gunzip,
  notHere as gunzipSync,
  notHere as inflateSync,
  notHere as request,
  notHere as spawn,
  notHere as spawnSync,
  notHere as zstdDecompressSync,
};
export class Agent {
  readonly keepAlive = false;
}
export default { homedir, tmpdir, hostname };
