import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import type { CapabilitySnapshot } from "@/ui";

export type DownloadFeatureState = {
  readonly enabled: boolean;
  readonly usable: boolean;
  readonly status: "off" | "ready" | "missing-yt-dlp";
  readonly detail: string;
  readonly downloadPath: string | null;
};

export function resolveDownloadFeatureState({
  config,
  capabilities,
}: {
  readonly config: Pick<KitsuneConfig, "downloadsEnabled" | "downloadPath">;
  readonly capabilities?: Pick<CapabilitySnapshot, "ytDlp"> | null;
}): DownloadFeatureState {
  if (!config.downloadsEnabled) {
    return {
      enabled: false,
      usable: false,
      status: "off",
      detail: "Off",
      downloadPath: null,
    };
  }

  if (capabilities && !capabilities.ytDlp) {
    return {
      enabled: true,
      usable: false,
      status: "missing-yt-dlp",
      detail: "On, but yt-dlp is not installed",
      downloadPath: normalizedDownloadPath(config.downloadPath),
    };
  }

  return {
    enabled: true,
    usable: true,
    status: "ready",
    detail: "On",
    downloadPath: normalizedDownloadPath(config.downloadPath),
  };
}

function normalizedDownloadPath(path: string): string | null {
  const trimmed = path.trim();
  return trimmed.length > 0 ? trimmed : null;
}
