import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, copyFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import {
  LOCAL_IMPORT_PODCAST_ID,
  SCHEMA_VERSION,
  defaultPlaylistRules,
  type Episode,
  type Folder,
  type HistoryEntry,
  type LibrarySnapshot,
  type LibraryStats,
  type Note,
  type Playlist,
  type PlaylistKind,
  type PlaylistRules,
  type Podcast,
  type Progress,
  type QueueRef,
  type Settings,
  type SmartPlaylist
} from '@shared/contracts'
import { historyIdFor, newFolderId, newNoteId, newPlaylistId } from '../lib/id'
import { defaultSettings } from './defaults'
import { computeStats } from './stats'

/**
 * 本地数据仓（ADR-005）。
 *
 * - 单一事实来源：`<userData>/library.json`，原子写入（临时文件 + rename）。
 * - 每次变更只标记脏标记，400ms 防抖落盘；退出前必须 flushNow()。
 * - 迁移失败时保留原文件副本，绝不静默清空用户数据。
 * - 本类不导入 electron，可在测试中用临时目录直接实例化。
 */

export interface LibraryData {
  schemaVersion: number
  podcasts: Podcast[]
  episodes: Episode[]
  folders: Folder[]
  playlists: SmartPlaylist[]
  notes: Note[]
  queue: QueueRef[]
  history: HistoryEntry[]
  settings: Settings
}

export interface StoreOptions {
  dataDir: string
  downloadDir: string
  appVersion: string
  now?: () => number
}

const FLUSH_DEBOUNCE_MS = 400
const MAX_HISTORY = 2000
const MAX_EPISODES_PER_PODCAST = 1500
const BACKUP_KEEP = 5
/** 分组最大嵌套深度（含根层）：太深对界面和认知都是负担。 */
export const MAX_FOLDER_DEPTH = 5
const MAX_FOLDER_NAME = 60
const MAX_TAG_LENGTH = 40
const MAX_TAGS_PER_PODCAST = 20
/** 剩余 ≤5 秒视为听完（与 95% 进度任一满足，见 docs/11 D-003）。 */
const COMPLETED_MARGIN_SEC = 5
const COMPLETED_RATIO = 0.95

export class LibraryStore {
  readonly libraryFile: string
  readonly backupDir: string
  readonly dataDir: string
  readonly appVersion: string

  private data: LibraryData
  private dirty = false
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private readonly now: () => number
  private readonly downloadDirDefault: string

  constructor(options: StoreOptions) {
    this.dataDir = options.dataDir
    this.appVersion = options.appVersion
    this.downloadDirDefault = options.downloadDir
    this.now = options.now ?? (() => Date.now())
    this.libraryFile = join(options.dataDir, 'library.json')
    this.backupDir = join(options.dataDir, 'backups')
    mkdirSync(this.dataDir, { recursive: true })
    mkdirSync(this.backupDir, { recursive: true })
    this.data = this.empty()
  }

  private empty(): LibraryData {
    return {
      schemaVersion: SCHEMA_VERSION,
      podcasts: [],
      episodes: [],
      folders: [],
      playlists: [],
      notes: [],
      queue: [],
      history: [],
      settings: defaultSettings(this.downloadDirDefault)
    }
  }

  /* -------------------------------------------------------------- */
  /* 加载 / 保存                                                     */
  /* -------------------------------------------------------------- */

  load(): void {
    const loaded = this.readLibraryFile()
    if (loaded) {
      this.data = loaded
      this.pruneOrphanEpisodes()
      // 迁移/清理发生后立即落盘，保证下次启动读到的就是新结构
      if (this.dirty) this.flushNow()
      return
    }
    const fromBackup = this.tryRestoreFromBackup()
    if (fromBackup) {
      this.data = fromBackup
      this.pruneOrphanEpisodes()
      this.dirty = true
      this.flushNow()
      return
    }
    this.data = this.empty()
    this.dirty = true
    this.flushNow()
  }

  /**
   * 取消订阅后保留的单集（有收藏/进度/归档/下载状态）可能成为孤儿记录，
   * 用来在重新订阅时恢复用户状态；没有任何用户状态的孤儿记录没有价值，启动时清掉。
   */
  private pruneOrphanEpisodes(): void {
    const subscribed = new Set(this.data.podcasts.map((podcast) => podcast.id))
    const noteEpisodeIds = new Set(this.data.notes.map((note) => note.episodeId))
    this.data.episodes = this.data.episodes.filter(
      (episode) => subscribed.has(episode.podcastId) || hasUserState(episode) || noteEpisodeIds.has(episode.id)
    )
    this.data.queue = this.data.queue.filter((ref) => subscribed.has(ref.podcastId))
  }

  private readLibraryFile(): LibraryData | null {
    if (!existsSync(this.libraryFile)) return null
    try {
      const raw = readFileSync(this.libraryFile, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      return this.migrate(parsed)
    } catch (error) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const corruptPath = join(this.dataDir, `library.corrupt-${stamp}.json`)
      try {
        copyFileSync(this.libraryFile, corruptPath)
      } catch {
        /* 保留现场失败也不能阻塞启动 */
      }
      console.error(`[store] library.json 无法读取，已备份为 ${corruptPath}`, error)
      return null
    }
  }

