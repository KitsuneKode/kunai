import { activateCachedProviderHotfixManifest } from "@/app/providers/provider-definitions-actions";
import { refreshSourcesAfterStartup } from "@/app/providers/source-refresh";
import { CliUsageError } from "@/cli-args";
import { createContainer, disposeContainer, type Container } from "@/container";
import { openExternalUrl } from "@/infra/shell/open-external-url";
import {
  mirrorListMembershipChange,
  queueHistoryMirror,
} from "@/services/media-actions/create-container-media-action-router";
import type { parseNotificationMediaItem } from "@/services/notifications/notification-item";
import { savedFilters } from "@/services/persistence/saved-filters";
import { BACKGROUND_REFRESH_INTERVAL_MS } from "@/services/providers/provider-hotfix-manifest";
import { DownloadJobsRepository } from "@kunai/storage";

import { homeAddresses, type HomeAddress } from "./home-network";
import { createPhoneBackup } from "./phone-backup";
import { createPhoneCalendar } from "./phone-calendar";
import { PhoneDownloadManager } from "./phone-downloads";
import { createPhoneFollowing } from "./phone-following";
import { createPhoneGate } from "./phone-gate";
import { PhoneLibrary } from "./phone-library";
import { PhonePlayback } from "./phone-playback";
import { createPhoneHandler, listenForPhones } from "./phone-server";
import { changeSettings, readSettings } from "./phone-settings";
import { PhoneShelf } from "./phone-shelf";
import { createPhoneStats } from "./phone-stats";
import { createPhoneSync } from "./phone-sync";
import { drawQrCode, qrCode } from "./qr-code";

export const SERVE_PORT = 8486;
const LOOPBACK = "127.0.0.1";

export type ServeOptions = {
  /** Null: this computer only. */
  readonly address: string | null;
  readonly port: number;
  readonly openBrowser: boolean;
  readonly portChosen: boolean;
};

/** `kunai serve [--wifi] [--address <ip>] [--port <n>] [--no-open]` */
export function readServeOptions(
  argv: readonly string[],
  addresses: () => readonly HomeAddress[] = homeAddresses,
): ServeOptions {
  let wifi = false;
  let address: string | undefined;
  let port: number | undefined;
  let openBrowser = true;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--wifi") wifi = true;
    else if (flag === "--no-open") openBrowser = false;
    else if (flag === "--port") {
      port = Number(argv[(index += 1)]);
      if (!Number.isInteger(port) || port < 1 || port > 65_535)
        throw new CliUsageError("--port expected a number from 1 to 65535");
    } else if (flag === "--address") address = argv[(index += 1)] ?? "";
    else throw new CliUsageError(`unknown option ${flag} for kunai serve`);
  }
  const home = addresses();
  if (address !== undefined && !home.some((entry) => entry.address === address)) {
    const known = home.map((entry) => entry.address).join(", ") || "none";
    throw new CliUsageError(`--address expected one of this computer's home addresses (${known})`);
  }
  if (wifi && home.length === 0)
    throw new CliUsageError("--wifi found no home network. Connect to your Wi-Fi and try again");
  return {
    address: address ?? (wifi ? (home[0]?.address ?? null) : null),
    port: port ?? SERVE_PORT,
    portChosen: port !== undefined,
    openBrowser,
  };
}

function welcome(input: {
  readonly link: string;
  readonly plain: string;
  readonly code: string;
  readonly wifi: boolean;
  readonly colours: boolean;
}): string {
  const code = `${input.code.slice(0, 3)} ${input.code.slice(3)}`;
  if (!input.wifi)
    return [
      `Kunai is open in the browser on this computer: ${input.link}`,
      "For a phone on your Wi-Fi, stop this and run: kunai serve --wifi",
      "",
      "Press Ctrl+C to stop.",
    ].join("\n");
  const drawing = input.colours ? qrCode(input.link) : null;
  return [
    ...(drawing ? [drawQrCode(drawing), ""] : []),
    drawing
      ? "Scan this with the phone's camera. The phone must be on the same Wi-Fi."
      : `Open ${input.link} on a phone on the same Wi-Fi.`,
    `Or open ${input.plain} and type the code ${code}`,
    "",
    "Anyone on this Wi-Fi with the code can search, watch, and change your history, list and settings until you stop this.",
    "If the phone finds nothing, let Kunai through this computer's firewall.",
    "",
    "Press Ctrl+C to stop.",
  ].join("\n");
}

export async function runServe(argv: readonly string[]): Promise<number> {
  let options: ServeOptions;
  try {
    options = readServeOptions(argv);
  } catch (error) {
    if (!(error instanceof CliUsageError)) throw error;
    process.stderr.write(`kunai: ${error.message}\n`);
    return 2;
  }
  const container = await createContainer({ ownsTerminal: true });
  try {
    activateCachedProviderHotfixManifest(container);
    return await serve(container, options);
  } finally {
    await disposeContainer(container);
  }
}

function waitForSignal(): Promise<void> {
  return new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, resolve);
  });
}

