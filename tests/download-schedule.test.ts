import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { DownloadManager } from '../src/main/download/downloader'
import {
  defaultDownloadSchedule,
  evaluateDownloadSchedule,
  isWithinWindow,
  type DownloadSchedule
} from '../src/main/download/schedule'

function at(hour: number, minute = 0): Date {
  return new Date(2026, 10, 18, hour, minute, 0)
}

const schedule: DownloadSchedule = { enabled: true, startHour: 23, endHour: 7, requireCharging: false }

describe('isWithinWindow（REQ-05-009）', () => {
  it('跨午夜窗口 23:00–07:00', () => {
    expect(isWithinWindow(23, 7, at(23))).toBe(true)
    expect(isWithinWindow(23, 7, at(2))).toBe(true)
    expect(isWithinWindow(23, 7, at(6, 59))).toBe(true)
    expect(isWithinWindow(23, 7, at(7))).toBe(false)
    expect(isWithinWindow(23, 7, at(12))).toBe(false)
    expect(isWithinWindow(23, 7, at(22, 59))).toBe(false)
  })

  it('普通窗口与 start === end（全天）', () => {
    expect(isWithinWindow(9, 18, at(10))).toBe(true)
    expect(isWithinWindow(9, 18, at(18))).toBe(false)
    expect(isWithinWindow(9, 18, at(8))).toBe(false)
    expect(isWithinWindow(0, 0, at(15))).toBe(true)
  })

  it('小时参数越界时归一化到 0–23', () => {
    expect(isWithinWindow(25, -1, at(2))).toBe(true)
    expect(isWithinWindow(25, -1, at(0))).toBe(false)
  })
})

describe('evaluateDownloadSchedule', () => {
  it('未启用时始终允许', () => {
    const disabled = { ...schedule, enabled: false }
    expect(evaluateDownloadSchedule(disabled, { now: at(12), onBatteryPower: true })).toEqual({
      allowed: true,
      reason: 'ok'
    })
  })

  it('窗口外拒绝并给出原因', () => {
    expect(evaluateDownloadSchedule(schedule, { now: at(12), onBatteryPower: false })).toEqual({
      allowed: false,
      reason: 'outside-window'
    })
  })

  it('窗口内但使用电池且要求充电时拒绝', () => {
    const charging = { ...schedule, requireCharging: true }
    expect(evaluateDownloadSchedule(charging, { now: at(2), onBatteryPower: true })).toEqual({
      allowed: false,
      reason: 'on-battery'
    })
    expect(evaluateDownloadSchedule(charging, { now: at(2), onBatteryPower: false })).toEqual({
      allowed: true,
      reason: 'ok'
    })
  })

  it('电源状态不可读且要求充电时按不满足处理', () => {
    const charging = { ...schedule, requireCharging: true }
    expect(evaluateDownloadSchedule(charging, { now: at(2), onBatteryPower: null })).toEqual({
      allowed: false,
      reason: 'power-unknown'
    })
    // 不要求充电时，电源信息不影响结果
    expect(evaluateDownloadSchedule(schedule, { now: at(2), onBatteryPower: null })).toEqual({
      allowed: true,
      reason: 'ok'
    })
  })

  it('默认计划为不启用、23–7、不要求充电', () => {
    expect(defaultDownloadSchedule()).toEqual({ enabled: false, startHour: 23, endHour: 7, requireCharging: false })
  })
})

describe('下载计划门禁（DownloadManager 集成，真实 HTTP）', () => {
  it('窗口外/不满足条件时任务保持 queued，放开后 pumpNow 立即开始并完成', async () => {
    const AUDIO = Buffer.alloc(64 * 1024, 5)
    let requests = 0
    const server: Server = createServer((req, res) => {
      if (!(req.url ?? '').startsWith('/audio.bin')) {
        res.statusCode = 404
        res.end('no')
        return
      }
      requests += 1
      res.setHeader('Content-Type', 'audio/mpeg')
      res.setHeader('Content-Length', String(AUDIO.length))
      res.end(AUDIO)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const audioUrl = `http://127.0.0.1:${address.port}/audio.bin`

    const dir = mkdtempSync(join(tmpdir(), 'shiyin-schedule-'))
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => Date.now() })
    store.load()
    store.addPodcast({
      id: 'pod_sched',
      title: '计划测试',
      author: '',
      description: '',
      imageUrl: '',
      feedUrl: 'https://example.com/sched.xml',
      siteUrl: '',
      language: 'zh-CN',
      categories: [],
      explicit: false,
      itunesId: null,
      subscribedAt: 1,
      lastFetchedAt: 1,
      lastEpisodeAt: 0,
      sortIndex: 1,
      folderId: null,
      tags: [],
      podcasting2: { chapters: false, transcripts: false, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: 0
    })
    store.mergeEpisodes('pod_sched', [
      {
        id: 'ep_sched',
        podcastId: 'pod_sched',
        title: '计划单集',
        description: '',
        pubDate: 1,
        durationSec: 100,
        audioUrl,
        fileSize: AUDIO.length,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'ep_sched',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      }
    ])

    let allowed = false
    let reason = 'outside-window'
    const downloads = new DownloadManager({
      store,
      scheduleGuard: () => ({ allowed, reason })
    })
    downloads.enqueue(['ep_sched'])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(store.getEpisode('ep_sched')?.download.state).toBe('queued')
    expect(requests).toBe(0)
    expect(downloads.status().schedule).toEqual({ enabled: true, allowed: false, reason: 'outside-window' })

    allowed = true
    reason = 'ok'
    downloads.pumpNow()
    const started = Date.now()
    while (store.getEpisode('ep_sched')?.download.state !== 'done') {
      if (Date.now() - started > 10_000) throw new Error('download not finished')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(requests).toBe(1)
    downloads.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})
