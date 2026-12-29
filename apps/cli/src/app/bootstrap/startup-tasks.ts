// Upkeep that runs once the first screen is up, in this order

import type { Container } from "@/container";

import type { PostPaintStartupTask } from "./post-paint-startup-work";

export function startupTasks(
  container: Container,
  options: { readonly debug: boolean; readonly cleanUpDownloads: () => Promise<void> },
): readonly PostPaintStartupTask[] {
  const { logger } = container;
  return [
    {
      id: "storage-maintenance",
      run: () => container.storageMaintenance.runStartupMaintenance().then(() => undefined),
    },
    {
      id: "stale-temp-files",
      run: async () => {
        const { removeStaleTempFiles } = await import("@/infra/fs/stale-temp-files");
        await removeStaleTempFiles();
      },
    },
    { id: "download-cleanup-scan", run: options.cleanUpDownloads },
    {
      id: "source-refresh",
      run: async () => {
        const { startSourceRefresh } = await import("@/app/providers/source-refresh");
        await startSourceRefresh(container, container.backgroundWorkScheduler.closing);
      },
    },
    {
      id: "history-identity-backfill",
      run: async () => {
        const { runHistoryIdentityEnrichBackfill } =
          await import("@/services/history-metadata/HistoryIdentityEnrichBackfill");
        const stats = await runHistoryIdentityEnrichBackfill({
          db: container.dataDb,
          identity: container.catalogIdentityService,
          log: options.debug ? (message) => logger.info(message) : undefined,
        });
        if (stats.enriched > 0) logger.info("History identity backfill", { ...stats });
      },
    },
  ];
}
