import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

import { isHomeAddress } from "./phone-gate";

export type HomeAddress = { readonly name: string; readonly address: string };

/** Networks that live inside this computer, or a tunnel: a phone on the Wi-Fi cannot reach them. */
const NOT_WIFI =
  /^(docker|br-|veth|virbr|vmnet|vboxnet|vEthernet|tun|tap|wg|utun|tailscale|zt|lxc|podman|cni|bridge)/i;
const LIKELY_WIFI = /^(wl|wlan|wi-?fi|en0|ap)/i;

/** This computer's addresses on the home network, the Wi-Fi one first. */
export function homeAddresses(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): readonly HomeAddress[] {
  return Object.entries(interfaces)
    .filter(([name]) => !NOT_WIFI.test(name))
    .flatMap(([name, entries]) =>
      (entries ?? [])
        .filter(
          ({ family, internal, address }) =>
            family === "IPv4" && !internal && isHomeAddress(address),
        )
        // A 169.254 address means the network never answered.
        .filter(({ address }) => !address.startsWith("169.254."))
        .map(({ address }) => ({ name, address })),
    )
    .toSorted((a, b) => Number(LIKELY_WIFI.test(b.name)) - Number(LIKELY_WIFI.test(a.name)));
}
