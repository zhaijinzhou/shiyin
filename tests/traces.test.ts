import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { DownloadManifest } from '../src/main/download/manifest'
import { TraceService } from '../src/main/traces'
import type { TranscriptService } from '../src/main/transcript-service'
import type { CoverCache } from '../src/main/cover-cache'

const tempDirs: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeStore(): { store: LibraryStore; downloadDir: string } {
  const dir = tempDir('shiyin-traces-')
  const downloadDir = join(dir, 'dl')
  const store = new LibraryStore({ dataDir: dir, downloadDir, appVersion: '0.1.0', now: () => 1_700_000_000_000 })
  store.load()
  return { store, downloadDir }
}

function touch(dir: string, name: string, bytes = 10): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, Buffer.alloc(bytes, 1))
  return file
}

afterEach(() => {
  tempDirs.length = 0
})

describe('DownloadManifest（REQ-12-004）', () => {
  it('记录/按单集移除/按路径移除/清理缺失记录', () => {
    const dir = tempDir('manifest-')
    const manifest = new DownloadManifest(join(dir, 'manifest.json'))
    const fileA = touch(dir, 'a.mp3')
    const fileB = touch(dir, 'b.mp3')
    manifest.record({ filePath: fileA, episodeId: 'e1', bytes: 10, downloadedAt: 1 })
    manifest.record({ filePath: fileB, episodeId: 'e2', bytes: 20, downloadedAt: 2 })
    expect(manifest.all()).toHaveLength(2)
    manifest.removeByEpisode('e1')
    expect(manifest.all().map((entry) => entry.episodeId)).toEqual(['e2'])
    manifest.forget(fileB)
    expect(manifest.all()).toHaveLength(0)
    manifest.record({ filePath: join(dir, 'missing.mp3'), episodeId: 'e3', bytes: 1, downloadedAt: 3 })
    expect(manifest.pruneMissing()).toBe(1)
    expect(manifest.all()).toHaveLength(0)
  })

  it('孤儿判定：单集不存在或引用路径不一致', () => {
    const dir = tempDir('manifest-')
    const manifest = new DownloadManifest(join(dir, 'manifest.json'))
    const fileA = touch(dir, 'a.mp3')
    const fileB = touch(dir, 'b.mp3')
    manifest.record({ filePath: fileA, episodeId: 'kept', bytes: 1, downloadedAt: 1 })
    manifest.record({ filePath: fileB, episodeId: 'orphan', bytes: 1, downloadedAt: 2 })
    const orphans = manifest.orphans(
      new Map<string, string | null>([
        ['kept', fileA],
        ['other', fileB]
      ])
    )
    expect(orphans.map((entry) => entry.episodeId)).toEqual(['orphan'])
  })
})

