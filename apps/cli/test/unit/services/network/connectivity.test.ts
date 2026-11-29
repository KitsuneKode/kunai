import { describe, expect, test } from "bun:test";

import { Connectivity } from "@/services/network/Connectivity";

describe("Connectivity", () => {
  test("one provider's DNS failure does not claim the internet is unavailable", () => {
    const connectivity = new Connectivity(() => false);
    connectivity.recordFailure("getaddrinfo ENOTFOUND cdn.example", "provider-error");
    expect(connectivity.getSnapshot().status).toBe("limited");
    expect(connectivity.isOnline()).toBe(true);
  });
  test("isOnline reflects offline mode intent over network reality", () => {
    const online = new Connectivity(() => false);
    online.recordFailure("ENOTFOUND api.example", "search-error");
    expect(online.isOnline()).toBe(true);

    const offline = new Connectivity(() => true);
    offline.recordSuccess("search-error");
    expect(offline.isOnline()).toBe(false);
  });

  test("limited network status still counts as online", () => {
    const connectivity = new Connectivity(() => false);
    connectivity.recordFailure("request timed out", "provider-error");
    expect(connectivity.getSnapshot().status).toBe("limited");
    expect(connectivity.isOnline()).toBe(true);
  });

  test("offline evidence stays sticky until an online operation succeeds", () => {
    const connectivity = new Connectivity(() => false);

    connectivity.recordFailure("ENETUNREACH", "search-error");
    connectivity.recordFailure("request timed out", "provider-error");

    expect(connectivity.getSnapshot()).toMatchObject({
      status: "offline",
      evidence: "provider-error",
      message: "request timed out",
    });
    expect(connectivity.isOnline()).toBe(false);

    connectivity.recordSuccess("search-error");
    expect(connectivity.getSnapshot().status).toBe("online");
  });

  test("subscribe fires when network reality changes", () => {
    const connectivity = new Connectivity(() => false);
    let calls = 0;
    connectivity.subscribe(() => {
      calls += 1;
    });

    connectivity.recordFailure("ENOTFOUND api.example", "search-error");
    expect(calls).toBe(1);
    expect(connectivity.isOnline()).toBe(true);
  });

  test("notifyIntentChanged fires subscribers when offline mode toggles", () => {
    let offlineMode = false;
    const connectivity = new Connectivity(() => offlineMode);
    let calls = 0;
    connectivity.subscribe(() => {
      calls += 1;
    });

    offlineMode = true;
    connectivity.notifyIntentChanged();
    expect(calls).toBe(1);
    expect(connectivity.isOnline()).toBe(false);
  });

  test("recordSuccess restores online after failure", () => {
    const connectivity = new Connectivity(() => false);
    connectivity.recordFailure("ENETUNREACH", "search-error");
    expect(connectivity.isOnline()).toBe(false);
    connectivity.recordSuccess("search-error");
    expect(connectivity.isOnline()).toBe(true);
  });
});

test("an explicit system network outage still disables online work", () => {
  const connectivity = new Connectivity(() => false);
  connectivity.recordFailure("connect ENETUNREACH", "provider-error");
  expect(connectivity.getSnapshot().status).toBe("offline");
  expect(connectivity.isOnline()).toBe(false);
});

test("a single host ECONNREFUSED does not flip offline", () => {
  const connectivity = new Connectivity(() => false);
  connectivity.recordFailure(
    "ECONNREFUSED: Unable to connect. Is the computer able to access the url?",
    "search-error",
  );
  connectivity.recordFailure(
    "ECONNREFUSED: Unable to connect. Is the computer able to access the url?",
    "poster-error",
  );
  expect(connectivity.getSnapshot().status).toBe("limited");
  expect(connectivity.isOnline()).toBe(true);
});

test("three provider DNS failures on distinct hosts stay limited", () => {
  const connectivity = new Connectivity(() => false);
  for (const host of ["vidking.example", "videasy.example", "allanime.example"]) {
    connectivity.recordFailure(`getaddrinfo ENOTFOUND ${host}`, "provider-error");
  }
  expect(connectivity.getSnapshot().status).toBe("limited");
  expect(connectivity.isOnline()).toBe(true);
});

test("three catalog failures on distinct hosts go offline and one success recovers", () => {
  const connectivity = new Connectivity(() => false);
  connectivity.recordFailure("getaddrinfo ENOTFOUND api.tmdb.org", "search-error");
  connectivity.recordFailure("getaddrinfo ENOTFOUND graphql.anilist.co", "manual-refresh");
  expect(connectivity.isOnline()).toBe(true);
  connectivity.recordFailure("getaddrinfo ENOTFOUND api.themoviedb.org", "startup-probe");
  expect(connectivity.getSnapshot().status).toBe("offline");
  expect(connectivity.isOnline()).toBe(false);

  connectivity.recordSuccess("search-error");
  expect(connectivity.getSnapshot().status).toBe("online");
  expect(connectivity.isOnline()).toBe(true);

  connectivity.recordFailure("getaddrinfo ENOTFOUND api.tmdb.org", "search-error");
  expect(connectivity.isOnline()).toBe(true);
});

test("a provider failure plus two catalog failures does not reach offline", () => {
  const connectivity = new Connectivity(() => false);
  connectivity.recordFailure("getaddrinfo ENOTFOUND vidking.example", "provider-error");
  connectivity.recordFailure("getaddrinfo ENOTFOUND api.tmdb.org", "search-error");
  connectivity.recordFailure("getaddrinfo ENOTFOUND graphql.anilist.co", "startup-probe");
  expect(connectivity.getSnapshot().status).toBe("limited");
  expect(connectivity.isOnline()).toBe(true);
});
