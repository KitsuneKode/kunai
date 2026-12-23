import { isPlaceholderTitleName, mergeBackfillExternalIds } from "@kunai/core";
import type { ProviderExternalIds } from "@kunai/types";

import type { KunaiDatabase } from "../sqlite";
import { parseExternalIds } from "./download-job-json";

export type FollowedTitlePreference = "implicit" | "following" | "muted";

export interface FollowedTitleRecord {
  readonly titleId: string;
  readonly mediaKind: string;
  readonly title: string;
  readonly preference: FollowedTitlePreference;
  readonly updatedAt: string;
  readonly externalIds?: ProviderExternalIds;
}

interface FollowedTitleRow {
  readonly title_id: string;
  readonly media_kind: string;
  readonly title: string;
  readonly preference: FollowedTitlePreference;
  readonly updated_at: string;
  readonly external_ids_json: string | null;
}

function mapFollowedTitleRow(row: FollowedTitleRow): FollowedTitleRecord {
  return {
    titleId: row.title_id,
    mediaKind: row.media_kind,
    title: row.title,
    preference: row.preference,
    updatedAt: row.updated_at,
    externalIds: parseExternalIds(row.external_ids_json),
  };
}

export class FollowedTitleRepository {
  constructor(private readonly db: KunaiDatabase) {}

  upsert(input: FollowedTitleRecord): FollowedTitleRecord {
    // Following or muting a title must not rename it. A caller holding only an
    // id passes a stand-in name; the preference is the thing it means to change.
    const existing = this.get(input.titleId);
    const title =
      existing?.title &&
      isPlaceholderTitleName(input.title, input.titleId) &&
      !isPlaceholderTitleName(existing.title, existing.titleId)
        ? existing.title
        : input.title;
    const externalIds = mergeBackfillExternalIds(existing?.externalIds, input.externalIds);
    this.db
      .query(
        `INSERT INTO followed_titles
           (title_id, media_kind, title, preference, updated_at, external_ids_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(title_id) DO UPDATE SET
           media_kind = excluded.media_kind,
           title = excluded.title,
           preference = excluded.preference,
           updated_at = excluded.updated_at,
           external_ids_json = excluded.external_ids_json`,
      )
      .run(
        input.titleId,
        input.mediaKind,
        title,
        input.preference,
        input.updatedAt,
        externalIds ? JSON.stringify(externalIds) : null,
      );
    const row = this.get(input.titleId);
    if (!row) throw new Error(`Followed title not found after upsert: ${input.titleId}`);
    return row;
  }

  /**
   * Remove the row outright. Session-undo restore of "title had no row":
   * unfollow-by-upsert would leave an `implicit` row that never existed
   * before, which reads as an unfollow signal to notification derivation —
   * absence must restore as absence.
   */
  delete(titleId: string): void {
    this.db.query("DELETE FROM followed_titles WHERE title_id = ?").run(titleId);
  }

  get(titleId: string): FollowedTitleRecord | undefined {
    const row = this.db
      .query<FollowedTitleRow, [string]>("SELECT * FROM followed_titles WHERE title_id = ?")
      .get(titleId);
    return row ? mapFollowedTitleRow(row) : undefined;
  }

  listByPreference(preference: FollowedTitlePreference): FollowedTitleRecord[] {
    return this.db
      .query<FollowedTitleRow, [FollowedTitlePreference]>(
        "SELECT * FROM followed_titles WHERE preference = ? ORDER BY updated_at DESC",
      )
      .all(preference)
      .map(mapFollowedTitleRow);
  }
}
