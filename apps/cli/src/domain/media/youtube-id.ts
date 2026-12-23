/** A video, playlist or channel, as opposed to a catalog title. */
export function isYoutubeTitleId(id: string | undefined): boolean {
  return id !== undefined && /^youtube(?:-playlist|-channel)?:/u.test(id);
}
