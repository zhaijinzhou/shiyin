import type { Episode, HistoryEntry, Podcast } from './contracts'

/**
 * 进度 JSON 导出格式（REQ-12-003，D-055）。
 *
 * 说明：与「整库备份 JSON」不同，本格式是**稳定、面向用户/第三方**的进度交换格式：
 * - 只包含有播放进度的单集（含已听完/已归档标记）与对应历史；
 * - 单集所属节目被删除时保留可识别信息（podcastTitle=null）并计入 skipped 报告；
 * - 不包含笔记正文/转写正文/设置（避免把隐私数据混进进度文件）。
 */
export const PROGRESS_EXPORT_FORMAT = 'shiyin-progress'
export const PROGRESS_EXPORT_VERSION = 1

export interface ProgressExportEpisode {
  episodeId: string
  podcastId: string
  podcastTitle: string | null
  episodeTitle: string
  guid: string
  pubDate: number
  durationSec: number
  positionSec: number
  /** 进度百分比（0-100，保留 1 位小数）。 */
  percent: number
  completed: boolean
  archived: boolean
  starred: boolean
  playCount: number
  lastPlayedAt: number
}

export interface ProgressExportPodcast {
  id: string
  title: string
  feedUrl: string
  folderId: string | null
}

export interface ProgressExportHistory {
  episodeId: string
  podcastId: string
  startedAt: number
  listenedSec: number
}

export interface ProgressExportFile {
  format: typeof PROGRESS_EXPORT_FORMAT
  version: typeof PROGRESS_EXPORT_VERSION
  exportedAt: string
  appVersion: string
  scope: { podcastId: string | null }
  counts: { podcastCount: number; episodeCount: number; historyCount: number; skipped: number }
  podcasts: ProgressExportPodcast[]
  episodes: ProgressExportEpisode[]
  history: ProgressExportHistory[]
  /** 无法完整导出但保留可识别信息的条目及原因（异常流程 D）。 */
  skipped: Array<{ episodeId: string; reason: string }>
}

export interface ProgressExportInput {
  podcasts: Podcast[]
  episodes: Episode[]
  history: HistoryEntry[]
  appVersion: string
  exportedAt: string
  podcastId?: string | null
}

function roundPercent(position: number, duration: number): number {
  if (!(duration > 0)) return 0
  const percent = (Math.max(0, position) / duration) * 100
  return Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10
}

/** 构建进度 JSON 文件内容（纯函数，可直接单测）。 */
export function buildProgressExport(input: ProgressExportInput): ProgressExportFile {
  const scopeId = input.podcastId ?? null
  const podcasts = input.podcasts
    .filter((podcast) => !scopeId || podcast.id === scopeId)
    .map((podcast) => ({
      id: podcast.id,
      title: podcast.title,
      feedUrl: podcast.feedUrl,
      folderId: podcast.folderId
    }))
  const podcastById = new Map(podcasts.map((podcast) => [podcast.id, podcast]))

  const skipped: Array<{ episodeId: string; reason: string }> = []
  const episodes: ProgressExportEpisode[] = []
  for (const episode of input.episodes) {
    if (!episode.progress) continue
    if (scopeId && episode.podcastId !== scopeId) continue
    const podcast = podcastById.get(episode.podcastId) ?? null
    if (!podcast && scopeId) continue
    if (!podcast) skipped.push({ episodeId: episode.id, reason: '来源节目已不可用' })
    const progress = episode.progress
    episodes.push({
      episodeId: episode.id,
      podcastId: episode.podcastId,
      podcastTitle: podcast?.title ?? null,
      episodeTitle: episode.title,
      guid: episode.guid,
      pubDate: episode.pubDate,
      durationSec: progress.durationSec,
      positionSec: progress.positionSec,
      percent: roundPercent(progress.positionSec, progress.durationSec),
      completed: progress.completed,
      archived: episode.archived,
      starred: episode.starred,
      playCount: progress.playCount,
      lastPlayedAt: progress.lastPlayedAt
    })
  }
  episodes.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt || a.episodeId.localeCompare(b.episodeId))

  const included = new Set(episodes.map((episode) => episode.episodeId))
  const history = input.history
    .filter((entry) => included.has(entry.episodeId))
    .map((entry) => ({
      episodeId: entry.episodeId,
      podcastId: entry.podcastId,
      startedAt: entry.startedAt,
      listenedSec: entry.listenedSec
    }))
    .sort((a, b) => b.startedAt - a.startedAt)

  return {
    format: PROGRESS_EXPORT_FORMAT,
    version: PROGRESS_EXPORT_VERSION,
    exportedAt: input.exportedAt,
    appVersion: input.appVersion,
    scope: { podcastId: scopeId },
    counts: {
      podcastCount: podcasts.length,
      episodeCount: episodes.length,
      historyCount: history.length,
      skipped: skipped.length
    },
    podcasts,
    episodes,
    history,
    skipped
  }
}