describe('TraceService（REQ-12-004）', () => {
  function makeService(): { service: TraceService; store: LibraryStore; downloadDir: string; manifest: DownloadManifest; transcriptDir: string } {
    const { store, downloadDir } = makeStore()
    const manifestDir = tempDir('traces-manifest-')
    const manifest = new DownloadManifest(join(manifestDir, 'manifest.json'))
    const transcriptDir = tempDir('traces-transcript-')
    const transcripts = {
      cacheDir: transcriptDir,
      clearCache: (): void => {
        for (const name of ['a.json', 'b.json']) {
          const path = join(transcriptDir, name)
          if (existsSync(path)) writeFileSync(path, '')
        }
      }
    } as unknown as TranscriptService
    const covers = {
      scan: () => ({ count: 0, bytes: 0 }),
      clear: () => ({ count: 0, bytes: 0 })
    } as unknown as CoverCache
    const service = new TraceService({
      store,
      transcripts,
      manifest,
      coverCache: covers,
      downloadDir,
      getCacheSize: async () => 1234,
      clearCache: async () => undefined
    })
    return { service, store, downloadDir, manifest, transcriptDir }
  }

  it('扫描各类别数量与占用', async () => {
    const { service, store, downloadDir, manifest, transcriptDir } = makeService()
    touch(downloadDir, 'stale.mp3.part', 100)
    const orphanFile = touch(downloadDir, 'orphan.mp3', 200)
    manifest.record({ filePath: orphanFile, episodeId: 'gone', bytes: 200, downloadedAt: 1 })
    touch(transcriptDir, 'a.json', 30)
    touch(transcriptDir, 'b.json', 40)
    store.raw().history.push({ id: 'h1', episodeId: 'e', podcastId: 'p', startedAt: 1, listenedSec: 10 })
    store.raw().episodes.push({
      id: 'orphan_ep',
      podcastId: 'no_such_podcast',
      title: '残留',
      description: '',
      pubDate: 1,
      durationSec: 100,
      audioUrl: '',
      fileSize: 0,
      imageUrl: '',
      episodeNumber: null,
      seasonNumber: null,
      link: '',
      chaptersUrl: '',
      transcriptUrl: '',
      explicit: false,
      guid: 'orphan_ep',
      progress: null,
      starred: false,
      archived: false,
      download: { state: 'done', filePath: null, bytes: 500, totalBytes: 500, error: null }
    })

    const scan = await service.scan()
    const byId = new Map(scan.categories.map((item) => [item.id, item]))
    expect(byId.get('history')?.count).toBe(1)
    expect(byId.get('cache')?.bytes).toBe(1234)
    expect(byId.get('tempFiles')).toMatchObject({ count: 2, bytes: 300 })
    expect(byId.get('transcripts')).toMatchObject({ count: 2, bytes: 70 })
    expect(byId.get('orphanEpisodes')).toMatchObject({ count: 1, bytes: 500 })
  })

  it('清理选中类别后文件与数据被删除，失败项单独报告', async () => {
    const { service, store, downloadDir, manifest, transcriptDir } = makeService()
    const partFile = touch(downloadDir, 'x.mp3.part', 50)
    const orphanFile = touch(downloadDir, 'orphan.mp3', 60)
    manifest.record({ filePath: orphanFile, episodeId: 'gone', bytes: 60, downloadedAt: 1 })
    touch(transcriptDir, 'a.json', 10)
    store.raw().history.push({ id: 'h1', episodeId: 'e', podcastId: 'p', startedAt: 1, listenedSec: 10 })

    const result = await service.clear(['history', 'tempFiles', 'transcripts'])
    expect(result.deleted.map((item) => item.id).sort()).toEqual(['history', 'tempFiles', 'transcripts'])
    expect(result.failures).toEqual([])
    expect(existsSync(partFile)).toBe(false)
    expect(existsSync(orphanFile)).toBe(false)
    expect(existsSync(join(transcriptDir, 'a.json'))).toBe(false)
    expect(store.raw().history).toHaveLength(0)
    expect(manifest.all()).toHaveLength(0)
  })

  it('未选中的类别不清理', async () => {
    const { service, store, downloadDir, transcriptDir } = makeService()
    const partFile = touch(downloadDir, 'keep.mp3.part', 10)
    touch(transcriptDir, 'keep.json', 10)
    store.raw().history.push({ id: 'h', episodeId: 'e', podcastId: 'p', startedAt: 1, listenedSec: 1 })
    await service.clear(['cache'])
    expect(existsSync(partFile)).toBe(true)
    expect(existsSync(join(transcriptDir, 'keep.json'))).toBe(true)
    expect(store.raw().history).toHaveLength(1)
  })
})

describe('store.pruneUnsubscribedEpisodes（REQ-12-004）', () => {
  it('删除无用户状态的残留单集，保留有进度/收藏的单集', () => {
    const { store } = makeStore()
    const base = {
      podcastId: 'missing_podcast',
      description: '',
      pubDate: 1,
      durationSec: 100,
      audioUrl: '',
      fileSize: 0,
      imageUrl: '',
      episodeNumber: null,
      seasonNumber: null,
      link: '',
      chaptersUrl: '',
      transcriptUrl: '',
      explicit: false,
      archived: false,
      download: { state: 'none' as const, filePath: null, bytes: 0, totalBytes: 0, error: null }
    }
    store.raw().episodes.push(
      { ...base, id: 'plain', title: '无状态', guid: 'plain', progress: null, starred: false },
      {
        ...base,
        id: 'starred',
        title: '收藏',
        guid: 'starred',
        progress: null,
        starred: true
      },
      {
        ...base,
        id: 'played',
        title: '听过',
        guid: 'played',
        progress: { positionSec: 10, durationSec: 100, completed: false, lastPlayedAt: 5, playCount: 1 },
        starred: false
      }
    )
    const removed = store.pruneUnsubscribedEpisodes()
    expect(removed).toBe(1)
    expect(store.raw().episodes.map((episode) => episode.id)).toEqual(['starred', 'played'])
  })
})
