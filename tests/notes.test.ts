import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore, normalizeNoteTags, normalizeNoteText } from '../src/main/store/library-store'
import type { Episode, Podcast } from '@shared/contracts'

const tempDirs: string[] = []

function makeStore(now = 1_700_000_000_000): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-notes-'))
  tempDirs.push(dir)
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => now })
  store.load()
  return store
}

function podcast(): Podcast {
  return {
    id: 'p1',
    title: '节目',
    author: '',
    description: '',
    imageUrl: '',
    feedUrl: 'https://example.com/p1.xml',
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
  }
}

function episode(id: string): Episode {
  return {
    id,
    podcastId: 'p1',
    title: `单集 ${id}`,
    description: '',
    pubDate: 1,
    durationSec: 1800,
    audioUrl: 'https://example.com/a.mp3',
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: '',
    chaptersUrl: '',
    transcriptUrl: '',
    explicit: false,
    guid: id,
    progress: null,
    starred: false,
    archived: false,
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}

afterEach(() => {
  tempDirs.length = 0
})

describe('时间戳笔记 CRUD（REQ-07-001）', () => {
  it('创建笔记：带时间戳/标签/来源，快照可见', () => {
    const store = makeStore()
    store.addPodcast(podcast())
    store.mergeEpisodes('p1', [episode('e1')])
    const note = store.createNote({ episodeId: 'e1', positionSec: 495.4, text: '  重要观点\n\n\n第二段  ', tags: ['效率', '效率', ' 方法 '] })
    expect(note.id.startsWith('note_')).toBe(true)
    expect(note.episodeId).toBe('e1')
    expect(note.podcastId).toBe('p1')
    expect(note.positionSec).toBe(495)
    expect(note.text).toBe('重要观点\n\n第二段')
    expect(note.tags).toEqual(['效率', '方法'])
    expect(store.snapshot().notes).toHaveLength(1)
    expect(store.getNotesForEpisode('e1')).toHaveLength(1)
  })

  it('更新与删除笔记', () => {
    const store = makeStore()
    store.addPodcast(podcast())
    store.mergeEpisodes('p1', [episode('e1')])
    const note = store.createNote({ episodeId: 'e1', positionSec: 10, text: '初稿' })
    store.updateNote(note.id, { text: '修订稿', tags: ['a'], positionSec: 42 })
    const updated = store.getNote(note.id)
    expect(updated?.text).toBe('修订稿')
    expect(updated?.tags).toEqual(['a'])
    expect(updated?.positionSec).toBe(42)
    store.removeNote(note.id)
    expect(store.getNotes()).toHaveLength(0)
  })

  it('空文本/不存在的单集拒绝创建', () => {
    const store = makeStore()
    store.addPodcast(podcast())
    store.mergeEpisodes('p1', [episode('e1')])
    expect(() => store.createNote({ episodeId: 'e1', positionSec: 0, text: '   ' })).toThrow()
    expect(() => store.createNote({ episodeId: 'missing', positionSec: 0, text: 'x' })).toThrow()
  })

  it('文本与标签归一化边界', () => {
    expect(normalizeNoteText(' a\r\n\r\n\r\nb ')).toBe('a\n\nb')
    expect(normalizeNoteText('x'.repeat(6000))).toHaveLength(5000)
    expect(normalizeNoteTags(['A', 'a', '  ', 'y'])).toEqual(['A', 'y'])
    expect(normalizeNoteTags(Array.from({ length: 12 }, (_, index) => `t${index}`))).toHaveLength(8)
  })


  it('引用笔记：保存逐字稿摘录的时间范围并持久化（REQ-07-002）', () => {
    const store = makeStore()
    store.addPodcast(podcast())
    store.mergeEpisodes('p1', [episode('e1')])
    const note = store.createNote({
      episodeId: 'e1',
      positionSec: 495,
      text: '这是摘录内容',
      tags: ['摘录'],
      quoteText: '这是摘录内容',
      quoteStartSec: 495,
      quoteEndSec: 512.6
    })
    expect(note.quoteText).toBe('这是摘录内容')
    expect(note.quoteStartSec).toBe(495)
    expect(note.quoteEndSec).toBe(513)
    const reloaded = store.snapshot().notes[0]
    expect(reloaded.quoteEndSec).toBe(513)
    expect(reloaded.quoteStartSec).toBe(495)
  })

  it('取消订阅后笔记仍保留，且带笔记的单集不被清理', () => {
    const store = makeStore()
    store.addPodcast(podcast())
    store.mergeEpisodes('p1', [episode('e1')])
    const note = store.createNote({ episodeId: 'e1', positionSec: 30, text: '保留我' })
    store.removePodcast('p1')
    expect(store.getNote(note.id)).toBeTruthy()
    expect(store.getEpisode('e1')).toBeTruthy()
  })
})

describe('schema v4 → v5 迁移（ADR-023）', () => {
  it('旧库没有 notes 时迁移为空列表并落盘', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-notes-mig-'))
    tempDirs.push(dir)
    writeFileSync(
      join(dir, 'library.json'),
      JSON.stringify({
        schemaVersion: 4,
        podcasts: [],
        episodes: [],
        folders: [],
        playlists: [],
        queue: [],
        history: [],
        settings: {}
      }),
      'utf8'
    )
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1 })
    store.load()
    expect(store.snapshot().schemaVersion).toBe(5)
    expect(store.snapshot().notes).toEqual([])
  })
})
