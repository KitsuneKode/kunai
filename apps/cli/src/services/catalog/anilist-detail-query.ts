/** One AniList entry: what its page says about it. */
export const ANILIST_DETAIL_QUERY = `
query($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    idMal
    averageScore
    title { romaji english native }
    description(asHtml: false)
    genres
    episodes
    duration
    format
    status
    startDate { year month day }
    endDate { year }
    coverImage { extraLarge large }
    bannerImage
    streamingEpisodes { title thumbnail }
    nextAiringEpisode { episode }
    trailer { id site }
    studios(isMain: true) { nodes { name } }
    characters(role: MAIN, page: 1, perPage: 15, sort: [ROLE]) {
      nodes {
        name { full }
        image { medium }
        gender
      }
    }
    externalLinks { site url type }
  }
}
`;
