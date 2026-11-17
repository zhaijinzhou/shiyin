import type { Episode } from '@shared/contracts'
import { episodeIdFor } from '../lib/id'
import type { ParsedEpisode } from './rss'

/**
 * RSS 中间模型 → 领域单集（ADR-005 稳定 ID 规则）。
 * 纯函数，便于单元测试覆盖 ID 稳定性。
 */
export function toEpisode(podcastId: string, parsed: ParsedEpisode, fallbackPubDate = 0): Episode {
  const pubDate = parsed.pubDate > 0 ? parsed.pubDate : fallbackPubDate
  const id = episodeIdFor({
    podcastId,
    guid: parsed.guid,
    audioUrl: parsed.audioUrl,
    title: parsed.title,
    pubDate
  })
  return {
    id,
    podcastId,
    title: parsed.title,
    description: parsed.descriptionText,
    pubDate,
    durationSec: parsed.durationSec,
    audioUrl: parsed.audioUrl,
    fileSize: parsed.fileSize,
    imageUrl: parsed.imageUrl,
    episodeNumber: parsed.episodeNumber,
    seasonNumber: parsed.seasonNumber,
    link: parsed.link,
    chaptersUrl: parsed.chaptersUrl,
    transcriptUrl: parsed.transcriptUrl,
    explicit: parsed.explicit,
    guid: parsed.guid,
    progress: null,
    starred: false,
    archived: false,
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}
