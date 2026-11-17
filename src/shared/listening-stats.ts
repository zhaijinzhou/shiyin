import type { Episode, HistoryEntry, Podcast } from './contracts'

/**
 * 收听统计与年度回顾（REQ-14-001 基础版）。
 *
 * 纯函数：只依赖本地播放历史与单集/节目元数据，按运行机器本地时区聚合。
 * 口径（写入 docs/11 D-046）：
 * - 总时长 = 历史条目 `listenedSec` 之和（与「实际播放时长」一致，非进度位置）；
 * - 连续天数 = 历史中有收听的连续自然日（今天没听则从昨天起算）；
 * - 时段 = 本地时间 0–23 点聚合；
 * - 年度回顾 = 最近 12 个自然月 + 当前自然年汇总。
 */

export interface ListeningDashboard {
  totalListenedSec: number
  sessionCount: number
  uniqueDays: number
  streakDays: number
  byHour: number[]
  byMonth: Array<{ key: string; label: string; seconds: number }>
  topPodcasts: Array<{ podcastId: string; title: string; seconds: number; sessions: number }>
  year: { year: number; seconds: number; sessions: number; shows: number }
}

const DAY_MS = 24 * 60 * 60 * 1000

function dayKey(timestamp: number): string {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function computeStreakDays(days: Set<string>, now: number): number {
  if (days.size === 0) return 0
  const todayStart = startOfDay(now)
  const todayKey = dayKey(todayStart)
  const yesterdayKey = dayKey(todayStart - DAY_MS)
  let cursor = days.has(todayKey) ? todayStart : days.has(yesterdayKey) ? todayStart - DAY_MS : 0
  if (!cursor) return 0
  let streak = 0
  while (days.has(dayKey(cursor))) {
    streak += 1
    cursor -= DAY_MS
  }
  return streak
}

export function computeListeningDashboard(input: {
  history: HistoryEntry[]
  episodes: Episode[]
  podcasts: Podcast[]
  now: number
}): ListeningDashboard {
  const nowDate = new Date(input.now)
  const podcastTitle = new Map(input.podcasts.map((podcast) => [podcast.id, podcast.title]))
  const byHour = Array.from({ length: 24 }, () => 0)
  const byMonthMap = new Map<string, number>()
  const days = new Set<string>()
  const byPodcast = new Map<string, { seconds: number; sessions: number }>()
  let totalListenedSec = 0
  let sessionCount = 0
  let yearSeconds = 0
  let yearSessions = 0
  const yearShows = new Set<string>()

  // 最近 12 个自然月（含当月）
  const months: Array<{ key: string; label: string }> = []
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(nowDate.getFullYear(), nowDate.getMonth() - offset, 1)
    const key = `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}`
    months.push({ key, label: `${date.getMonth() + 1}月` })
    byMonthMap.set(key, 0)
  }

  for (const entry of input.history) {
    const seconds = Math.max(0, Math.round(entry.listenedSec || 0))
    if (seconds <= 0) continue
    totalListenedSec += seconds
    sessionCount += 1
    const date = new Date(entry.startedAt)
    days.add(dayKey(entry.startedAt))
    byHour[date.getHours()] += seconds
    const monthKey = `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}`
    if (byMonthMap.has(monthKey)) byMonthMap.set(monthKey, (byMonthMap.get(monthKey) ?? 0) + seconds)
    const podcast = byPodcast.get(entry.podcastId) ?? { seconds: 0, sessions: 0 }
    podcast.seconds += seconds
    podcast.sessions += 1
    byPodcast.set(entry.podcastId, podcast)
    if (date.getFullYear() === nowDate.getFullYear()) {
      yearSeconds += seconds
      yearSessions += 1
      yearShows.add(entry.podcastId)
    }
  }

  const topPodcasts = [...byPodcast.entries()]
    .map(([podcastId, value]) => ({
      podcastId,
      title: podcastTitle.get(podcastId) ?? '来源不可用',
      seconds: value.seconds,
      sessions: value.sessions
    }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5)

  return {
    totalListenedSec,
    sessionCount,
    uniqueDays: days.size,
    streakDays: computeStreakDays(days, input.now),
    byHour,
    byMonth: months.map((month) => ({ ...month, seconds: byMonthMap.get(month.key) ?? 0 })),
    topPodcasts,
    year: {
      year: nowDate.getFullYear(),
      seconds: yearSeconds,
      sessions: yearSessions,
      shows: yearShows.size
    }
  }
}

/** 秒 → 「X 小时 Y 分」（统计页展示用；不足 1 分钟显示秒）。 */
export function formatListenedHours(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total} 秒`
  const hours = Math.floor(total / 3600)
  const minutes = Math.round((total % 3600) / 60)
  if (hours === 0) return `${minutes} 分钟`
  return minutes === 0 ? `${hours} 小时` : `${hours} 小时 ${minutes} 分`
}
