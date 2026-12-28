/** Direct HTTP sources with local caching and no relay or browser runtime. */
export function localStreamPolicy(providerId: string) {
  return {
    runtimePorts: [
      {
        runtime: "direct-http",
        operations: ["resolve-stream", "resolve-subtitles", "health-check"],
        browserSafe: false,
        relaySafe: false,
        localOnly: true,
      },
    ],
    cachePolicy: {
      ttlClass: "stream-manifest",
      scope: "local",
      keyParts: [
        "provider",
        providerId,
        "media-kind",
        "title",
        "season",
        "episode",
        "audio",
        "subtitle",
        "quality",
        "startup",
        "source",
        "stream",
      ],
      allowStale: true,
    },
    browserSafe: false,
    relaySafe: false,
  } as const;
}
