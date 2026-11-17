import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore, MAX_FOLDER_DEPTH, normalizeFolderName, normalizeTags } from '../src/main/store/library-store'
import { SCHEMA_VERSION } from '@shared/contracts'
import type { Podcast } from '@shared/contracts'

const tempDirs: string[] = []

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-folder-'))
  tempDirs.push(dir)
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1_700_000_000_000 })
  store.load()
  return store
}

function makePodcast(id: string, title = `节目 ${id}`): Podcast {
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
    episodeCount: 0
  }
}

afterEach(() => {
  tempDirs.length = 0
})

describe('分组（REQ-02-002）', () => {
  it('创建根分组与子分组，深度与顺序正确', () => {
    const store = makeStore()
    const a = store.addFolder({ name: '  科技   商业 ', parentId: null })
    expect(a.name).toBe('科技 商业')
    expect(a.parentId).toBeNull()
    expect(a.sortIndex).toBe(1)
    const b = store.addFolder({ name: '科技', parentId: null })
    expect(b.sortIndex).toBe(2)
    const child = store.addFolder({ name: 'AI', parentId: a.id })
    expect(child.parentId).toBe(a.id)
    expect(store.getFolders().map((folder) => folder.name)).toEqual(['科技 商业', '科技', 'AI'])
  })

  it('拒绝空名称与超过深度上限的分组', () => {
    const store = makeStore()
    expect(() => store.addFolder({ name: '   ', parentId: null })).toThrow()
    let parentId: string | null = null
    for (let depth = 1; depth <= MAX_FOLDER_DEPTH; depth += 1) {
      const folder = store.addFolder({ name: `L${depth}`, parentId })
      parentId = folder.id
    }
    expect(() => store.addFolder({ name: 'too deep', parentId })).toThrow(/级/)
  })

  it('删除分组把子分组与节目上移到父级，不删除订阅', () => {
    const store = makeStore()
    store.addPodcast(makePodcast('pod_1'))
    store.addPodcast(makePodcast('pod_2'))
    const root = store.addFolder({ name: '根', parentId: null })
    const mid = store.addFolder({ name: '中', parentId: root.id })
    const leaf = store.addFolder({ name: '叶', parentId: mid.id })
    store.assignPodcastFolder('pod_1', leaf.id)
    store.assignPodcastFolder('pod_2', mid.id)

    store.removeFolder(mid.id)
    expect(store.getFolder(mid.id)).toBeUndefined()
    // 子分组上移到父级
    expect(store.getFolder(leaf.id)?.parentId).toBe(root.id)
    // 直接挂在被删分组下的节目上移；挂在更深层子分组里的节目保持原位
    expect(store.getPodcast('pod_2')?.folderId).toBe(root.id)
    expect(store.getPodcast('pod_1')?.folderId).toBe(leaf.id)
    expect(store.getPodcasts()).toHaveLength(2)
  })

  it('移动分组时拒绝形成环与超深', () => {
    const store = makeStore()
    const a = store.addFolder({ name: 'A', parentId: null })
    const b = store.addFolder({ name: 'B', parentId: a.id })
    store.moveFolder(a.id, b.id)
    expect(store.getFolder(a.id)?.parentId).toBeNull()

    let chain: string[] = []
    let parentId: string | null = null
    for (let depth = 1; depth <= MAX_FOLDER_DEPTH; depth += 1) {
      const folder = store.addFolder({ name: `C${depth}`, parentId })
      chain.push(folder.id)
      parentId = folder.id
    }
    // 把 A 挂到最深一层下会超过上限 → 拒绝
    store.moveFolder(a.id, chain[chain.length - 1])
    expect(store.getFolder(a.id)?.parentId).toBeNull()
  })

  it('指定不存在/已删除的分组时回退为未分组', () => {
    const store = makeStore()
    store.addPodcast(makePodcast('pod_1'))
    store.assignPodcastFolder('pod_1', 'fld_missing')
    expect(store.getPodcast('pod_1')?.folderId).toBeNull()
  })

  it('折叠状态持久化到快照', () => {
    const store = makeStore()
    const folder = store.addFolder({ name: '可折叠', parentId: null })
    store.setFolderCollapsed(folder.id, true)
    expect(store.snapshot().folders.find((item) => item.id === folder.id)?.collapsed).toBe(true)
  })

  it('分组内手动排序只影响该分组（KI-010）', () => {
    const store = makeStore()
    const folderA = store.addFolder({ name: 'A', parentId: null })
    const folderB = store.addFolder({ name: 'B', parentId: null })
    for (const id of ['p1', 'p2', 'p3']) store.addPodcast(makePodcast(id))
    store.addPodcast(makePodcast('q1'))
    store.assignPodcastFolder('p1', folderA.id)
    store.assignPodcastFolder('p2', folderA.id)
    store.assignPodcastFolder('p3', folderA.id)
    store.assignPodcastFolder('q1', folderB.id)

    store.reorderPodcastsInFolder(folderA.id, ['p3', 'p1', 'p2'])
    const inA = store
      .getPodcasts()
      .filter((podcast) => podcast.folderId === folderA.id)
      .sort((a, b) => a.sortIndex - b.sortIndex)
      .map((podcast) => podcast.id)
    expect(inA).toEqual(['p3', 'p1', 'p2'])
    // 其他分组不受影响
    expect(store.getPodcast('q1')?.sortIndex).toBe(1)
    expect(store.getPodcast('q1')?.folderId).toBe(folderB.id)
  })

  it('移动分组到指定同级位置（拖拽重排）', () => {
    const store = makeStore()
    const a = store.addFolder({ name: 'A', parentId: null })
    const b = store.addFolder({ name: 'B', parentId: null })
    const c = store.addFolder({ name: 'C', parentId: null })
    // 把 C 拖到 A 之后（同父级，目标索引 1）
    store.moveFolder(c.id, null, 1)
    const roots = store.getFolders().sort((x, y) => x.sortIndex - y.sortIndex).map((folder) => folder.name)
    expect(roots).toEqual(['A', 'C', 'B'])
    expect(store.getFolder(c.id)?.parentId).toBeNull()
    expect([a, b, c].every((folder) => store.getFolder(folder.id))).toBe(true)
  })

  it('分组名与标签的归一化规则', () => {    expect(normalizeFolderName('  a   b  ')).toBe('a b')
    expect(normalizeTags(['  AI ', 'ai', '科技', '', '科技  '])).toEqual(['AI', '科技'])
    expect(normalizeTags(Array.from({ length: 30 }, (_, index) => `tag${index}`))).toHaveLength(20)
    expect(normalizeTags(['x'.repeat(80)])[0]).toHaveLength(40)
  })
})

