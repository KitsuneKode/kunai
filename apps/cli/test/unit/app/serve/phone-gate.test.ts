import { describe, expect, test } from "bun:test";

import { homeAddresses } from "@/app/serve/home-network";
import { CODE_TRIES, createPhoneGate, isHomeAddress, isOwnRequest } from "@/app/serve/phone-gate";

const gate = () => createPhoneGate({ port: () => 8486 });
const wrong = (code: string) => (code === "111111" ? "222222" : "111111");

function requestWith(cookie: string): Request {
  return new Request("http://127.0.0.1:8486/api/home", { headers: { cookie } });
}

describe("connecting a phone", () => {
  test("the link's secret and the typed code each connect a device", () => {
    const { secret, code, pair, deviceOf, cookie, pairedCount } = gate();
    const byLink = pair({ secret });
    const byCode = pair({ code: `${code.slice(0, 3)} ${code.slice(3)}` });
    if (!byLink.ok || !byCode.ok) throw new Error("both should connect");
    const first = deviceOf(requestWith(cookie(byLink.token)));
    const second = deviceOf(requestWith(`theme=dark; ${cookie(byCode.token)}`));
    expect(first).toBeString();
    expect(second).toBeString();
    expect(first).not.toBe(second);
    expect(pairedCount()).toBe(2);
  });

  test("the code stops working after a few wrong tries, and the link does not", () => {
    let locked = 0;
    const { secret, code, pair } = createPhoneGate({
      port: () => 8486,
      onLocked: () => (locked += 1),
    });
    const answers = Array.from({ length: CODE_TRIES }, () => pair({ code: wrong(code) }));
    expect(answers.at(0)).toEqual({ ok: false, reason: "wrong", triesLeft: CODE_TRIES - 1 });
    expect(answers.at(-1)).toEqual({ ok: false, reason: "locked", triesLeft: 0 });
    expect(pair({ code })).toEqual({ ok: false, reason: "locked", triesLeft: 0 });
    expect(locked).toBe(1);
    expect(pair({ secret }).ok).toBe(true);
  });

  test("an old link does not use up the code", () => {
    const { code, pair } = gate();
    for (let tried = 0; tried <= CODE_TRIES; tried += 1) pair({ secret: "from-yesterday" });
    expect(pair({ code }).ok).toBe(true);
  });

  test("a cookie from another run is nobody", () => {
    const before = gate();
    const result = before.pair({ secret: before.secret });
    if (!result.ok) throw new Error("should connect");
    expect(gate().deviceOf(requestWith(before.cookie(result.token)))).toBeNull();
  });
});

describe("who may ask", () => {
  const hosts = new Set(["192.168.1.20:8486"]);
  const ask = (method: string, headers: Record<string, string>) =>
    isOwnRequest(new Request("http://192.168.1.20:8486/", { method, headers }), hosts);

  test.each([
    ["the page loading", "GET", { host: "192.168.1.20:8486" }, true],
    [
      "the page posting",
      "POST",
      { host: "192.168.1.20:8486", origin: "http://192.168.1.20:8486" },
      true,
    ],
    ["a site pointing its own name here", "GET", { host: "evil.example" }, false],
    [
      "a site posting from its own page",
      "POST",
      { host: "192.168.1.20:8486", origin: "https://evil.example" },
      false,
    ],
    ["a post that hides where it came from", "POST", { host: "192.168.1.20:8486" }, false],
    ["a sandboxed frame", "POST", { host: "192.168.1.20:8486", origin: "null" }, false],
  ] as const)("%s", (_name, method, headers, allowed) => {
    expect(ask(method, headers)).toBe(allowed);
  });

  test.each([
    ["127.0.0.1", true],
    ["::ffff:192.168.29.7", true],
    ["10.0.0.4", true],
    ["172.31.255.1", true],
    ["172.32.0.1", false],
    ["fe80::1", true],
    ["fd12:3456::1", true],
    ["8.8.8.8", false],
    ["2606:4700::1111", false],
    ["192.168.1", false],
  ])("%s is on a home network: %p", (address, home) => {
    expect(isHomeAddress(address)).toBe(home);
  });
});

test("the Wi-Fi address comes first, and tunnels and containers never appear", () => {
  const entry = (address: string, internal = false) => ({
    address,
    internal,
    family: "IPv4" as const,
    netmask: "255.255.255.0",
    mac: "00:00:00:00:00:00",
    cidr: null,
  });
  expect(
    homeAddresses({
      lo: [entry("127.0.0.1", true)],
      docker0: [entry("172.17.0.1")],
      tailscale0: [entry("10.9.0.2")],
      eth0: [entry("10.0.0.5"), entry("169.254.3.3")],
      wlan0: [entry("192.168.1.20")],
      ppp0: [entry("81.2.69.142")],
    }).map(({ address }) => address),
  ).toEqual(["192.168.1.20", "10.0.0.5"]);
});
