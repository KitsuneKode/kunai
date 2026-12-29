import type { Container } from "@/container";
import { QueueService } from "@/domain/queue/QueueService";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";
import type { ShellMode } from "@/domain/types";
import type { Logger } from "@/infra/logger/Logger";
import type { Span, Tracer } from "@/infra/tracer/Tracer";
import { ResultEnrichmentService } from "@/services/catalog/ResultEnrichmentService";
import { ConfigServiceImpl } from "@/services/persistence/ConfigServiceImpl";
import type { Provider } from "@/services/providers/Provider";
import type { ProviderRegistry } from "@/services/providers/ProviderRegistry";
import type { SearchRegistry } from "@/services/search/SearchRegistry";
import type { SearchDeps, SearchService } from "@/services/search/SearchService";
import {
  FollowedTitleRepository,
  HistoryRepository,
  QueueRepository,
  type KunaiDatabase,
} from "@kunai/storage";

import { createContainerFixture } from "./container-fixture";

type MutableContainerOverrides = { -readonly [K in keyof Container]?: Container[K] };

export function createNoopLogger(): Logger {
  const logger: Logger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    fatal() {},
    child: () => logger,
  };
  return logger;
}

export function createNoopTracer(): Tracer {
  const span: Span = {
    id: "test-span",
    name: "test-span",
    startTime: 0,
    attributes: {},
    events: [],
    setAttribute() {},
    addEvent() {},
    end() {},
  };
  return {
    span: async (_name, fn) => fn(span),
    getCurrentTrace: () => null,
    getCurrentSpan: () => null,
  };
}

export function createTestSearchDeps(): SearchDeps {
  return { logger: createNoopLogger(), tracer: createNoopTracer() };
}

export function createSingleProviderRegistry(provider: Provider): ProviderRegistry {
  return {
    get: () => provider,
    getManifest: () => undefined,
    getAll: () => [provider],
    getAllRegistered: () => [provider],
    getAllIds: () => [provider.metadata.id],
    getCompatible: () => [provider],
    getDefault: () => provider,
    getDefaultForMode: () => provider,
    getMetadata: () => provider.metadata,
    setPriority() {},
    syncModules() {},
  };
}

export function createSingleSearchRegistry(service: SearchService): SearchRegistry {
  return {
    get: (id) => (id === service.metadata.id ? service : undefined),
    getAll: () => [service],
    getAllIds: () => [service.metadata.id],
    getForProvider: () => service,
    getDefault: () => service,
  };
}

export function createStubSearchService(id = "tmdb", name = "TMDB"): SearchService {
  return {
    metadata: { id, name, description: "" },
    compatibleProviders: [],
    search: async () => [],
    getTitleDetails: async () => null,
  };
}

export function createBrowseSearchContainer(input: {
  readonly db: KunaiDatabase;
  readonly mode?: ShellMode;
  readonly providerId?: string;
  readonly providerRegistry?: ProviderRegistry;
  readonly searchRegistry?: SearchRegistry;
  readonly downloadedTitleIds?: readonly string[];
}): Container {
  const logger = createNoopLogger();
  const mode = input.mode ?? "series";
  const providerId = input.providerId ?? "tmdb";
  const config = new ConfigServiceImpl({
    load: async () => ({}),
    save: async () => {},
    reset: async () => {},
  });
  const stateManager = new SessionStateManagerImpl({ logger });
  stateManager.initialize(providerId, "hianime", {
    anime: { audio: "original", subtitle: "en" },
    series: { audio: "original", subtitle: "en" },
    movie: { audio: "original", subtitle: "en" },
  });
  stateManager.dispatch({ type: "SET_MODE", mode, provider: providerId });

  const historyRepository = new HistoryRepository(input.db);
  const queueService = new QueueService(new QueueRepository(input.db), "test");
  const followedTitleRepository = new FollowedTitleRepository(input.db);
  const downloaded = new Set(input.downloadedTitleIds ?? []);
  const resultEnrichmentService = new ResultEnrichmentService({
    historyRepository,
    offlineLibraryService: {
      peekRecordedArtifactStatuses: async (titleIds) =>
        titleIds
          .filter((titleId) => downloaded.has(titleId))
          .map((titleId) => ({ titleId, status: "ready" as const })),
    },
  });

  const overrides: MutableContainerOverrides = {
    logger,
    tracer: createNoopTracer(),
    config,
    stateManager,
    historyRepository,
    queueService,
    followedTitleRepository,
    resultEnrichmentService,
  };
  if (input.providerRegistry) overrides.providerRegistry = input.providerRegistry;
  if (input.searchRegistry) overrides.searchRegistry = input.searchRegistry;

  return createContainerFixture(overrides).container;
}