  private tryRestoreFromBackup(): LibraryData | null {
    if (!existsSync(this.backupDir)) return null
    const files = readdirSync(this.backupDir)
      .filter((name) => name.startsWith('library-') && name.endsWith('.json'))
      .sort()
      .reverse()
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(this.backupDir, file), 'utf8')) as unknown
        const migrated = this.migrate(parsed)
        console.warn(`[store] 已从备份恢复：${file}`)
        return migrated
      } catch {
        continue
      }
    }
    return null
  }

  /** 结构校验 + 版本迁移。未知版本不猜，直接抛错交由上层备份并重建。 */
  private migrate(raw: unknown): LibraryData {
    if (typeof raw !== 'object' || raw === null) throw new Error('library.json 不是对象')
    const source = raw as Partial<LibraryData>
    const version = typeof source.schemaVersion === 'number' ? source.schemaVersion : 0
    if (version > SCHEMA_VERSION) {
      throw new Error(`数据来自更高版本（${version} > ${SCHEMA_VERSION}），请升级应用`)
    }
    if (version < SCHEMA_VERSION) {
      this.backupCurrentFile()
      this.dirty = true
    }
    const settings: Settings = {
      ...defaultSettings(this.downloadDirDefault),
      ...(typeof source.settings === 'object' && source.settings !== null ? source.settings : {})
    }
    const podcasts = Array.isArray(source.podcasts) ? source.podcasts.map((podcast) => normalizePodcast(podcast)) : []
    // v1 → v2：新增 folders[] 与 podcast.folderId（ADR-011）；旧数据按「全部未分组」迁移
    const folders = version >= 2 && Array.isArray(source.folders)
      ? source.folders.map((folder) => normalizeFolder(folder)).filter((folder) => folder.id && folder.name)
      : []
    // v4 → v5：新增时间戳笔记（ADR-023）；旧库迁移为空列表
    const notes =
      version >= 5 && Array.isArray(source.notes)
        ? source.notes.map((note) => normalizeNote(note)).filter((note) => note.id && note.episodeId)
        : []

    // v3 → v4：播放列表分「智能/手动」两类（ADR-013）；旧记录默认按智能播放列表迁移
    const playlists = version >= 3 && Array.isArray(source.playlists)
      ? source.playlists.map((playlist) => normalizePlaylist(playlist)).filter((playlist) => playlist.id && playlist.name)
      : []
    const folderIds = new Set(folders.map((folder) => folder.id))
    for (const podcast of podcasts) {
      if (podcast.folderId && !folderIds.has(podcast.folderId)) podcast.folderId = null
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      podcasts,
      folders,
      playlists,
      notes,
      episodes: Array.isArray(source.episodes) ? source.episodes.map((episode) => normalizeEpisode(episode)) : [],
      queue: Array.isArray(source.queue) ? source.queue.filter(isQueueRef) : [],
      history: Array.isArray(source.history) ? source.history.filter(isHistoryEntry).slice(0, MAX_HISTORY) : [],
      settings
    }
  }

  private backupCurrentFile(): void {
    if (!existsSync(this.libraryFile)) return
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      copyFileSync(this.libraryFile, join(this.backupDir, `library-${stamp}.json`))
      this.pruneBackups()
    } catch (error) {
      console.error('[store] 备份失败', error)
    }
  }

  /** 只保留最近 BACKUP_KEEP 份迁移前备份。 */
  private pruneBackups(): void {
    try {
      const entries = readdirSync(this.backupDir)
        .filter((name) => name.startsWith('library-') && name.endsWith('.json'))
        .map((name) => ({ name, mtime: statSync(join(this.backupDir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
      for (const entry of entries.slice(BACKUP_KEEP)) {
        try {
          unlinkSync(join(this.backupDir, entry.name))
        } catch {
          /* 忽略单个删除失败 */
        }
      }
    } catch {
      /* 忽略 */
    }
  }

  markDirty(): void {
    this.dirty = true
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flushNow()
    }, FLUSH_DEBOUNCE_MS)
    if (typeof this.flushTimer === 'object' && this.flushTimer && 'unref' in this.flushTimer) {
      this.flushTimer.unref()
    }
  }

  flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (!this.dirty) return
    try {
      mkdirSync(this.dataDir, { recursive: true })
      const tempFile = `${this.libraryFile}.tmp`
      writeFileSync(tempFile, JSON.stringify(this.data), 'utf8')
      renameSync(tempFile, this.libraryFile)
      this.dirty = false
    } catch (error) {
      console.error('[store] 写入 library.json 失败', error)
    }
  }

  /* -------------------------------------------------------------- */
  /* 快照                                                            */
  /* -------------------------------------------------------------- */

  snapshot(extra?: { storageBytes?: number }): LibrarySnapshot {
    const subscribed = new Set(this.data.podcasts.map((podcast) => podcast.id))
    const episodes = this.data.episodes
      .filter((episode) => subscribed.has(episode.podcastId) || hasUserState(episode))
      .sort((a, b) => b.pubDate - a.pubDate)
    return {
      schemaVersion: this.data.schemaVersion,
      podcasts: [...this.data.podcasts].sort((a, b) => a.sortIndex - b.sortIndex),
      episodes,
      folders: [...this.data.folders].sort((a, b) => a.sortIndex - b.sortIndex),
      playlists: [...this.data.playlists].sort((a, b) => a.sortIndex - b.sortIndex),
      notes: [...this.data.notes].sort((a, b) => b.createdAt - a.createdAt),
      queue: [...this.data.queue],
      history: [...this.data.history].sort((a, b) => b.startedAt - a.startedAt),
      settings: { ...this.data.settings },
      stats: computeStats(this.data, this.now(), extra?.storageBytes),
      appVersion: this.appVersion,
      paths: {
        userData: this.dataDir,
        downloadDir: this.data.settings.downloadDir,
        libraryFile: this.libraryFile
      }
    }
  }

  /* -------------------------------------------------------------- */
  /* Podcast                                                         */
  /* -------------------------------------------------------------- */

  getPodcasts(): Podcast[] {
    return this.data.podcasts
  }

  getPodcast(podcastId: string): Podcast | undefined {
    return this.data.podcasts.find((podcast) => podcast.id === podcastId)
  }

  findPodcastByFeed(feedUrl: string): Podcast | undefined {
    return this.data.podcasts.find((podcast) => podcast.feedUrl === feedUrl)
  }

  addPodcast(podcast: Podcast): void {
    if (this.getPodcast(podcast.id)) return
    const maxSort = this.data.podcasts.reduce((max, item) => Math.max(max, item.sortIndex), 0)
    this.data.podcasts.push({ ...podcast, sortIndex: podcast.sortIndex || maxSort + 1 })
    this.markDirty()
  }

  updatePodcast(podcastId: string, patch: Partial<Podcast>): Podcast | null {
    const podcast = this.getPodcast(podcastId)
    if (!podcast) return null
    Object.assign(podcast, patch)
    this.markDirty()
    return podcast
  }

  /**
   * 删除订阅（REQ-02-001 / 02-009 AC-2）。
   *
   * 关键规则：单集记录**不全部删除**——带收藏/进度/归档/下载状态的记录会保留为
   * 「孤儿单集」（不出现在订阅库，但出现在收藏列表，重新订阅同 feed 时恢复状态）。
   * 返回需要删除的文件路径，以及被保留的单集 ID。
   */
  removePodcast(podcastId: string, options: { clearDownloads?: boolean } = {}): {
    filePaths: string[]
    keptEpisodes: string[]
  } {
    const filePaths: string[] = []
    const keptEpisodes: string[] = []
    const kept: Episode[] = []
    const noteEpisodeIds = new Set(this.data.notes.map((note) => note.episodeId))
    for (const episode of this.data.episodes) {
      if (episode.podcastId !== podcastId) {
        kept.push(episode)
        continue
      }
      if (episode.download.filePath) filePaths.push(episode.download.filePath)
      if (hasUserState(episode) || noteEpisodeIds.has(episode.id)) {
        if (options.clearDownloads) {
          episode.download = { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
        }
        kept.push(episode)
        keptEpisodes.push(episode.id)
      }
    }
    this.data.episodes = kept
    this.data.podcasts = this.data.podcasts.filter((podcast) => podcast.id !== podcastId)
    this.data.queue = this.data.queue.filter((ref) => ref.podcastId !== podcastId)
    this.markDirty()
    return { filePaths, keptEpisodes }
  }

  reorderPodcasts(podcastIds: string[]): void {
    const order = new Map(podcastIds.map((id, index) => [id, index + 1]))
    for (const podcast of this.data.podcasts) {
      const index = order.get(podcast.id)
      if (index !== undefined) podcast.sortIndex = index
    }
    this.markDirty()
  }

  /**
   * 在某个分组内重排节目（REQ-02-002 手动排序 / KI-010）。
   * 只影响该分组内的排序，其他分组不受影响。
   */
  reorderPodcastsInFolder(folderId: string | null, podcastIds: string[]): void {
    const scope = this.data.podcasts.filter((podcast) => (podcast.folderId ?? null) === folderId)
    const byId = new Map(scope.map((podcast) => [podcast.id, podcast]))
    let index = 0
    for (const id of podcastIds) {
      const podcast = byId.get(id)
      if (!podcast) continue
      index += 1
      podcast.sortIndex = index
    }
    this.markDirty()
  }

  /* -------------------------------------------------------------- */
  /* 分组（REQ-02-002）                                             */
  /* -------------------------------------------------------------- */

  getFolders(): Folder[] {
    return this.data.folders
  }

  getFolder(folderId: string): Folder | undefined {
    return this.data.folders.find((folder) => folder.id === folderId)
  }

  private folderDepth(folderId: string | null): number {
    let depth = 0
    let cursor = folderId
    const guard = new Set<string>()
    while (cursor) {
      if (guard.has(cursor)) break
      guard.add(cursor)
      const folder = this.getFolder(cursor)
      if (!folder) break
      depth += 1
      cursor = folder.parentId
    }
    return depth
  }

  addFolder(input: { name: string; parentId: string | null }): Folder {
    const name = normalizeFolderName(input.name)
    if (!name) throw new Error('分组名不能为空')
    const parentId = input.parentId && this.getFolder(input.parentId) ? input.parentId : null
    if (this.folderDepth(parentId) + 1 > MAX_FOLDER_DEPTH) {
      throw new Error(`分组最多支持 ${MAX_FOLDER_DEPTH} 级`)
    }
    const siblings = this.data.folders.filter((folder) => folder.parentId === parentId)
    const folder: Folder = {
      id: newFolderId(),
      name,
      parentId,
      sortIndex: siblings.reduce((max, item) => Math.max(max, item.sortIndex), 0) + 1,
      collapsed: false,
      createdAt: this.now()
    }
    this.data.folders.push(folder)
    this.markDirty()
    return folder
  }

  renameFolder(folderId: string, name: string): void {
    const folder = this.getFolder(folderId)
    if (!folder) return
    const normalized = normalizeFolderName(name)
    if (!normalized) return
    folder.name = normalized
    this.markDirty()
  }

  /**
   * 删除分组：子分组与节目都上移到父级（父级为空则变为未分组），
   * 绝不连带删除订阅或单集（数据安全原则）。
   */
  removeFolder(folderId: string): void {
    const folder = this.getFolder(folderId)
    if (!folder) return
    const parentId = folder.parentId
    for (const child of this.data.folders) {
      if (child.parentId === folderId) child.parentId = parentId
    }
    for (const podcast of this.data.podcasts) {
      if (podcast.folderId === folderId) podcast.folderId = parentId
    }
    this.data.folders = this.data.folders.filter((item) => item.id !== folderId)
    this.markDirty()
  }

  setFolderCollapsed(folderId: string, collapsed: boolean): void {
    const folder = this.getFolder(folderId)
    if (!folder) return
    folder.collapsed = collapsed
    this.markDirty()
  }

  /** 移动分组（含改父级与同级排序）；拒绝形成环或超过深度上限。 */
  moveFolder(folderId: string, parentId: string | null, toIndex?: number): void {
    const folder = this.getFolder(folderId)
    if (!folder) return
    const targetParent = parentId && this.getFolder(parentId) ? parentId : null
    // 不能移动到自己的子孙下
    let cursor = targetParent
    const guard = new Set<string>()
    while (cursor) {
      if (cursor === folderId) return
      if (guard.has(cursor)) return
      guard.add(cursor)
      cursor = this.getFolder(cursor)?.parentId ?? null
    }
    if (this.folderDepth(targetParent) + 1 > MAX_FOLDER_DEPTH) return
    folder.parentId = targetParent
    const siblings = this.data.folders
      .filter((item) => item.parentId === targetParent && item.id !== folderId)
      .sort((a, b) => a.sortIndex - b.sortIndex)
    const insertAt = typeof toIndex === 'number' && Number.isFinite(toIndex)
      ? Math.max(0, Math.min(siblings.length, Math.round(toIndex)))
      : siblings.length
    siblings.splice(insertAt, 0, folder)
    siblings.forEach((item, index) => {
      item.sortIndex = index + 1
    })
    this.markDirty()
  }

  assignPodcastFolder(podcastId: string, folderId: string | null): void {
    const podcast = this.getPodcast(podcastId)
    if (!podcast) return
    podcast.folderId = folderId && this.getFolder(folderId) ? folderId : null
    this.markDirty()
  }

  /* -------------------------------------------------------------- */
  /* 标签（REQ-02-003）                                             */
  /* -------------------------------------------------------------- */

  setPodcastTags(podcastId: string, tags: string[]): string[] {
    const podcast = this.getPodcast(podcastId)
    if (!podcast) return []
    podcast.tags = normalizeTags(tags)
    this.markDirty()
    return podcast.tags
  }

  /* -------------------------------------------------------------- */
  /* 智能播放列表（REQ-02-010）                                     */
  /* -------------------------------------------------------------- */

  getPlaylists(): SmartPlaylist[] {
    return this.data.playlists
  }

  getPlaylist(playlistId: string): SmartPlaylist | undefined {
    return this.data.playlists.find((playlist) => playlist.id === playlistId)
  }

  createPlaylist(input: {
    name: string
    kind?: PlaylistKind
    rules?: PlaylistRules
    episodeIds?: string[]
  }): Playlist {
    const name = normalizePlaylistName(input.name)
    if (!name) throw new Error('播放列表名不能为空')
    const kind: PlaylistKind = input.kind === 'manual' ? 'manual' : 'smart'
    const playlist: Playlist = {
      id: newPlaylistId(),
      name,
      kind,
      rules: kind === 'smart' ? sanitizePlaylistRules(input.rules ?? defaultPlaylistRules()) : null,
      episodeIds: kind === 'manual' ? this.sanitizeEpisodeIds(input.episodeIds ?? []) : [],
      createdAt: this.now(),
      sortIndex: this.data.playlists.reduce((max, item) => Math.max(max, item.sortIndex), 0) + 1
    }
    this.data.playlists.push(playlist)
    this.markDirty()
    return playlist
  }

  updatePlaylist(playlistId: string, patch: { name?: string; rules?: PlaylistRules; episodeIds?: string[] }): void {
    const playlist = this.getPlaylist(playlistId)
    if (!playlist) return
    if (typeof patch.name === 'string') {
      const name = normalizePlaylistName(patch.name)
      if (name) playlist.name = name
    }
    if (playlist.kind === 'smart' && patch.rules) {
      playlist.rules = sanitizePlaylistRules(patch.rules)
    }
    if (playlist.kind === 'manual' && Array.isArray(patch.episodeIds)) {
      playlist.episodeIds = this.sanitizeEpisodeIds(patch.episodeIds)
    }
    this.markDirty()
  }

  removePlaylist(playlistId: string): void {
    this.data.playlists = this.data.playlists.filter((playlist) => playlist.id !== playlistId)
    this.markDirty()
  }


  /* -------------------------------------------------------------- */
  /* 时间戳笔记（REQ-07-001）                                        */
  /* -------------------------------------------------------------- */

  getNotes(): Note[] {
    return this.data.notes
  }

  getNotesForEpisode(episodeId: string): Note[] {
    return this.data.notes.filter((note) => note.episodeId === episodeId)
  }

  getNote(noteId: string): Note | undefined {
    return this.data.notes.find((note) => note.id === noteId)
  }

  createNote(input: {
    episodeId: string
    positionSec: number
    text: string
    tags?: string[]
    quoteText?: string
    quoteStartSec?: number
    quoteEndSec?: number
  }): Note {
    const episode = this.getEpisode(input.episodeId)
    if (!episode) throw new Error('单集不存在，无法记录笔记')
    const text = normalizeNoteText(input.text)
    if (!text) throw new Error('笔记内容不能为空')
    const now = this.now()
    const note: Note = {
      id: newNoteId(),
      episodeId: episode.id,
      podcastId: episode.podcastId,
      positionSec: Math.max(0, Math.round(input.positionSec || 0)),
      text,
      tags: normalizeNoteTags(input.tags ?? []),
      quoteText: input.quoteText ? String(input.quoteText).trim().slice(0, 2000) : undefined,
      quoteStartSec:
        typeof input.quoteStartSec === 'number' && Number.isFinite(input.quoteStartSec)
          ? Math.max(0, Math.round(input.quoteStartSec))
          : undefined,
      quoteEndSec:
        typeof input.quoteEndSec === 'number' && Number.isFinite(input.quoteEndSec)
          ? Math.max(0, Math.round(input.quoteEndSec))
          : undefined,
      createdAt: now,
      updatedAt: now
    }
    this.data.notes.push(note)
    this.markDirty()
    return note
  }

  updateNote(noteId: string, patch: { text?: string; tags?: string[]; positionSec?: number }): void {
    const note = this.getNote(noteId)
    if (!note) return
    if (typeof patch.text === 'string') {
      const text = normalizeNoteText(patch.text)
      if (text) note.text = text
    }
    if (Array.isArray(patch.tags)) note.tags = normalizeNoteTags(patch.tags)
    if (typeof patch.positionSec === 'number' && Number.isFinite(patch.positionSec)) {
      note.positionSec = Math.max(0, Math.round(patch.positionSec))
    }
    note.updatedAt = this.now()
    this.markDirty()
  }

  removeNote(noteId: string): void {
    this.data.notes = this.data.notes.filter((note) => note.id !== noteId)
    this.markDirty()
  }

  /** 本地导入专用节目（REQ-05-010）：固定 ID，仅创建一次。 */
  ensureLocalImportPodcast(): Podcast {
    const existing = this.data.podcasts.find((podcast) => podcast.id === LOCAL_IMPORT_PODCAST_ID)
    if (existing) return existing
    const now = this.now()
    const podcast: Podcast = {
      id: LOCAL_IMPORT_PODCAST_ID,
      title: '本地导入',
      author: '',
      description: '从本地磁盘导入的音频文件',
      imageUrl: '',
      feedUrl: 'local://import',
      siteUrl: '',
      language: 'zh-CN',
      categories: [],
      explicit: false,
      itunesId: null,
      subscribedAt: now,
      lastFetchedAt: 0,
      lastEpisodeAt: now,
      sortIndex: this.data.podcasts.reduce((max, item) => Math.max(max, item.sortIndex), 0) + 1,
      folderId: null,
      tags: ['本地导入'],
      podcasting2: { chapters: false, transcripts: false, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 0,
      lastError: null,
      failureCount: 0,
      episodeCount: 0
    }
    this.data.podcasts.push(podcast)
    this.markDirty()
    return podcast
  }

  /** 新增本地导入单集（文件已由调用方复制到下载目录）。 */
  addLocalImportedEpisodes(
    podcastId: string,
    entries: Array<{ id: string; title: string; filePath: string; bytes: number; coverUrl: string; pubDate: number }>
  ): number {
    const podcast = this.getPodcast(podcastId)
    if (!podcast) throw new Error('本地导入节目不存在')
    for (const entry of entries) {
      const episode: Episode = {
        id: entry.id,
        podcastId,
        title: entry.title,
        description: '',
        pubDate: entry.pubDate,
        durationSec: 0,
        audioUrl: '',
        fileSize: entry.bytes,
        imageUrl: entry.coverUrl,
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: entry.id,
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'done', filePath: entry.filePath, bytes: entry.bytes, totalBytes: entry.bytes, error: null },
        isLocalImport: true
      }
      this.data.episodes.push(episode)
    }
    podcast.episodeCount = this.data.episodes.filter((episode) => episode.podcastId === podcastId).length
    this.markDirty()
    return entries.length
  }

  /** 本地导入单集文件缺失检测：返回需要标记的 episodeId 列表（纯查询，不改状态）。 */
  findMissingLocalImports(): string[] {
    const missing: string[] = []
    for (const episode of this.data.episodes) {
      if (!episode.isLocalImport || episode.download.state !== 'done') continue
      if (!episode.download.filePath || !existsSync(episode.download.filePath)) missing.push(episode.id)
    }
    return missing
  }

  /** 标记文件缺失（不删除单集，REQ-05-010 AC）。 */
  markLocalImportsMissing(episodeIds: string[]): number {
    let changed = 0
    for (const episodeId of episodeIds) {
      const episode = this.getEpisode(episodeId)
      if (!episode) continue
      episode.download = { state: 'error', filePath: null, bytes: 0, totalBytes: 0, error: '文件缺失' }
      changed += 1
    }
    if (changed > 0) this.markDirty()
    return changed
  }

  /** 手动播放列表：追加单集（去重、只接受库内存在的单集）。 */
  addEpisodesToPlaylist(playlistId: string, episodeIds: string[]): number {
    const playlist = this.getPlaylist(playlistId)
    if (!playlist || playlist.kind !== 'manual') return 0
    const existing = new Set(playlist.episodeIds)
    let added = 0
    for (const episodeId of episodeIds) {
      if (existing.has(episodeId)) continue
      if (!this.getEpisode(episodeId)) continue
      playlist.episodeIds.push(episodeId)
      existing.add(episodeId)
      added += 1
    }
    if (added > 0) this.markDirty()
    return added
  }

  removeEpisodeFromPlaylist(playlistId: string, episodeId: string): void {
    const playlist = this.getPlaylist(playlistId)
    if (!playlist || playlist.kind !== 'manual') return
    playlist.episodeIds = playlist.episodeIds.filter((id) => id !== episodeId)
    this.markDirty()
  }

  /** 手动播放列表：按给定顺序重排（未出现在列表中的元素保持原相对位置）。 */
  reorderPlaylistEpisodes(playlistId: string, episodeIds: string[]): void {
    const playlist = this.getPlaylist(playlistId)
    if (!playlist || playlist.kind !== 'manual') return
    const allowed = new Set(playlist.episodeIds)
    const next: string[] = []
    for (const id of episodeIds) {
      if (allowed.has(id) && !next.includes(id)) next.push(id)
    }
    for (const id of playlist.episodeIds) {
      if (!next.includes(id)) next.push(id)
    }
    playlist.episodeIds = next
    this.markDirty()
  }

  private sanitizeEpisodeIds(input: string[]): string[] {
    const output: string[] = []
    for (const episodeId of input) {
      const id = String(episodeId ?? '').trim()
      if (!id || output.includes(id)) continue
      output.push(id)
    }
    return output
  }

  /* -------------------------------------------------------------- */
  /* Episode                                                         */
  /* -------------------------------------------------------------- */

  getEpisode(episodeId: string): Episode | undefined {
    return this.data.episodes.find((episode) => episode.id === episodeId)
  }

  getEpisodesOf(podcastId: string): Episode[] {
    return this.data.episodes.filter((episode) => episode.podcastId === podcastId)
  }

  /**
   * 合并抓取结果：保留既有单集的用户状态（进度/收藏/归档/下载），
   * 只更新内容字段并追加新单集。返回新增数量。
   */
  mergeEpisodes(podcastId: string, incoming: Episode[]): { added: number; addedEpisodes: Episode[] } {
    const existing = new Map<string, Episode>()
    for (const episode of this.data.episodes) {
      if (episode.podcastId === podcastId) existing.set(episode.id, episode)
    }
    const addedEpisodes: Episode[] = []
    for (const fresh of incoming) {
      const current = existing.get(fresh.id)
      if (current) {
        current.title = fresh.title || current.title
        current.description = fresh.description || current.description
        current.pubDate = fresh.pubDate || current.pubDate
        current.durationSec = fresh.durationSec || current.durationSec
        current.audioUrl = fresh.audioUrl || current.audioUrl
        current.fileSize = fresh.fileSize || current.fileSize
        current.imageUrl = fresh.imageUrl || current.imageUrl
        current.episodeNumber = fresh.episodeNumber ?? current.episodeNumber
        current.seasonNumber = fresh.seasonNumber ?? current.seasonNumber
        current.link = fresh.link || current.link
        current.chaptersUrl = fresh.chaptersUrl || current.chaptersUrl
        current.transcriptUrl = fresh.transcriptUrl || current.transcriptUrl
        current.explicit = fresh.explicit
        current.guid = fresh.guid || current.guid
      } else {
        this.data.episodes.push(fresh)
        existing.set(fresh.id, fresh)
        addedEpisodes.push(fresh)
      }
    }
    if (addedEpisodes.length > 0) {
      const podcast = this.getPodcast(podcastId)
      if (podcast) {
        const latest = Math.max(...addedEpisodes.map((episode) => episode.pubDate), podcast.lastEpisodeAt)
        podcast.lastEpisodeAt = latest
        podcast.episodeCount = this.getEpisodesOf(podcastId).length
      }
      this.pruneEpisodes(podcastId)
    }
    this.markDirty()
    return { added: addedEpisodes.length, addedEpisodes }
  }

  /** 单节目单集数上限：超出时只丢弃「无用户状态」的最旧单集。 */
  private pruneEpisodes(podcastId: string): void {
    const episodes = this.getEpisodesOf(podcastId).sort((a, b) => b.pubDate - a.pubDate)
    if (episodes.length <= MAX_EPISODES_PER_PODCAST) return
    const removable = episodes
      .slice(MAX_EPISODES_PER_PODCAST)
      .filter((episode) => !episode.progress && !episode.starred && episode.download.state === 'none')
    if (removable.length === 0) return
    const removeIds = new Set(removable.map((episode) => episode.id))
    this.data.episodes = this.data.episodes.filter((episode) => !removeIds.has(episode.id))
    this.data.queue = this.data.queue.filter((ref) => !removeIds.has(ref.episodeId))
  }

  patchEpisode(episodeId: string, patch: Partial<Episode>): Episode | null {
    const episode = this.getEpisode(episodeId)
    if (!episode) return null
    Object.assign(episode, patch)
    this.markDirty()
    return episode
  }

  setStarred(episodeId: string, starred: boolean): Episode | null {
    return this.patchEpisode(episodeId, { starred })
  }

  setArchived(episodeId: string, archived: boolean): Episode | null {
    return this.patchEpisode(episodeId, { archived })
  }

  /**
   * 批量归档「已听完」单集（REQ-02-012 AC-4）。
   * 逐项处理：成功项生效、失败项保持原状并返回原因；已归档项跳过（幂等）。
   */
  archivePlayedEpisodes(podcastId?: string): {
    archived: number
    failed: Array<{ episodeId: string; error: string }>
  } {
    const targets = this.data.episodes.filter(
      (episode) =>
        (!podcastId || episode.podcastId === podcastId) && episode.progress?.completed === true && episode.archived !== true
    )
    const failed: Array<{ episodeId: string; error: string }> = []
    let archived = 0
    for (const episode of targets) {
      try {
        const updated = this.patchEpisode(episode.id, { archived: true })
        if (!updated) throw new Error('单集不存在')
        archived += 1
      } catch (error) {
        failed.push({ episodeId: episode.id, error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (archived > 0) this.markDirty()
    return { archived, failed }
  }

  markPlayed(episodeId: string, played: boolean): Episode | null {
    const episode = this.getEpisode(episodeId)
    if (!episode) return null
    const now = this.now()
    if (played) {
      episode.progress = {
        positionSec: episode.durationSec || episode.progress?.positionSec || 0,
        durationSec: episode.durationSec || episode.progress?.durationSec || 0,
        completed: true,
        lastPlayedAt: episode.progress?.lastPlayedAt ?? now,
        playCount: (episode.progress?.playCount ?? 0) + 1
      }
      this.data.queue = this.data.queue.filter((ref) => ref.episodeId !== episodeId)
      if (this.data.settings.autoArchivePlayed) episode.archived = true
    } else {
      episode.progress = episode.progress ? { ...episode.progress, completed: false, positionSec: 0 } : null
      episode.archived = false
    }
    this.markDirty()
    return episode
  }

  setDownload(episodeId: string, info: Partial<Episode['download']>): Episode | null {
    const episode = this.getEpisode(episodeId)
    if (!episode) return null
    episode.download = { ...episode.download, ...info }
    this.markDirty()
    return episode
  }

  /* -------------------------------------------------------------- */
  /* 播放进度与历史                                                   */
  /* -------------------------------------------------------------- */

  saveProgress(input: { episodeId: string; positionSec: number; durationSec: number; listenedSec?: number }): Episode | null {
    const episode = this.getEpisode(input.episodeId)
    if (!episode) return null
    const now = this.now()
    const duration = input.durationSec > 0 ? input.durationSec : episode.progress?.durationSec ?? episode.durationSec
    const position = Math.max(0, Math.min(input.positionSec, duration > 0 ? duration : input.positionSec))
    const previous: Progress | null = episode.progress
    // 「听完」判定（docs/11 D-003）：剩余 ≤5 秒 或 进度 ≥95%，任一满足
    const completed = duration > 0 && (position >= duration - COMPLETED_MARGIN_SEC || position / duration >= COMPLETED_RATIO)
    episode.progress = {
      positionSec: completed ? duration : position,
      durationSec: duration,
      completed,
      lastPlayedAt: now,
      playCount: previous?.playCount ?? (position > 0 ? 1 : 0)
    }
    if (completed && this.data.settings.autoArchivePlayed) episode.archived = true
    const listened = Math.max(0, Math.round(input.listenedSec ?? 0))
    if (listened > 0) this.recordHistory(episode, listened)
    this.markDirty()
    return episode
  }

  private recordHistory(episode: Episode, listenedSec: number): void {
    const now = this.now()
    const last = this.data.history[0]
    if (last && last.episodeId === episode.id && now - last.startedAt < 30 * 60 * 1000) {
      last.listenedSec += listenedSec
      last.startedAt = now
    } else {
      this.data.history.unshift({
        id: historyIdFor(episode.id, now),
        episodeId: episode.id,
        podcastId: episode.podcastId,
        startedAt: now,
        listenedSec
      })
    }
    if (this.data.history.length > MAX_HISTORY) this.data.history.length = MAX_HISTORY
  }

  clearProgress(episodeId: string): void {
    const episode = this.getEpisode(episodeId)
    if (!episode) return
    episode.progress = null
    episode.archived = false
    this.markDirty()
  }

  /** 导入历史条目（演示数据/测试用）：按 startedAt 倒序并截断。 */
  seedHistoryEntries(entries: HistoryEntry[]): number {
    let added = 0
    for (const entry of entries) {
      if (!entry?.id || !entry.episodeId || !entry.podcastId) continue
      if (!Number.isFinite(entry.startedAt) || !Number.isFinite(entry.listenedSec)) continue
      this.data.history.push(entry)
      added += 1
    }
    if (added > 0) {
      this.data.history.sort((a, b) => b.startedAt - a.startedAt)
      if (this.data.history.length > MAX_HISTORY) this.data.history.length = MAX_HISTORY
      this.markDirty()
    }
    return added
  }

  removeHistoryEntry(entryId: string): void {
    this.data.history = this.data.history.filter((entry) => entry.id !== entryId)
    this.markDirty()
  }

  /** 删除已取消订阅且无用户状态的单集（REQ-12-004 痕迹清理；显式调用）。 */
  pruneUnsubscribedEpisodes(): number {
    const subscribed = new Set(this.data.podcasts.map((podcast) => podcast.id))
    const before = this.data.episodes.length
    const removedIds = new Set<string>()
    const noteEpisodeIds = new Set(this.data.notes.map((note) => note.episodeId))
    this.data.episodes = this.data.episodes.filter((episode) => {
      if (subscribed.has(episode.podcastId) || hasUserState(episode) || noteEpisodeIds.has(episode.id)) return true
      removedIds.add(episode.id)
      return false
    })
    this.data.queue = this.data.queue.filter((ref) => !removedIds.has(ref.episodeId))
    const removed = before - this.data.episodes.length
    if (removed > 0) this.markDirty()
    return removed
  }

  clearHistory(): void {
    this.data.history = []
    this.markDirty()
  }

  /* -------------------------------------------------------------- */
  /* 队列                                                            */
  /* -------------------------------------------------------------- */

  getQueue(): QueueRef[] {
    return this.data.queue
  }

  setQueue(episodeIds: string[]): void {
    const seen = new Set<string>()
    const refs: QueueRef[] = []
    for (const episodeId of episodeIds) {
      if (seen.has(episodeId)) continue
      const episode = this.getEpisode(episodeId)
      if (!episode) continue
      seen.add(episodeId)
      refs.push({ episodeId, podcastId: episode.podcastId })
    }
    this.data.queue = refs
    this.markDirty()
  }

  addToQueue(episodeIds: string[], position: 'next' | 'end' = 'end'): void {
    const existing = new Set(this.data.queue.map((ref) => ref.episodeId))
    const refs: QueueRef[] = []
    for (const episodeId of episodeIds) {
      if (existing.has(episodeId)) continue
      const episode = this.getEpisode(episodeId)
      if (!episode) continue
      existing.add(episodeId)
      refs.push({ episodeId, podcastId: episode.podcastId })
    }
    if (refs.length === 0) return
    this.data.queue = position === 'next' ? [...refs, ...this.data.queue] : [...this.data.queue, ...refs]
    this.markDirty()
  }

  removeFromQueue(episodeId: string): void {
    this.data.queue = this.data.queue.filter((ref) => ref.episodeId !== episodeId)
    this.markDirty()
  }

  moveInQueue(episodeId: string, toIndex: number): void {
    const index = this.data.queue.findIndex((ref) => ref.episodeId === episodeId)
    if (index < 0) return
    const [item] = this.data.queue.splice(index, 1)
    const target = Math.max(0, Math.min(toIndex, this.data.queue.length))
    this.data.queue.splice(target, 0, item)
    this.markDirty()
  }

  clearQueue(): void {
    this.data.queue = []
    this.markDirty()
  }

  /* -------------------------------------------------------------- */
  /* 设置                                                            */
  /* -------------------------------------------------------------- */

  getSettings(): Settings {
    return this.data.settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch }
    this.markDirty()
    return this.data.settings
  }

  /* -------------------------------------------------------------- */
  /* 其他                                                            */
  /* -------------------------------------------------------------- */

  stats(extra?: { storageBytes?: number }): LibraryStats {
    return computeStats(this.data, this.now(), extra?.storageBytes)
  }

  /** 清理「痕迹」（REQ-12-004）：历史、缓存目录，不动订阅与进度。 */
  clearTraces(options: { history: boolean }): void {
    if (options.history) this.data.history = []
    this.markDirty()
  }

  /** 供测试与诊断使用。 */
  raw(): LibraryData {
    return this.data
  }
}

/* ------------------------------------------------------------------ */
/* 数据校验/归一化                                                     */
/* ------------------------------------------------------------------ */

function normalizePodcast(input: unknown): Podcast {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Partial<Podcast>
  return {
    id: String(source.id ?? ''),
    title: String(source.title ?? 'Untitled'),
    author: String(source.author ?? ''),
    description: String(source.description ?? ''),
    imageUrl: String(source.imageUrl ?? ''),
    feedUrl: String(source.feedUrl ?? ''),
    siteUrl: String(source.siteUrl ?? ''),
    language: String(source.language ?? ''),
    categories: Array.isArray(source.categories) ? source.categories.map(String) : [],
    explicit: Boolean(source.explicit),
    itunesId: source.itunesId ? String(source.itunesId) : null,
    subscribedAt: Number(source.subscribedAt ?? 0),
    lastFetchedAt: Number(source.lastFetchedAt ?? 0),
    lastEpisodeAt: Number(source.lastEpisodeAt ?? 0),
    sortIndex: Number(source.sortIndex ?? 0),
    folderId: typeof source.folderId === 'string' && source.folderId ? source.folderId : null,
    tags: Array.isArray(source.tags) ? source.tags.map(String) : [],
    podcasting2: {
      chapters: Boolean(source.podcasting2?.chapters),
      transcripts: Boolean(source.podcasting2?.transcripts),
      funding: Boolean(source.podcasting2?.funding)
    },
    fetchIntervalMin: Number(source.fetchIntervalMin ?? 0),
    autoDownload: Boolean(source.autoDownload),
    autoDownloadLimit: Number(source.autoDownloadLimit ?? 0),
    lastError: source.lastError ? String(source.lastError) : null,
    failureCount: Number(source.failureCount ?? 0),
    episodeCount: Number(source.episodeCount ?? 0)
  }
}

function normalizeEpisode(input: unknown): Episode {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Partial<Episode>
  const progress = source.progress
  return {
    id: String(source.id ?? ''),
    podcastId: String(source.podcastId ?? ''),
    title: String(source.title ?? 'Untitled'),
    description: String(source.description ?? ''),
    pubDate: Number(source.pubDate ?? 0),
    durationSec: Number(source.durationSec ?? 0),
    audioUrl: String(source.audioUrl ?? ''),
    fileSize: Number(source.fileSize ?? 0),
    imageUrl: String(source.imageUrl ?? ''),
    episodeNumber: source.episodeNumber ?? null,
    seasonNumber: source.seasonNumber ?? null,
    link: String(source.link ?? ''),
    chaptersUrl: String(source.chaptersUrl ?? ''),
    transcriptUrl: String(source.transcriptUrl ?? ''),
    explicit: Boolean(source.explicit),
    guid: String(source.guid ?? ''),
    progress:
      progress && typeof progress === 'object'
        ? {
            positionSec: Number(progress.positionSec ?? 0),
            durationSec: Number(progress.durationSec ?? 0),
            completed: Boolean(progress.completed),
            lastPlayedAt: Number(progress.lastPlayedAt ?? 0),
            playCount: Number(progress.playCount ?? 0)
          }
        : null,
    starred: Boolean(source.starred),
    archived: Boolean(source.archived),
    isLocalImport: Boolean(source.isLocalImport),
    download: {
      state: source.download?.state ?? 'none',
      filePath: source.download?.filePath ?? null,
      bytes: Number(source.download?.bytes ?? 0),
      totalBytes: Number(source.download?.totalBytes ?? 0),
      error: source.download?.error ?? null
    }
  }
}

/** 播放列表名归一化。 */
export function normalizePlaylistName(input: string): string {
  return (input ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
}

/** 规则归一化：夹紧数值、去重数组、枚举白名单，避免渲染进程写入非法规则。 */
export function sanitizePlaylistRules(input: PlaylistRules): PlaylistRules {
  const base = defaultPlaylistRules()
  if (!input || typeof input !== 'object') return base
  const clampNumber = (value: unknown, min: number, max: number): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    return Math.round(Math.min(max, Math.max(min, value)))
  }
  const stringArray = (value: unknown, max: number): string[] => {
    if (!Array.isArray(value)) return []
    const output: string[] = []
    for (const item of value) {
      const text = String(item ?? '').trim()
      if (text && !output.includes(text)) output.push(text)
      if (output.length >= max) break
    }
    return output
  }
  const unplayedOnly = Boolean(input.unplayedOnly)
  const completedOnly = !unplayedOnly && Boolean(input.completedOnly)
  return {
    unplayedOnly,
    completedOnly,
    starredOnly: Boolean(input.starredOnly),
    minDurationSec: clampNumber(input.minDurationSec, 0, 24 * 60 * 60),
    maxDurationSec: clampNumber(input.maxDurationSec, 0, 24 * 60 * 60),
    publishedWithinDays: clampNumber(input.publishedWithinDays, 1, 3650),
    folderIds: stringArray(input.folderIds, 50),
    tags: stringArray(input.tags, 30),
    podcastIds: stringArray(input.podcastIds, 200),
    limit: clampNumber(input.limit, 1, 500),
    sortBy: input.sortBy === 'duration' || input.sortBy === 'lastPlayed' ? input.sortBy : 'published',
    sortDesc: Boolean(input.sortDesc)
  }
}

function normalizePlaylist(input: unknown): Playlist {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Partial<Playlist>
  const kind: PlaylistKind = source.kind === 'manual' ? 'manual' : 'smart'
  return {
    id: String(source.id ?? ''),
    name: normalizePlaylistName(String(source.name ?? '')),
    kind,
    rules: kind === 'smart' ? sanitizePlaylistRules((source.rules ?? defaultPlaylistRules()) as PlaylistRules) : null,
    episodeIds: kind === 'manual' && Array.isArray(source.episodeIds) ? source.episodeIds.map(String) : [],
    createdAt: Number(source.createdAt ?? 0),
    sortIndex: Number(source.sortIndex ?? 0)
  }
}

function isQueueRef(value: unknown): value is QueueRef {
  return typeof value === 'object' && value !== null && typeof (value as QueueRef).episodeId === 'string'
}

function normalizeFolder(input: unknown): Folder {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Partial<Folder>
  return {
    id: String(source.id ?? ''),
    name: normalizeFolderName(String(source.name ?? '')),
    parentId: typeof source.parentId === 'string' && source.parentId ? source.parentId : null,
    sortIndex: Number(source.sortIndex ?? 0),
    collapsed: Boolean(source.collapsed),
    createdAt: Number(source.createdAt ?? 0)
  }
}

/** 分组名：去首尾空白、压缩空白、限长。 */
export function normalizeFolderName(input: string): string {
  return (input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME)
}

/** 标签：去空白、去重（大小写不敏感）、限长、限量。 */
export function normalizeTags(input: string[]): string[] {  const output: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    const value = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH)
    if (!value) continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    output.push(value)
    if (output.length >= MAX_TAGS_PER_PODCAST) break
  }
  return output
}

/** 单集是否带「需要跨取消订阅保留」的用户状态（收藏/进度/归档/下载）。 */
function hasUserState(episode: Episode): boolean {
  return Boolean(episode.starred || episode.archived || episode.progress) || episode.download.state !== 'none'
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  return typeof value === 'object' && value !== null && typeof (value as HistoryEntry).id === 'string'
}

/** 笔记正文归一化：去首尾空白、压缩连续空行、上限 5000 字。 */
export function normalizeNoteText(input: string): string {
  return (input ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000)
}

/** 笔记标签归一化：去重（大小写不敏感）、单标签 ≤ 24 字、最多 8 个。 */
export function normalizeNoteTags(input: string[]): string[] {
  const output: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    const tag = String(raw ?? '').trim().slice(0, 24)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    output.push(tag)
    if (output.length >= 8) break
  }
  return output
}

export function normalizeNote(input: unknown): Note {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Partial<Note>
  return {
    id: String(source.id ?? ''),
    episodeId: String(source.episodeId ?? ''),
    podcastId: String(source.podcastId ?? ''),
    positionSec: Math.max(0, Number(source.positionSec ?? 0)),
    text: String(source.text ?? ''),
    tags: Array.isArray(source.tags) ? source.tags.map(String) : [],
    quoteText: source.quoteText ? String(source.quoteText) : undefined,
    quoteStartSec: typeof source.quoteStartSec === 'number' ? source.quoteStartSec : undefined,
    quoteEndSec: typeof source.quoteEndSec === 'number' ? source.quoteEndSec : undefined,
    createdAt: Number(source.createdAt ?? 0),
    updatedAt: Number(source.updatedAt ?? 0)
  }
}
