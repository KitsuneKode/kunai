import type { TitleDetail } from "@/domain/catalog/title-detail";
import { isYoutubeTitleId } from "@/domain/media/youtube-id";
import { fetchVideoDetail } from "@/services/youtube/youtube-video-detail";

import { fetchTitleDetail } from "./TitleDetailService";

export { peekTitleDetail } from "./TitleDetailService";

/** What a title's own page says. Videos have no catalog entry, so YouTube answers for them. */
export function fetchTitlePage(
  ...request: Parameters<typeof fetchTitleDetail>
): Promise<TitleDetail> {
  const [id, type, signal] = request;
  return isYoutubeTitleId(id) ? fetchVideoDetail(id, type, signal) : fetchTitleDetail(...request);
}
