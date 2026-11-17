import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Episode, Note, Podcast } from '@shared/contracts'
import { NOTE_SYNC_PROVIDERS, buildSyncPayloads, redactSecrets } from '../src/shared/note-sync'
import { NoteSyncService } from '../src/main/notes/sync'

afterEach(() => {
  vi.unstubAllGlobals()
})

function podcast(id: string, title: string): Podcast {
  return {
    id,
    title,
    author: '',
    description: '',
    imageUrl: '',
    feedUrl: `https://example.com/${id}.xml`,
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
    episodeCount: 1
  }
}

function episode(id: string, podcastId: string): Episode {
  return {
    id,
    podcastId,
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

function note(id: string, episodeId: string, patch: Partial<Note> = {}): Note {
  return {
    id,
    episodeId,
    podcastId: 'p1',
    positionSec: 125,
    text: `笔记 ${id}`,
    tags: ['效率'],
    createdAt: 100,
    updatedAt: 200,
    ...patch
  }
}

describe('第三方笔记同步接口预留（REQ-07-005 / Q-007）', () => {
  it('provider 清单：云端需凭据、全部当前不可用', () => {
    expect(NOTE_SYNC_PROVIDERS.map((provider) => provider.id)).toEqual(['readwise', 'notion', 'obsidian'])
    const cloud = NOTE_SYNC_PROVIDERS.filter((provider) => provider.kind === 'cloud')
    expect(cloud.every((provider) => provider.requiresCredentials)).toBe(true)
    expect(NOTE_SYNC_PROVIDERS.every((provider) => !provider.available)).toBe(true)
    const local = NOTE_SYNC_PROVIDERS.find((provider) => provider.id === 'obsidian')
    expect(local).toMatchObject({ kind: 'local', requiresCredentials: false, reason: 'not-implemented' })
  })

  it('payload 映射：幂等键、来源深链、引用与标签，不含音频内容', () => {
    const { payloads, skipped } = buildSyncPayloads({
      notes: [note('n1', 'ep1', { quoteText: '引用原文', quoteStartSec: 120, quoteEndSec: 130 })],
      episodes: [episode('ep1', 'p1')],
      podcasts: [podcast('p1', '科技早知道')]
    })
    expect(skipped).toBe(0)
    expect(payloads).toHaveLength(1)
    expect(payloads[0]).toMatchObject({
      idempotencyKey: 'shiyin-note-n1',
      noteId: 'n1',
      episodeTitle: '单集 ep1',
      podcastTitle: '科技早知道',
      text: '笔记 n1',
      quoteText: '引用原文',
      positionSec: 125,
      tags: ['效率']
    })
    expect(payloads[0].sourceRef).toBe('shiyin://episode/ep1?t=125')
    expect(JSON.stringify(payloads)).not.toMatch(/https?:\/\/.*\.mp3/)
    expect(JSON.stringify(payloads)).not.toMatch(/audio/i)
  })

  it('来源单集/节目不可用的笔记计入 skipped，不静默丢弃', () => {
    const result = buildSyncPayloads({
      notes: [note('n1', 'ep1'), note('n2', 'ep_missing'), note('n3', 'ep_no_podcast')],
      episodes: [episode('ep1', 'p1'), episode('ep_no_podcast', 'p_deleted')],
      podcasts: [podcast('p1', '科技早知道')]
    })
    expect(result.payloads.map((payload) => payload.noteId)).toEqual(['n1'])
    expect(result.skipped).toBe(2)
  })

  it('redactSecrets 递归脱敏 token/secret/password 等字段', () => {
    const redacted = redactSecrets({
      token: 'abc',
      nested: { apiKey: 'xyz', authorization: 'Bearer 1', ok: 'keep' },
      list: [{ password: 'p', name: 'n' }]
    })
    expect(redacted.token).toBe('[redacted]')
    expect(redacted.nested.apiKey).toBe('[redacted]')
    expect(redacted.nested.authorization).toBe('[redacted]')
    expect(redacted.nested.ok).toBe('keep')
    expect(redacted.list[0].password).toBe('[redacted]')
    expect(redacted.list[0].name).toBe('n')
  })

  it('exportNotes 恒为不可用且不发网络请求（接口预留阶段）', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const service = new NoteSyncService()
    const notes = [note('n1', 'ep1')]
    for (const providerId of ['readwise', 'notion', 'obsidian'] as const) {
      const result = service.exportNotes({
        notes,
        episodes: [episode('ep1', 'p1')],
        podcasts: [podcast('p1', '科技早知道')],
        providerId
      })
      expect(result.ok).toBe(false)
      expect(result.noteCount).toBe(1)
      expect(result.reason).toBe(providerId === 'obsidian' ? 'not-implemented' : 'not-configured')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('未知 provider 返回明确失败，不崩溃', () => {
    const service = new NoteSyncService()
    const result = service.exportNotes({
      notes: [],
      episodes: [],
      podcasts: [],
      providerId: 'unknown' as never
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('not-implemented')
    expect(result.noteCount).toBe(0)
  })
})
