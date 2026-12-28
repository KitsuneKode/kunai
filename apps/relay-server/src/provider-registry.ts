import {
  allmangaProviderModule,
  anidapProviderModule,
  anilightProviderModule,
  animeggProviderModule,
  anizoneProviderModule,
  hianimeProviderModule,
  kaizokuFilmsProviderModule,
  kaizokuProviderModule,
  kickassanimeProviderModule,
  koianimeProviderModule,
  movyProviderModule,
  vidrockProviderModule,
  miruroProviderModule,
  piratexplayProviderModule,
  rivestreamProviderModule,
  vidlinkProviderModule,
} from "@kunai/providers";
import { buildProviderRelayRegistry } from "@kunai/relay";

/**
 * Every production provider whose manifest declares `relayProfile` must appear
 * here — a missing entry answers `unknown-provider` for a provider the CLI
 * expects the relay to serve, and `buildRelayDriftProbes` derives its probes
 * from this registry so the drift check can't see its own gap. The roster
 * parity test in `apps/cli/test/unit/container/relay-roster.test.ts` pins this
 * list against the relayable production modules.
 */
export const relayProviderModules = [
  vidlinkProviderModule,
  vidrockProviderModule,
  rivestreamProviderModule,
  movyProviderModule,
  allmangaProviderModule,
  hianimeProviderModule,
  animeggProviderModule,
  anizoneProviderModule,
  kickassanimeProviderModule,
  miruroProviderModule,
  anilightProviderModule,
  anidapProviderModule,
  kaizokuProviderModule,
  kaizokuFilmsProviderModule,
  piratexplayProviderModule,
  koianimeProviderModule,
] as const;

export const relayRegistry = buildProviderRelayRegistry(relayProviderModules);
