import { describe, expect, it } from 'vitest'
import { computeStats } from '../src/main/store/stats'
import type { LibraryData } from '../src/main/store/library-store'
import type { Episode, HistoryEntry, Podcast } from '@shared/contracts'

const DAY = 24 * 60 * 60 * 1000

function emptyData(): LibraryData {
  return {
    schemaVersion: 1,
    podcasts: [],
    episodes: [],
    folders: [],
    playlists: [],
    notes: [],
    queue: [],
    history: [],
    settings: {} as LibraryData['settings']
  }
}

function historyEntry(id: string, startedAt: number, listenedSec = 60): HistoryEntry {
  return { id, episodeId: 'ep1', podcastId: 'pod1', startedAt, listenedSec }
}

describe('computeStats', () => {
  it('空库返回全零', () => {
    const stats = computeStats(emptyData(), Date.now())
    expect(stats).toMatchObject({ podcastCount: 0, episodeCount: 0, listenedSec: 0, streakDays: 0 })
  })

  it('按已下载单集统计占用空间', () => {
    const data = emptyData()
    const episode = {
      id: 'ep1',
      podcastId: 'pod1',
      download: { state: 'done', bytes: 4096 }
    } as unknown as Episode
    data.episodes.push(episode)
    const stats = computeStats(data, Date.now())
    expect(stats.storageBytes).toBe(4096)
    expect(stats.downloadedCount).toBe(1)
  })

  it('连续天数从今天或昨天开始计算，遇到空档即停止', () => {
    const now = new Date('2026-11-17T12:00:00+08:00').getTime()
    const data = emptyData()
    data.history = [
      historyEntry('h1', now),
      historyEntry('h2', now - DAY),
      historyEntry('h3', now - 2 * DAY),
      historyEntry('h4', now - 4 * DAY)
    ]
    expect(computeStats(data, now).streakDays).toBe(3)
  })

  it('今天还没听时从昨天起算，不清零', () => {
    const now = new Date('2026-11-17T09:00:00+08:00').getTime()
    const data = emptyData()
    data.history = [historyEntry('h1', now - DAY), historyEntry('h2', now - 2 * DAY)]
    expect(computeStats(data, now).streakDays).toBe(2)
  })

  it('没有收听量的历史不计入连续天数', () => {
    const now = new Date('2026-11-17T12:00:00+08:00').getTime()
    const data = emptyData()
    data.history = [historyEntry('h1', now, 0)]
    expect(computeStats(data, now).streakDays).toBe(0)
  })

  it('只统计订阅库中节目的累计位置，孤儿单集不计入', () => {
    const data = emptyData()
    data.podcasts.push({ id: 'p' } as Podcast)
    data.episodes = [
      { id: 'ep1', podcastId: 'p', progress: { positionSec: 120 }, download: { state: 'none' } },
      { id: 'ep2', podcastId: 'p', progress: { positionSec: 60 }, download: { state: 'none' } },
      { id: 'ep3', podcastId: 'p', progress: null, download: { state: 'none' } },
      // 已取消订阅的孤儿单集：保留记录但不计入库内统计
      { id: 'ep4', podcastId: 'gone', progress: { positionSec: 999 }, download: { state: 'none' } }
    ] as unknown as Episode[]
    const stats = computeStats(data, Date.now())
    expect(stats.listenedSec).toBe(180)
    expect(stats.episodeCount).toBe(3)
  })

  it('可覆盖磁盘扫描得到的占用空间', () => {
    const data = emptyData()
    data.podcasts.push({ id: 'p' } as Podcast)
    expect(computeStats(data, Date.now(), 12345).storageBytes).toBe(12345)
  })
})
