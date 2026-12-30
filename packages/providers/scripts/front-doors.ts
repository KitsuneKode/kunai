// A page per source that answers when its site is up, so the status sweep can
// tell "the site is down" from "our adapter broke". Kept out of the roster
// because the app never reads it. A source without one does not typecheck.
import type { ProductionProviderId } from "../src/roster";

export const FRONT_DOORS = {
  vidlink: "https://vidlink.pro",
  vidrock: "https://vidrock.net",
  rivestream: "https://www.rivestream.app",
  movy: "https://api.wecollege.net",
  cineruv: "https://api.cineruv.website",
  modiplay: "https://rozgarlelo.modiplay.xyz",
  punkflix: "https://punkflix.net",
  "kaizoku-films": "https://movies.kaizoku.site",
  cyneva: "https://cyneva.space",
  animelok: "https://animelok.cc",
  vumeto: "https://vumeto.live",
  animesalt: "https://animesalt.cx",
  imovies: "https://imovies.st",
  hianime: "https://hianime.fm",
  miruro: "https://www.miruro.bz",
  animegg: "https://www.animegg.org",
  kickassanime: "https://kaa.al",
  anilight: "https://api.anilight.live",
  kaizoku: "https://kaizoku.site",
  anizone: "https://anizone.to",
  piratexplay: "https://piratexplay.cc",
  anidap: "https://anidap.lol",
  allanime: "https://api.allanime.day",
  koianime: "https://koianime.lol",
  aniclover: "https://aniclover.cc",
  youtube: "https://www.youtube.com",
} as const satisfies Readonly<Record<ProductionProviderId, string>>;
