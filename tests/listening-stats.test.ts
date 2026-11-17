import { describe, expect, it } from 'vitest'
import type { Episode, HistoryEntry, Podcast } from '@shared/contracts'
import { computeListeningDashboard, computeStreakDays, formatListenedHours } from '../src/shared/listening-stats'

const NOW = new Date(2026, 10, 18, 20, 0, 0).getTime() // 2026-11-18 20:00 本地

function at(month: number, day: number, hour: number): number {
  return new Date(2026, month - 1, day, hour, 0, 0).getTime()
}

function entry(id: string, podcastId: string, startedAt: number, listenedSec: number): HistoryEntry {
  return { id, episodeId: `ep_${id}`, podcastId, startedAt, listenedSec }
}

function podcast(id: string, title: string): Podcast {
  return { id, title } as Podcast
}

function episode(id: string, podcastId: string): Episode {
  return { id, podcastId } as Episode
}

describe('computeListeningDashboard（REQ-14-001）', () => {
  it('总时长/会话数/天数与时段聚合', () => {
    const history = [
      entry('a', 'p1', at(11, 18, 8), 600),
      entry('b', 'p1', at(11, 18, 21), 1200),
      entry('c', 'p2', at(11, 17, 8), 300),
      entry('zero', 'p1', at(11, 16, 8), 0)
    ]
    const dashboard = computeListeningDashboard({
      history,
      episodes: [episode('e1', 'p1')],
      podcasts: [podcast('p1', '节目一'), podcast('p2', '节目二')],
      now: NOW
    })
    expect(dashboard.totalListenedSec).toBe(2100)
    expect(dashboard.sessionCount).toBe(3)
    expect(dashboard.uniqueDays).toBe(2)
    expect(dashboard.byHour[8]).toBe(900)
    expect(dashboard.byHour[21]).toBe(1200)
    expect(dashboard.streakDays).toBe(2)
  })

  it('最近 12 个月聚合（含当月，旧月份为 0）', () => {
    const history = [entry('a', 'p1', at(11, 18, 8), 600), entry('b', 'p1', at(6, 1, 9), 3600)]
    const dashboard = computeListeningDashboard({ history, episodes: [], podcasts: [], now: NOW })
    expect(dashboard.byMonth).toHaveLength(12)
    expect(dashboard.byMonth[11]).toMatchObject({ key: '2026-11', seconds: 600 })
    expect(dashboard.byMonth[6]).toMatchObject({ key: '2026-06', seconds: 3600 })
    expect(dashboard.byMonth[0].seconds).toBe(0)
  })

  it('年度回顾只统计当前自然年；节目榜按收听时长排序并带标题', () => {
    const history = [
      entry('a', 'p1', at(11, 18, 8), 600),
      entry('b', 'p2', at(11, 17, 9), 1800),
      entry('old', 'p1', new Date(2025, 5, 1, 10).getTime(), 5000)
    ]
    const dashboard = computeListeningDashboard({
      history,
      episodes: [],
      podcasts: [podcast('p1', '节目一'), podcast('p2', '节目二')],
      now: NOW
    })
    expect(dashboard.year).toMatchObject({ year: 2026, seconds: 2400, sessions: 2, shows: 2 })
    // 节目榜按全时段收听时长排序（含去年条目）
    expect(dashboard.topPodcasts[0]).toMatchObject({ podcastId: 'p1', title: '节目一', seconds: 5600 })
    expect(dashboard.topPodcasts[1]).toMatchObject({ podcastId: 'p2', seconds: 1800 })
  })

  it('来源节目已删除时标题回退「来源不可用」', () => {
    const dashboard = computeListeningDashboard({
      history: [entry('a', 'gone', at(11, 18, 8), 60)],
      episodes: [],
      podcasts: [],
      now: NOW
    })
    expect(dashboard.topPodcasts[0].title).toBe('来源不可用')
  })

  it('空历史返回零值而不报错', () => {
    const dashboard = computeListeningDashboard({ history: [], episodes: [], podcasts: [], now: NOW })
    expect(dashboard.totalListenedSec).toBe(0)
    expect(dashboard.sessionCount).toBe(0)
    expect(dashboard.byHour).toHaveLength(24)
    expect(dashboard.topPodcasts).toEqual([])
    expect(dashboard.year.seconds).toBe(0)
  })
})

describe('computeStreakDays / formatListenedHours', () => {
  it('连续天数：今天没听则从昨天起算；中间断档即停止', () => {
    const days = new Set([
      [at(11, 17, 9), at(11, 16, 9), at(11, 15, 9)].map((ts) => {
        const date = new Date(ts)
        return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`
      })[0]
    ])
    // 用真实日期集合计算
    const dateKey = (ts: number): string => {
      const date = new Date(ts)
      return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`
    }
    const set = new Set([dateKey(at(11, 17, 9)), dateKey(at(11, 16, 9)), dateKey(at(11, 15, 9))])
    expect(computeStreakDays(set, NOW)).toBe(3)
    const gaps = new Set([dateKey(at(11, 17, 9)), dateKey(at(11, 14, 9))])
    expect(computeStreakDays(gaps, NOW)).toBe(1)
    expect(computeStreakDays(days, NOW)).toBe(1)
    expect(computeStreakDays(new Set(), NOW)).toBe(0)
  })

  it('小时格式化边界', () => {
    expect(formatListenedHours(0)).toBe('0 秒')
    expect(formatListenedHours(45)).toBe('45 秒')
    expect(formatListenedHours(90)).toBe('2 分钟')
    expect(formatListenedHours(3600)).toBe('1 小时')
    expect(formatListenedHours(3900)).toBe('1 小时 5 分')
    expect(formatListenedHours(7200 + 1800)).toBe('2 小时 30 分')
  })
})
