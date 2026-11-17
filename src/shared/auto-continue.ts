import type { Episode } from './contracts'

/**
 * 智能续播（REQ-03-007）：队列为空时选择「同节目下一集」。
 *
 * 规则（可单测）：
 * - 只考虑同一节目、未归档、未听完的单集；
 * - 「下一集」= 发布时间早于当前集、且发布时间最接近当前集的一集（列表中的下一集）；
 * - 不循环回绕：找不到候选时返回 null（调用方停止播放并提示，不重复当前集）。
 */
export function findAutoContinueEpisode(episodes: Episode[], currentEpisodeId: string): Episode | null {
  const current = episodes.find((episode) => episode.id === currentEpisodeId)
  if (!current) return null
  const candidates = episodes.filter(
    (episode) =>
      episode.podcastId === current.podcastId &&
      episode.id !== current.id &&
      !episode.archived &&
      episode.progress?.completed !== true &&
      episode.pubDate < current.pubDate
  )
  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.pubDate - a.pubDate)
  return candidates[0]
}
