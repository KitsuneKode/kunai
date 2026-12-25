import { bodyOf, createPhoneAnswers, refuse } from "@/app/serve/phone-answers";
import { PhoneLibrary } from "@/app/serve/phone-library";
import { PhonePlayback } from "@/app/serve/phone-playback";
import type { PhoneHome } from "@/app/serve/phone-types";
import { bootstrapCoreInfra, bootstrapPersistence } from "@/container/bootstrap-persistence";
import { bootstrapProviders } from "@/container/bootstrap-providers";
import { fetchArmIdGraph } from "@/services/catalog/arm-client";
import { CatalogIdentityService } from "@/services/catalog/CatalogIdentityService";
import { ContinueWatchingService } from "@/services/continuation/ContinueWatchingService";
import { SEARCH_SERVICE_DEFINITIONS } from "@/services/search/definitions";
import { SearchRegistryImpl } from "@/services/search/SearchRegistry";

import { ask, toBase64 } from "./bridge";

const PHONE = "phone";

/** Leaves the first thing to go on with where the widget finds it. */
async function tellWidget(answer: Response): Promise<void> {
  // SAFETY: `/api/home` answers with exactly this, from the same build.
  const { rows } = (await answer.json()) as PhoneHome;
  const next = rows.find((row) => row.label === "Continue watching")?.cards[0];
  if (!next) return;
  const { title, detail, poster } = next;
  const data = toBase64(new TextEncoder().encode(JSON.stringify({ title, detail, poster })));
  await ask({ write: "next.json", data });
}

/**
 * Kunai with its sources, history and settings, answering the page it runs in.
 * The same parts `kunai serve` uses, without the ones for a terminal, mpv,
 * downloads or other programs.
 */
export async function startKunai(): Promise<(request: Request) => Promise<Response>> {
  const core = bootstrapCoreInfra();
  const persistence = await bootstrapPersistence(undefined, core);
  // Kunai's own name lookups need connections a page cannot open. The phone does them.
  if (persistence.config.providerDns !== "system")
    await persistence.config.update({ providerDns: "system" });
  const providers = await bootstrapProviders(persistence);
  const container = {
    ...persistence,
    ...providers,
    continueWatchingService: new ContinueWatchingService(persistence.historyRepository),
    searchRegistry: new SearchRegistryImpl(core, [...SEARCH_SERVICE_DEFINITIONS]),
    catalogIdentityService: new CatalogIdentityService({
      arm: { fetchIds: fetchArmIdGraph },
      cache: persistence.catalogCrosswalk,
    }),
  };
  const playback = new PhonePlayback(container, { direct: true });
  const answers = createPhoneAnswers({ library: new PhoneLibrary(container), playback });

  return async (request) => {
    try {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/g/")) return await playback.media(request);
      const body = await bodyOf(request);
      if (!body) return refuse("The page sent something Kunai could not read.", 400);
      const answer = await answers(request, body, PHONE, request.signal);
      if (pathname === "/api/home" && answer.ok) void tellWidget(answer.clone());
      return answer;
    } catch (error) {
      if (request.signal.aborted) return refuse("Stopped.", 499);
      console.warn(error instanceof Error ? (error.stack ?? error.message) : String(error));
      return refuse("That did not work. Try again.", 502);
    }
  };
}
