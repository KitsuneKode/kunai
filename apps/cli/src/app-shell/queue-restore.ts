// What bringing back an earlier Up Next needs from the app

import type { Container } from "@/container";
import type { RestoreQueueSessionDeps } from "@/domain/queue/restore-queue-session";

export function buildQueueRestoreDeps(container: Container): RestoreQueueSessionDeps {
  return {
    queue: container.queueService,
    readHistory: () => container.historyRepository.listLatestByTitle(),
  };
}