describe('标签（REQ-02-003）', () => {
  it('设置标签去重、去空白并保留大小写', () => {
    const store = makeStore()
    store.addPodcast(makePodcast('pod_1'))
    const tags = store.setPodcastTags('pod_1', ['  AI ', 'ai', '科技', '  '])
    expect(tags).toEqual(['AI', '科技'])
    expect(store.snapshot().podcasts[0].tags).toEqual(['AI', '科技'])
  })
})

describe('schema v1 → v3 迁移（ADR-011 / ADR-012）', () => {
  it('旧库缺少 folders/folderId 时按「全部未分组」迁移并备份', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-migrate-'))
    tempDirs.push(dir)
    const libraryFile = join(dir, 'library.json')
    const v1 = {
      schemaVersion: 1,
      podcasts: [
        {
          id: 'pod_old',
          title: '旧节目',
          author: '',
          description: '',
          imageUrl: '',
          feedUrl: 'https://example.com/old.xml',
          siteUrl: '',
          language: 'zh-CN',
          categories: [],
          explicit: false,
          itunesId: null,
          subscribedAt: 1,
          lastFetchedAt: 1,
          lastEpisodeAt: 0,
          sortIndex: 1,
          tags: ['旧标签'],
          podcasting2: { chapters: false, transcripts: false, funding: false },
          fetchIntervalMin: 0,
          autoDownload: false,
          autoDownloadLimit: 1,
          lastError: null,
          failureCount: 0,
          episodeCount: 0
        }
      ],
      episodes: [],
      queue: [],
      history: [],
      settings: { locale: 'zh-CN', theme: 'dark' }
    }
    writeFileSync(libraryFile, JSON.stringify(v1), 'utf8')

    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 2 })
    store.load()
    const snapshot = store.snapshot()
    expect(snapshot.schemaVersion).toBe(SCHEMA_VERSION)
    expect(snapshot.schemaVersion).toBe(5)
    expect(snapshot.folders).toEqual([])
    expect(snapshot.podcasts[0].folderId).toBeNull()
    expect(snapshot.podcasts[0].tags).toEqual(['旧标签'])
    // 迁移前已备份
    const backups = readdirSync(join(dir, 'backups')).filter((name) => name.startsWith('library-'))
    expect(backups.length).toBeGreaterThan(0)
    const written = JSON.parse(readFileSync(libraryFile, 'utf8')) as { schemaVersion: number }
    expect(written.schemaVersion).toBe(5)
  })

  it('v2 数据中的悬空 folderId 会被修正为未分组', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-migrate2-'))
    tempDirs.push(dir)
    const libraryFile = join(dir, 'library.json')
    writeFileSync(
      libraryFile,
      JSON.stringify({
        schemaVersion: 2,
        podcasts: [
          {
            id: 'pod_x',
            title: 'X',
            folderId: 'fld_gone',
            tags: []
          }
        ],
        episodes: [],
        folders: [{ id: 'fld_ok', name: '有效分组', parentId: null, sortIndex: 1, collapsed: false, createdAt: 1 }],
        queue: [],
        history: [],
        settings: {}
      }),
      'utf8'
    )
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 3 })
    store.load()
    expect(store.getPodcast('pod_x')?.folderId).toBeNull()
    expect(store.getFolders()).toHaveLength(1)
  })
})
