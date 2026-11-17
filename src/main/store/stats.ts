import type { LibraryStats } from '@shared/contracts'
import type { LibraryData } from './library-store'

/**
 * 统计口径（REQ-14-001 基础版；时区按运行机器本地时区）：
 * - episodeCount / listenedSec：只统计「仍处于订阅库中的节目」的单集；
 * - downloadedCount / storageBytes：统计所有已下载记录（含取消订阅后保留下来的孤儿单集，
 *   因为它们确实占磁盘，需要让用户能清理）；
 * - streakDays：历史记录里连续的自然日天数（允许「今天还没听」时从昨天起算）。
 */
export function computeStats(data: LibraryData, now: number, storageBytesOverride?: number): LibraryStats {
  const subscribed = new Set(data.podcasts.map((podcast) => podcast.id))
  let listenedSec = 0
  let episodeCount = 0
  let downloadedCount = 0
  let storageBytes = 0
  for (const episode of data.episodes) {
    const visible = subscribed.has(episode.podcastId)
    if (visible) {
      episodeCount += 1
      if (episode.progress) listenedSec += Math.max(0, Math.round(episode.progress.positionSec))
    }
    if (episode.download.state === 'done') {
      downloadedCount += 1
      storageBytes += Math.max(0, episode.download.bytes)
    }
  }
  const days = new Set<string>()
  for (const entry of data.history) {
    if (entry.listenedSec <= 0) continue
    days.add(dayKey(entry.startedAt))
  }
  return {
    podcastCount: data.podcasts.length,
    episodeCount,
    downloadedCount,
    listenedSec,
    storageBytes: storageBytesOverride ?? storageBytes,
    historyCount: data.history.length,
    streakDays: computeStreak(days, now)
  }
}

function dayKey(timestamp: number): string {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

const DAY_MS = 24 * 60 * 60 * 1000

function computeStreak(days: Set<string>, now: number): number {
  if (days.size === 0) return 0
  const todayStart = startOfDay(now)
  const todayKey = dayKey(todayStart)
  const yesterdayKey = dayKey(todayStart - DAY_MS)
  // 今天还没听时，从昨天开始算，避免「今天还没开始听」把连续天数清零
  let cursor = days.has(todayKey) ? todayStart : days.has(yesterdayKey) ? todayStart - DAY_MS : 0
  if (!cursor) return 0
  let streak = 0
  while (days.has(dayKey(cursor))) {
    streak += 1
    cursor -= DAY_MS
  }
  return streak
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}
