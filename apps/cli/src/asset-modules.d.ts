// Ambient declarations for `import x from "./file.ext" with { type: "file" }`.
// Bun resolves these imports to a filesystem path string at runtime (a real path
// in dev/npm-bundle, a `/$bunfs/` path inside a `bun build --compile` binary).
// `*.wasm` is declared here too because this program type-checks `@kunai/providers`
// source (via the `@/`→src path alias chain), which imports the VidKing WASM.
declare module "*.lua" {
  const path: string;
  export default path;
}

declare module "*.png" {
  const path: string;
  export default path;
}

declare module "*.webp" {
  const path: string;
  export default path;
}

declare module "*.wasm" {
  const path: string;
  export default path;
}
