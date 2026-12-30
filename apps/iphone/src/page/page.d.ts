/** Runs the phone page; it exports nothing. */
declare module "@/app/serve/web/app.js" {}

/** Safari's own kind on iPhones, from iOS 17.1. */
declare var ManagedMediaSource: typeof MediaSource | undefined;

interface Window {
  KunaiInside: Partial<import("@/app/serve/phone-types").PhoneInside>;
}