export async function serve(
  container: Container,
  options: ServeOptions,
  waitForStop = waitForSignal,
  say: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Promise<number> {
  const stopping = new AbortController();

  const hosts = new Set<string>();
  let port = options.port;
  const gate = createPhoneGate({
    port: () => port,
    onPaired: () => say("A device connected."),
    onLocked: () =>
      say("Too many wrong codes, so the code stopped working. Start again for a new one."),
  });
  const playback = new PhonePlayback(container, {
    onSaved: (titleId, saved) => queueHistoryMirror(container, titleId, saved),
  });
  const library = new PhoneLibrary(container);
  const registerNotification = (
    item: NonNullable<ReturnType<typeof parseNotificationMediaItem>>,
  ) => {
    const lane = item.mediaKind === "anime" ? "anime" : "screen";
    const base = {
      id: item.titleId,
      type: item.contentType ?? (item.mediaKind === "movie" ? "movie" : "series"),
      title: item.title,
      year: "",
      overview: "",
      posterPath: null,
      metadataSource: "notifications",
      externalIds: item.externalIds,
    } as const;
    return library.register(
      item.mediaKind === "anime" ? { ...base, isAnime: true } : { ...base },
      lane,
    );
  };
  const following = createPhoneFollowing({
    followedTitleRepository: container.followedTitleRepository,
    notificationService: container.notificationService,
    historyRepository: container.historyRepository,
    updateService: container.updateService,
    register: registerNotification,
  });
  const shelf = new PhoneShelf(
    container,
    library,
    (item, present) => {
      void mirrorListMembershipChange(container, item, { list: "watchlist", present });
    },
    (item, present) => {
      void mirrorListMembershipChange(container, item, { list: "favorite", present });
    },
    (titleId, saved) => queueHistoryMirror(container, titleId, saved),
  );
  const settings = {
    read: () => readSettings(container.config),
    change: (body: Parameters<typeof changeSettings>[1]) => changeSettings(container.config, body),
  };
  const backup = createPhoneBackup({
    listService: container.listService,
    historyRepository: container.historyRepository,
    queueService: container.queueService,
    savedFilters,
    settings,
    runTransaction: (work) => container.dataDb.transaction(work)(),
  });
  const sync = createPhoneSync({
    syncService: container.syncService,
    historyRepository: container.historyRepository,
    config: container.config,
    canSignIn: true,
  });
  const downloads =
    process.env.KUNAI_ANDROID_APP === "1"
      ? new PhoneDownloadManager({
          supported: true,
          downloadJobs: new DownloadJobsRepository(container.dataDb),
          historyRepository: container.historyRepository,
          resolveStream: (known, title, episode, signal) =>
            playback.resolveForDownload(known, title, episode, signal),
          qualityPreference: () => container.config.seriesLanguageProfile.quality,
          audioPreference: () => container.config.animeLanguageProfile.audio,
          onSaved: (titleId, saved) => queueHistoryMirror(container, titleId, saved),
          onNotice: (state) => {
            process.stdout.write(`KUNAI_DOWNLOAD_STATE:${JSON.stringify(state)}\n`);
          },
        })
      : undefined;
  const handler = createPhoneHandler({
    gate,
    hosts,
    library,
    playback,
    shelf,
    calendar: createPhoneCalendar({
      container,
      register: (result, lane) => library.register(result, lane),
    }),
    following,
    backup,
    downloads,
    stats: createPhoneStats(container.statsService),
    sync,
    settings,
    closing: stopping.signal,
    onError: (message) =>
      container.diagnosticsService.record({
        category: "runtime",
        operation: "phone.request",
        level: "warn",
        message: "A request from the phone page failed",
        context: { error: message },
      }),
  });
  const addresses: [string, ...string[]] = options.address
    ? [options.address, LOOPBACK]
    : [LOOPBACK];
  const listen = (wanted: number) => listenForPhones({ addresses, port: wanted, handler });
  let server: ReturnType<typeof listen>;
  try {
    server = listen(port);
  } catch (error) {
    const taken = error instanceof Error && "code" in error && error.code === "EADDRINUSE";
    if (!taken) throw error;
    if (options.portChosen) {
      process.stderr.write(`kunai: port ${port} is in use. Choose another with --port.\n`);
      return 1;
    }
    server = listen(0);
  }
  port = server.port;
  for (const host of [...addresses, "localhost"]) {
    // As a browser writes it: port 80 is left out.
    hosts.add(new URL(`http://${host}:${port}`).host);
  }

  const plain = `http://${options.address ?? LOOPBACK}:${port}`;
  const link = `${plain}/#${gate.secret}`;
  const interactive = Boolean(process.stdout.isTTY);
  say(
    welcome({
      link,
      plain,
      code: gate.code,
      wifi: options.address !== null,
      colours: interactive && !process.env.NO_COLOR,
    }),
  );
  if (!options.address && options.openBrowser && interactive) void openExternalUrl(link);

  // A phone can leave this page open for days. Never overlap checks or hold up a request.
  let next: ReturnType<typeof setTimeout> | undefined;
  const refresh = async () => {
    try {
      await refreshSourcesAfterStartup(container, stopping.signal);
    } catch {
      if (!stopping.signal.aborted) container.logger.warn("Could not check for source updates");
    }
    if (!stopping.signal.aborted) next = setTimeout(refresh, BACKGROUND_REFRESH_INTERVAL_MS);
  };
  void refresh();
  await waitForStop();
  clearTimeout(next);
  say("\nStopping.");
  stopping.abort();
  downloads?.close();
  playback.close();
  await server.stop();
  return 0;
}
