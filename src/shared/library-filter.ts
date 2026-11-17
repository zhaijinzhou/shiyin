import type { Episode, Podcast } from './contracts'

/**
 * Podcasting 2.0 能力过滤（REQ-01-010）。
 *
 * 能力来源：
 * - chapters：节目级标记（由单集 `podcast:chapters` 聚合）或任一单集带 chaptersUrl；
 * - transcripts：节目级标记或任一单集带 transcriptUrl；
 * - funding：仅节目级 `podcast:funding` 标记。
 *
 * 解析层已把「标签格式非法」视为不具备该能力（不会抛错），因此这里只需读标志位。
 */
export type CapabilityFilter = 'all' | 'chapters' | 'transcripts' | 'funding'

export const CAPABILITY_FILTERS: CapabilityFilter[] = ['all', 'chapters', 'transcripts', 'funding']

export interface PodcastCapabilities {
  chapters: boolean
  transcripts: boolean
  funding: boolean
}

export function podcastCapabilities(podcast: Podcast, episodes: Episode[]): PodcastCapabilities {
  const flags = podcast.podcasting2
  const ownEpisodes = episodes.filter((episode) => episode.podcastId === podcast.id)
  return {
    chapters: Boolean(flags?.chapters) || ownEpisodes.some((episode) => Boolean(episode.chaptersUrl)),
    transcripts: Boolean(flags?.transcripts) || ownEpisodes.some((episode) => Boolean(episode.transcriptUrl)),
    funding: Boolean(flags?.funding)
  }
}

export function podcastMatchesCapability(podcast: Podcast, episodes: Episode[], filter: CapabilityFilter): boolean {
  if (filter === 'all') return true
  return podcastCapabilities(podcast, episodes)[filter]
}

export function filterPodcastsByCapability(
  podcasts: Podcast[],
  episodes: Episode[],
  filter: CapabilityFilter
): Podcast[] {
  if (filter === 'all') return podcasts
  return podcasts.filter((podcast) => podcastMatchesCapability(podcast, episodes, filter))
}
