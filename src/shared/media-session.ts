import type { Episode, Podcast } from './contracts'

/**
 * 系统媒体控制（REQ-03-014）的纯数据层：
 * 把当前单集/节目映射为 Media Session 元数据与播放状态。
 *
 * 之所以单独抽成纯函数：`navigator.mediaSession` 只存在于渲染进程且难以单元测试，
 * 而元数据/状态映射规则可以稳定验证（Windows SMTC 面板读取的正是这些字段）。
 */
export interface MediaSessionMetadata {
  title: string
  artist: string
  album: string
  artwork: Array<{ src: string; sizes: string }>
}

export type MediaSessionPlaybackState = 'none' | 'paused' | 'playing'

export interface PlayerStatusLike {
  episodeId: string | null
  playing: boolean
}

/** 根据单集与库数据生成媒体会话元数据；无单集返回 null。 */
export function buildMediaSessionMetadata(input: {
  episode: Episode | null
  podcasts: Podcast[]
  appName: string
}): MediaSessionMetadata | null {
  const { episode, podcasts, appName } = input
  if (!episode) return null
  const podcast = podcasts.find((item) => item.id === episode.podcastId)
  const imageUrl = episode.imageUrl || podcast?.imageUrl || ''
  return {
    title: episode.title,
    artist: podcast?.title ?? '',
    album: appName,
    artwork: imageUrl ? [{ src: imageUrl, sizes: '600x600' }] : []
  }
}

/** 播放状态映射：无单集 → none；播放中 → playing；否则 paused。 */
export function mediaSessionPlaybackState(status: PlayerStatusLike): MediaSessionPlaybackState {
  if (!status.episodeId) return 'none'
  return status.playing ? 'playing' : 'paused'
}
