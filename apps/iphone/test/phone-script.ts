import { scriptSide, toBase64 } from "../src/page/bridge";

type Asked = {
  readonly id: number;
  readonly fetch?: { readonly url: string; readonly headers: Record<string, string> };
  readonly read?: string;
  readonly write?: string;
  readonly data?: string;
};

/** Stands in for the Scriptable script: keeps files in a map and answers fetches from `sites`. */
export function phoneScript(
  sites: (asked: NonNullable<Asked["fetch"]>) => {
    readonly status?: number;
    readonly body?: string;
    readonly headers?: Record<string, string>;
    readonly never?: boolean;
  } = () => ({}),
) {
  const kept = new Map<string, string>();
  const asked: Asked[] = [];
  const listen = () =>
    scriptSide.next((question) => {
      const one: Asked = JSON.parse(question);
      asked.push(one);
      listen();
      if (one.read) {
        const file = kept.get(one.read);
        scriptSide.reply(one.id, file === undefined ? 404 : 200, file ?? "", {}, "");
      } else if (one.write) {
        kept.set(one.write, one.data ?? "");
        scriptSide.reply(one.id, 200, "", {}, "");
      } else if (one.fetch) {
        const { status = 200, body = "", headers = {}, never } = sites(one.fetch);
        if (never) return;
        const data = toBase64(new TextEncoder().encode(body));
        scriptSide.reply(one.id, status, data, headers, one.fetch.url);
      }
    });
  listen();
  return { kept, asked };
}
