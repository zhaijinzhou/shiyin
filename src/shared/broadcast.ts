import type { Episode, PlayerBroadcast, Podcast, Settings } from './contracts'

/**
 * 组装主窗口 → 迷你播放器的状态广播（REQ-03-015 / ADR-010）。
 *
 * 纯函数：便于单测各种边界（无单集、无节目、图片回退、错误透传）。
 */
export interface BroadcastInput {
  episode: Episode | null
  podcast: Podcast | null
  status: {
    episodeId: string | null
    playing: boolean
    buffering: boolean
    position: number
    duration: number
    rate: number
    muted: boolean
    error: string | null
  }
  settings: Pick<Settings, 'theme' | 'locale' | 'accent'>
}

export function buildPlayerBroadcast(input: BroadcastInput): PlayerBroadcast {
  const { episode, podcast, status, settings } = input
  return {
    hasEpisode: Boolean(episode),
    episodeId: status.episodeId,
    title: episode?.title ?? '',
    podcastTitle: podcast?.title ?? '',
    imageUrl: episode?.imageUrl || podcast?.imageUrl || '',
    playing: status.playing,
    buffering: status.buffering,
    position: Number.isFinite(status.position) ? Math.max(0, status.position) : 0,
    duration: Number.isFinite(status.duration) ? Math.max(0, status.duration) : 0,
    rate: Number.isFinite(status.rate) ? status.rate : 1,
    muted: status.muted,
    error: status.error,
    theme: settings.theme,
    locale: settings.locale,
    accent: settings.accent
  }
}
