import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LOCAL_IMPORT_PODCAST_ID } from '@shared/contracts'
import { LibraryStore } from '../src/main/store/library-store'
import {
  LocalImportService,
  defaultTitleFor,
  findMissingLocalImports,
  isSupportedAudioFile
} from '../src/main/local-import'

const tempDirs: string[] = []
const NOW = 1_700_000_000_000

function makeStore(): { store: LibraryStore; dir: string; downloadDir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-import-'))
  tempDirs.push(dir)
  const downloadDir = join(dir, 'dl')
  const store = new LibraryStore({ dataDir: dir, downloadDir, appVersion: '0.1.0', now: () => NOW })
  store.load()
  return { store, dir, downloadDir }
}

function makeAudio(dir: string, name: string, bytes = 1024): string {
  const file = join(dir, name)
  writeFileSync(file, Buffer.alloc(bytes, 1))
  return file
}

afterEach(() => {
  tempDirs.length = 0
})

describe('本地音频导入基础（REQ-05-010）', () => {
  it('识别支持的音频扩展名并生成默认标题', () => {
    expect(isSupportedAudioFile('a.mp3')).toBe(true)
    expect(isSupportedAudioFile('a.M4A')).toBe(true)
    expect(isSupportedAudioFile('a.wav')).toBe(true)
    expect(isSupportedAudioFile('a.txt')).toBe(false)
    expect(isSupportedAudioFile('noext')).toBe(false)
    expect(defaultTitleFor('C:\\x\\我的_录音 01.mp3')).toBe('我的 录音 01')
  })

  it('describe 过滤不存在与非音频文件', () => {
    const { store, dir } = makeStore()
    const service = new LocalImportService(store)
    const audio = makeAudio(dir, 'voice.mp3', 2048)
    const text = join(dir, 'note.txt')
    writeFileSync(text, 'x')
    const picks = service.describe([audio, text, join(dir, 'missing.mp3')])
    expect(picks).toHaveLength(1)
    expect(picks[0]).toMatchObject({ name: 'voice.mp3', size: 2048, title: 'voice' })
  })
})

describe('LocalImportService.importFiles', () => {
  it('复制到下载目录/Imported 并创建本地导入单集', () => {
    const { store, dir, downloadDir } = makeStore()
    const audioA = makeAudio(dir, 'Episode_A.mp3', 4096)
    const audioB = makeAudio(dir, 'Episode_B.m4a', 2048)
    const service = new LocalImportService(store)
    const result = service.importFiles([
      { path: audioA, title: '第一期：开场', coverUrl: 'https://example.com/cover.jpg' },
      { path: audioB, title: '', coverUrl: '' }
    ])
    expect(result).toMatchObject({ podcastId: LOCAL_IMPORT_PODCAST_ID, imported: 2, skipped: 0 })
    const podcast = store.getPodcast(LOCAL_IMPORT_PODCAST_ID)
    expect(podcast?.title).toBe('本地导入')
    expect(podcast?.episodeCount).toBe(2)
    const episodes = store.getEpisodesOf(LOCAL_IMPORT_PODCAST_ID)
    expect(episodes).toHaveLength(2)
    const first = episodes.find((episode) => episode.title === '第一期：开场')
    expect(first).toBeTruthy()
    expect(first?.isLocalImport).toBe(true)
    expect(first?.download.state).toBe('done')
    expect(first?.imageUrl).toBe('https://example.com/cover.jpg')
    expect(first?.download.filePath?.startsWith(join(downloadDir, 'Imported'))).toBe(true)
    expect(existsSync(first?.download.filePath ?? '')).toBe(true)
    // 未填标题时回退文件名（下划线转空格）
    expect(episodes.some((episode) => episode.title === 'Episode B')).toBe(true)
  })

  it('同名文件复制时自动加序号，非法文件计入 skipped', () => {
    const { store, dir, downloadDir } = makeStore()
    const sourceDir = join(dir, 'src')
    mkdirSync(sourceDir, { recursive: true })
    const one = makeAudio(sourceDir, 'same.mp3', 100)
    const text = join(sourceDir, 'bad.txt')
    writeFileSync(text, 'no')
    const service = new LocalImportService(store)
    const result = service.importFiles([
      { path: one, title: 'A', coverUrl: '' },
      { path: text, title: 'B', coverUrl: '' },
      { path: one, title: 'C', coverUrl: '' }
    ])
    expect(result.imported).toBe(2)
    expect(result.skipped).toBe(1)
    const files = store.getEpisodesOf(LOCAL_IMPORT_PODCAST_ID).map((episode) => episode.download.filePath)
    expect(files[0]).not.toBe(files[1])
    expect(files[0]?.startsWith(join(downloadDir, 'Imported'))).toBe(true)
  })

  it('全部文件非法时抛错且不创建节目', () => {
    const { store, dir } = makeStore()
    const service = new LocalImportService(store)
    expect(() => service.importFiles([{ path: join(dir, 'nope.mp3'), title: '', coverUrl: '' }])).toThrow()
    expect(store.getPodcast(LOCAL_IMPORT_PODCAST_ID)).toBeUndefined()
  })
})

describe('文件缺失检测（REQ-05-010 AC）', () => {
  it('文件缺失时返回 id，存在时忽略；非本地导入不受影响', () => {
    const episodes = [
      { id: 'a', isLocalImport: true, download: { state: 'done', filePath: 'C:\\ok.mp3' } },
      { id: 'b', isLocalImport: true, download: { state: 'done', filePath: 'C:\\missing.mp3' } },
      { id: 'c', isLocalImport: true, download: { state: 'none', filePath: null } },
      { id: 'd', isLocalImport: false, download: { state: 'done', filePath: 'C:\\x.mp3' } }
    ]
    expect(findMissingLocalImports(episodes, (path) => path === 'C:\\ok.mp3')).toEqual(['b'])
  })

  it('store 能标记缺失并保留单集（不静默消失）', () => {
    const { store, dir, downloadDir } = makeStore()
    const audio = makeAudio(dir, 'gone.mp3', 512)
    const service = new LocalImportService(store)
    service.importFiles([{ path: audio, title: '会被删掉', coverUrl: '' }])
    const episode = store.getEpisodesOf(LOCAL_IMPORT_PODCAST_ID)[0]
    expect(store.findMissingLocalImports()).toEqual([])
    // 模拟外部删除文件
    writeFileSync(join(downloadDir, 'Imported', 'gone.mp3'), Buffer.alloc(512))
    const filePath = episode.download.filePath ?? ''
    const { unlinkSync } = require('node:fs') as typeof import('node:fs')
    unlinkSync(filePath)
    const missing = store.findMissingLocalImports()
    expect(missing).toEqual([episode.id])
    store.markLocalImportsMissing(missing)
    const marked = store.getEpisode(episode.id)
    expect(marked).toBeTruthy()
    expect(marked?.download.state).toBe('error')
    expect(marked?.download.error).toBe('文件缺失')
  })
})
