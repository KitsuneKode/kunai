import { fetchTitlePage } from "@/services/catalog/title-page";
import type { ProviderExternalIds } from "@kunai/types";

import {
  buildDetailsFetchErrorSheet,
  buildDetailsSheet,
  type DetailsSheetModel,
} from "./details-sheet.model";

/** The page for a title whose details are not cached yet; a failure is a page too. */
export async function loadDetailsSheet(
  titleId: string,
  known: Parameters<typeof buildDetailsFetchErrorSheet>[0],
  externalIds: ProviderExternalIds | undefined,
  isAnime: boolean,
): Promise<DetailsSheetModel> {
  try {
    const page = { externalIds, isAnime };
    const detail = await fetchTitlePage(titleId, known.seed.type, undefined, page);
    return buildDetailsSheet({ ...known, detail });
  } catch {
    return buildDetailsFetchErrorSheet(known);
  }
}
