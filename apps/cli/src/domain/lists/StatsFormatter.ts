import type { ShowStat, WatchStats } from "./StatsService";

const BAR_FULL = "█";
const BAR_EMPTY = "░";

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export class StatsFormatter {
  formatTopShows(shows: readonly ShowStat[]): string {
    if (shows.length === 0) return "No shows watched yet.";

    const maxSeconds = Math.max(...shows.map((s) => s.totalSeconds), 1);
    const BAR_WIDTH = 10;
    const titleWidth = Math.max(...shows.map((s) => s.title.length), 10);

    return shows
      .map((s) => {
        const ratio = s.totalSeconds / maxSeconds;
        const filled = Math.round(ratio * BAR_WIDTH);
        const bar = BAR_FULL.repeat(filled) + BAR_EMPTY.repeat(BAR_WIDTH - filled);
        const title = s.title.padEnd(titleWidth).slice(0, titleWidth);
        const meta = `${s.episodeCount} ep, ${formatDuration(s.totalSeconds)}`;
        return `${title}  ${bar}  ${meta}`;
      })
      .join("\n");
  }

  formatSummaryLine(stats: WatchStats): string {
    const episodes = `${stats.totalEpisodes} ${stats.totalEpisodes === 1 ? "episode" : "episodes"}`;
    const watched = `${episodes}, ${formatDuration(stats.totalSeconds)} watched`;
    return stats.streakDays >= 2 ? `${watched}, ${stats.streakDays} days in a row` : watched;
  }

  formatWeeklyDigest(stats: WatchStats): string {
    const buckets = stats.weeklyBuckets;
    if (buckets.length === 0) return "No watch history yet.";

    const thisWeek = buckets[buckets.length - 1];
    if (!thisWeek) return "No watch history yet.";
    const lastWeek = buckets[buckets.length - 2];

    // Only the good news is worth a line: nobody wants a scolding for a busy week.
    const more = lastWeek && thisWeek.watchedCount > lastWeek.watchedCount;
    const time = formatDuration(thisWeek.totalSeconds);
    if (thisWeek.watchedCount === 0) return `You watched ${time} this week`;
    const count = `${thisWeek.watchedCount} ${thisWeek.watchedCount === 1 ? "episode" : "episodes"}`;
    return `You watched ${count} this week, ${time}${more ? ", more than last week" : ""}`;
  }
}
