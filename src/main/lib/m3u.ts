import type { Episode, Podcast } from '@shared/contracts'

/**
 * 手动播放列表导出（REQ-02-011「可分享」）。
 *
 * - M3U：最通用的播放列表交换格式，其他播放器可直接导入；
 *   已下载单集写本地绝对路径（可离线），否则写原始音频 URL。
 * - 分享文本：Markdown 列表，方便粘贴到笔记/聊天软件。
 */
export function buildM3u(input: { episodes: Episode[]; podcasts: Podcast[] }): string {
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const lines: string[] = ['#EXTM3U']
  for (const episode of input.episodes) {
    const podcast = podcastById.get(episode.podcastId)
    const title = sanitizeLine(podcast ? `${podcast.title} - ${episode.title}` : episode.title)
    const duration = Math.max(0, Math.round(episode.durationSec || 0))
    lines.push(`#EXTINF:${duration},${title}`)
    lines.push(episode.download.state === 'done' && episode.download.filePath ? episode.download.filePath : episode.audioUrl)
  }
  return `${lines.join('\n')}\n`
}

export function buildShareText(input: { episodes: Episode[]; podcasts: Podcast[]; title: string }): string {
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const lines: string[] = [`# ${input.title}`, '']
  for (const episode of input.episodes) {
    const podcast = podcastById.get(episode.podcastId)
    const title = (podcast ? `${podcast.title} · ` : '') + episode.title
    const link = episode.link || episode.audioUrl
    const minutes = episode.durationSec > 0 ? ` (${Math.round(episode.durationSec / 60)} min)` : ''
    lines.push(`- [${title}](${link})${minutes}`)
  }
  if (input.episodes.length === 0) lines.push('_(empty)_')
  return `${lines.join('\n')}\n`
}

/** M3U 的 EXTINF 行不能包含换行；标题内的逗号不影响解析（取第一个逗号后的全部内容）。 */
function sanitizeLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}
