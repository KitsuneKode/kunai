// A page per source that answers when its site is up, so the status sweep can
// tell "the site is down" from "our adapter broke". Kept out of the roster
// because the app never reads it. A source without one does not typecheck.
import type { ProductionProviderId } from "../src/roster";

export const FRONT_DOORS = {
  vidlink: "https://vidlink.pro",
  vidrock: "https://vidrock.net",
  rivestream: "https://www.rivestream.app",
  movy: "https://api.wecollege.net",
  vidbolt: "https://vidbolt.pro",
  filesun: "https://pal.hls.lol",
  cineruv: "https://api.cineruv.website",
  vidly: "https://vidly.pro",
  modiplay: "https://rozgarlelo.modiplay.xyz",
  hianime: "https://hianime.fm",
  miruro: "https://www.miruro.bz",
  animegg: "https://www.animegg.org",
  animeonsen: "https://api.animeonsen.xyz",
  kickassanime: "https://kaa.al",
  anilight: "https://api.anilight.live",
  anizone: "https://anizone.to",
  anidap: "https://anidap.lol",
  animeparadise: "https://api.animeparadise.moe",
  allanime: "https://api.allanime.day",
  youtube: "https://www.youtube.com",
} as const satisfies Readonly<Record<ProductionProviderId, string>>;
