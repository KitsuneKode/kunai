import { describe, expect, test } from "bun:test";

import { readServeOptions, SERVE_PORT } from "@/app/serve/run-serve";
import { parseCliArgs } from "@/cli-args";

const wifi = () => [
  { name: "wlan0", address: "192.168.1.20" },
  { name: "eth0", address: "10.0.0.5" },
];

describe("kunai serve", () => {
  test("stays on this computer unless Wi-Fi is asked for", () => {
    expect(readServeOptions([], wifi)).toEqual({
      address: null,
      port: SERVE_PORT,
      portChosen: false,
      openBrowser: true,
    });
    expect(readServeOptions(["--wifi"], wifi).address).toBe("192.168.1.20");
    expect(readServeOptions(["--address", "10.0.0.5"], wifi).address).toBe("10.0.0.5");
  });

  test.each([
    [["--address", "0.0.0.0"], /home addresses \(192\.168\.1\.20, 10\.0\.0\.5\)/],
    [["--address", "8.8.8.8"], /home addresses/],
    [["--port", "99999"], /1 to 65535/],
    [["--port"], /1 to 65535/],
    [["--public"], /unknown option --public/],
  ])("refuses %j", (argv, message) => {
    expect(() => readServeOptions(argv, wifi)).toThrow(message);
  });

  test("says so when there is no Wi-Fi to use", () => {
    expect(() => readServeOptions(["--wifi"], () => [])).toThrow(/no home network/);
  });

  test.each(["seven", "nerve", "steve"])("%s is still a search", (query) => {
    expect(parseCliArgs([query]).search).toBe(query);
  });
});
