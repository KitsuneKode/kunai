// How old a message from the server is by the time it is read
//
// Both sides send their clock and get it back. The round trip is averaged, and
// what our side takes longer than the server's counts as extra delay.

const KEEP = 0.85;

export function createSyncplayPing(seconds: () => number) {
  let trip = 0;
  let average = 0;
  let delay = 0;
  return {
    /** Our clock came back; `serverRtt` is the trip as the server measured it. */
    heard(sentAt: number, serverRtt: number): void {
      const now = seconds() - sentAt;
      if (now < 0 || serverRtt < 0) return;
      trip = now;
      average = average === 0 ? trip : average * KEEP + trip * (1 - KEEP);
      delay = average / 2 + Math.max(0, trip - serverRtt);
    },
    trip: () => trip,
    delay: () => delay,
  };
}
