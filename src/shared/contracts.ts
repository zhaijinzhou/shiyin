/**
 * 拾音（ShiYin）— 主进程与渲染进程之间的共享契约。
 *
 * 规则（见 docs/ADR-004）：
 * - 本文件不导入 electron / node 内置模块，渲染进程可直接引用。
 * - 所有跨进程调用都必须经过 {@link ShiYinApi}，渲染进程不得直接触碰文件系统。
 * - 领域对象字段一旦发布，只能新增（向后兼容），不得改名或改语义。
 */

/* ------------------------------------------------------------------ */
/* 基础类型                                                            */
/* ------------------------------------------------------------------ */

export type ThemeMode = 'system' | 'light' | 'dark' | 'oled'
export type Locale = 'zh-CN' | 'en-US'

/** 均衡器预设（REQ-04-002）。 */
export type EqPresetId = 'flat' | 'voice' | 'night' | 'podcast' | 'custom'
export type Density = 'comfortable' | 'compact'
export type SortMode = 'manual' | 'recent' | 'unplayed'
export type DownloadState = 'none' | 'queued' | 'downloading' | 'paused' | 'done' | 'error'

/** 数据模式版本；每次结构变更必须 +1 并提供迁移（ADR-005）。 */
export const SCHEMA_VERSION = 5

/** 应用稳定标识。 */
export const APP_ID = 'com.shiyin.podcast'
export const APP_NAME = '拾音'

/** 本地导入专用节目的固定 ID（REQ-05-010）。 */
export const LOCAL_IMPORT_PODCAST_ID = 'pod_local_import'

/* ------------------------------------------------------------------ */
/* 领域对象                                                            */
/* ------------------------------------------------------------------ */

/** Podcasting 2.0 能力探测结果（REQ-01-010 依赖它做过滤）。 */
export interface Podcasting2Flags {
  chapters: boolean
  transcripts: boolean
  funding: boolean
}

/**
 * 智能播放列表规则（REQ-02-010）。
 * 所有已设置的条件按 AND 组合；未设置（undefined/null/空数组）= 不限制。
 */
export interface PlaylistRules {
  /** 只包含未听完的单集。 */
  unplayedOnly: boolean
  /** 只包含已听完的单集（与 unplayedOnly 互斥，同时为 true 时结果为空）。 */
  completedOnly: boolean
  /** 只包含收藏（星标）单集。 */
  starredOnly: boolean
  /** 单集时长下限（秒），null = 不限。 */
  minDurationSec: number | null
  /** 单集时长上限（秒），null = 不限。 */
  maxDurationSec: number | null
  /** 只包含最近 N 天内发布的单集，null = 不限。 */
  publishedWithinDays: number | null
  /** 限定节目所属分组（含子分组），空数组 = 不限。 */
  folderIds: string[]
  /** 限定节目标签（命中任一即可），空数组 = 不限。 */
  tags: string[]
  /** 限定节目 ID，空数组 = 不限。 */
  podcastIds: string[]
  /** 最多返回多少集，null = 不限。 */
  limit: number | null
  /** 排序方式。 */
  sortBy: PlaylistSort
  /** 是否倒序（在 sortBy 基础上反向）。 */
  sortDesc: boolean
}

export type PlaylistSort = 'published' | 'duration' | 'lastPlayed'

export type PlaylistKind = 'smart' | 'manual'

/**
 * 播放列表（REQ-02-010 智能 / REQ-02-011 手动）。
 * - `kind === 'smart'`：只保存 `rules`，渲染时实时求值；
 * - `kind === 'manual'`：保存有序的 `episodeIds`，可跨节目混排、手动排序与导出分享。
 */
export interface Playlist {
  id: string
  name: string
  kind: PlaylistKind
  /** 仅智能播放列表有值。 */
  rules: PlaylistRules | null
  /** 仅手动播放列表有值（有序）。 */
  episodeIds: string[]
  createdAt: number
  /** 手动排序序号。 */
  sortIndex: number
}

/** 向后兼容别名（早期文档/代码使用 SmartPlaylist 名称）。 */
export type SmartPlaylist = Playlist

/** 播放列表规则默认值（全部不限制）。 */
export function defaultPlaylistRules(): PlaylistRules {
  return {
    unplayedOnly: false,
    completedOnly: false,
    starredOnly: false,
    minDurationSec: null,
    maxDurationSec: null,
    publishedWithinDays: null,
    folderIds: [],
    tags: [],
    podcastIds: [],
    limit: null,
    sortBy: 'published',
    sortDesc: true
  }
}

/**
 * 分组（文件夹，REQ-02-002）。
 * 支持多级：`parentId` 为 null 表示根分组；删除分组不会删除节目，而是移回父级/未分组。
 */
export interface Folder {
  id: string
  name: string
  parentId: string | null
  /** 手动排序序号，越小越靠前。 */
  sortIndex: number
  /** 是否在订阅库中折叠。 */
  collapsed: boolean
  createdAt: number
}

export interface Podcast {
  /** 稳定 ID：订阅时由 feedUrl 规范化后哈希得到，重新订阅不会变化。 */
  id: string
  title: string
  author: string
  /** 纯文本简介（已去除 HTML，渲染进程按纯文本显示，避免 XSS）。 */
  description: string
  imageUrl: string
  feedUrl: string
  siteUrl: string
  language: string
  categories: string[]
  explicit: boolean
  itunesId: string | null
  subscribedAt: number
  lastFetchedAt: number
  /** 最新单集发布时间，用于「按最近更新」排序。 */
  lastEpisodeAt: number
  /** 手动排序序号，越小越靠前。 */
  sortIndex: number
  /** 所属分组；null = 未分组（REQ-02-002）。 */
  folderId: string | null
  tags: string[]
  podcasting2: Podcasting2Flags
  /** 自动刷新间隔（分钟），0 表示只在手动刷新时抓取。 */
  fetchIntervalMin: number
  autoDownload: boolean
  autoDownloadLimit: number
  /** 最近一次抓取失败原因；成功刷新后清空。 */
  lastError: string | null
  /** 连续失败标记：用于「长期 404 失效检测」（REQ-02-013）。 */
  failureCount: number
  episodeCount: number
}

export interface Progress {
  positionSec: number
  /** 已知总时长；音频元数据加载前可能为 0。 */
  durationSec: number
  completed: boolean
  lastPlayedAt: number
  playCount: number
}

export interface DownloadInfo {
  state: DownloadState
  filePath: string | null
  /** 已落盘字节数，用于断点续传提示。 */
  bytes: number
  /** 总字节数，未知为 0。 */
  totalBytes: number
  error: string | null
}

export interface Episode {
  /** 稳定 ID：优先 RSS guid，其次 audioUrl 哈希。 */
  id: string
  podcastId: string
  title: string
  /** 纯文本 shownotes（已去 HTML）。 */
  description: string
  pubDate: number
  durationSec: number
  audioUrl: string
  fileSize: number
  imageUrl: string
  episodeNumber: number | null
  seasonNumber: number | null
  link: string
  chaptersUrl: string
  transcriptUrl: string
  explicit: boolean
  guid: string
  progress: Progress | null
  starred: boolean
  archived: boolean
  download: DownloadInfo
  /** 本地导入的单集（REQ-05-010）：音频文件来自用户磁盘，不属于任何 RSS。 */
  isLocalImport?: boolean
}

/**
 * 时间戳笔记（REQ-07-001 / 07-006 / 07-007）。
 * 笔记独立于单集存在：删除单集/取消订阅后笔记保留，UI 标注来源不可用。
 */
export interface Note {
  id: string
  episodeId: string
  podcastId: string
  /** 记录时播放位置（秒）。 */
  positionSec: number
  text: string
  tags: string[]
  /** 摘录自逐字稿的原文（REQ-07-002）；普通笔记为空。 */
  quoteText?: string
  /** 摘录起始/结束时间（秒），用于回跳与失效检测。 */
  quoteStartSec?: number
  quoteEndSec?: number
  createdAt: number
  updatedAt: number
}

export interface HistoryEntry {
  id: string
  episodeId: string
  podcastId: string
  startedAt: number
  listenedSec: number
}

export interface QueueRef {
  episodeId: string
  podcastId: string
}

export interface Settings {
  locale: Locale
  theme: ThemeMode
  /** 强调色（CSS 颜色值）。 */
  accent: string
  /** 字号缩放 0.8 – 1.4。 */
  fontScale: number
  density: Density
  skipBackSec: number
  skipForwardSec: number
  playbackRate: number
  /** 0 – 1，独立于系统音量（REQ-03-009）。 */
  volume: number
  muted: boolean
  downloadDir: string
  maxConcurrentDownloads: number
  autoDownloadNew: boolean
  /** 听完自动归档（REQ-02-012）。 */
  autoArchivePlayed: boolean
  /** 队列为空时自动续播同节目下一集（REQ-03-007）。 */
  autoContinueNext: boolean
  /** 播放暂停/切集时的音量淡入淡出时长（秒，0=关闭；REQ-04-004）。 */
  crossfadeSec: number
  /** 均衡器预设（REQ-04-002，仅本地/已下载音频生效）。 */
  eqPreset: EqPresetId
  /** 自定义 5 段增益 dB（preset=custom 时生效）。 */
  eqBands: number[]
  /** 下载限速（KB/s；0=不限速；REQ-05-004）。 */
  downloadSpeedLimitKbps: number
  /** 语音增强（REQ-04-003，轻量 DSP；仅本地/已下载音频生效）。 */
  voiceEnhance: boolean
  /** 跳过静音（REQ-04-001，仅本地/已下载音频生效）。 */
  skipSilence: boolean
  /** 静音判定阈值（dBFS，例如 -38）。 */
  skipSilenceThresholdDb: number
  /** 触发快进的最短静音时长（秒）。 */
  skipSilenceMinSec: number
  /** 全局默认刷新间隔（分钟），0 = 不自动刷新。 */
  refreshIntervalMin: number
  notifications: boolean
  /** 系统通知是否播放提示音（默认关闭，避免频繁嘟嘟声）。 */
  notificationSound: boolean
  /** 关闭窗口时最小化到托盘而不是退出（REQ-11-001）。 */
  closeToTray: boolean
  /** 自动备份播放库到 <userData>/backups（保留最近 7 份；维护向功能）。 */
  autoBackup: boolean
  /** 注册系统级媒体键（播放/暂停/上下集）全局快捷键（REQ-11-002）。 */
  globalShortcuts: boolean
  /** 搜索时使用的目录地区。 */
  searchCountry: 'cn' | 'us' | 'auto'
  /** 单集列表默认排序。 */
  episodeSortDesc: boolean
  /** 订阅库排序方式（REQ-02-008）。 */
  librarySort: SortMode
  /** 听完后自动删除已下载文件（REQ-05-006）。 */
  autoDeletePlayed: boolean
  /** 每个节目保留最近 N 个已下载单集，0 = 不限制（REQ-05-006）。 */
  keepLatestDownloads: number
  /** 下载目录总占用上限（MB），0 = 不限制（REQ-05-006）。 */
  maxDownloadStorageMB: number
  /** 下载计划（REQ-05-009）：仅在指定时间窗口/充电时下载。 */
  downloadScheduleEnabled: boolean
  downloadScheduleStartHour: number
  downloadScheduleEndHour: number
  downloadScheduleRequireCharging: boolean
}

/** 本地音频导入（REQ-05-010）。 */
export interface LocalImportPick {
  path: string
  name: string
  size: number
  /** 默认标题（文件名去扩展名，可在导入弹窗中修改）。 */
  title: string
}

export interface LocalImportEntry {
  path: string
  title: string
  coverUrl: string
}

export interface LocalImportResult {
  podcastId: string
  imported: number
  skipped: number
}

export interface LibraryStats {
  podcastCount: number
  episodeCount: number
  downloadedCount: number
  /** 所有单集的累计收听秒数（含已删除单集的历史）。 */
  listenedSec: number
  /** 下载目录占用字节。 */
  storageBytes: number
  /** 播放历史条数。 */
  historyCount: number
  /** 连续收听天数（按本地时区，REQ-14-001 的基础口径）。 */
  streakDays: number
}

/**
 * 字幕 / 逐字稿（REQ-06-004 点文字跳转 / REQ-06-006 字幕导入导出）。
 * 解析与格式化在 shared/transcript.ts（纯函数），主进程负责抓取/缓存/导入导出文件。
 */
export interface TranscriptResult {
  episodeId: string
  episodeTitle: string
  podcastTitle: string
  format: 'vtt' | 'srt' | 'json'
  cues: Array<{ start: number; end: number; text: string }>
  source: 'cache' | 'network' | 'import'
}

/** 痕迹清理类别（REQ-12-004）。 */
export type TraceCategory = 'history' | 'cache' | 'covers' | 'tempFiles' | 'transcripts' | 'orphanEpisodes'

export interface TraceScanItem {
  id: TraceCategory
  count: number
  bytes: number
}

export interface TraceScan {
  categories: TraceScanItem[]
}

export interface TraceClearResult {
  deleted: Array<{ id: TraceCategory; count: number; bytes: number }>
  failures: Array<{ id: TraceCategory; path: string; error: string }>
}

/** 主进程 → 渲染进程的完整状态快照。渲染进程所有视图都从它派生。 */
export interface LibrarySnapshot {
  schemaVersion: number
  podcasts: Podcast[]
  episodes: Episode[]
  folders: Folder[]
  playlists: SmartPlaylist[]
  notes: Note[]
  queue: QueueRef[]
  history: HistoryEntry[]
  settings: Settings
  stats: LibraryStats
  appVersion: string
  paths: { userData: string; downloadDir: string; libraryFile: string }
}

/* ------------------------------------------------------------------ */
/* 目录搜索（REQ-01-001 / 01-003 / 01-004）                            */
/* ------------------------------------------------------------------ */

export interface CatalogPodcast {
  itunesId: string
  title: string
  author: string
  description: string
  feedUrl: string
  imageUrl: string
  genres: string[]
  genreIds: string[]
  trackCount: number
  lastReleaseAt: number
  explicit: boolean
  country: string
  /** 命中来源（多目录聚合，REQ-01-002），如 ['itunes-cn']。 */
  sources?: string[]
}

export interface CatalogSearchQuery {
  term: string
  /** auto = 先用 cn，无结果回退 us（REQ-01-001）。 */
  country?: 'cn' | 'us' | 'auto'
  limit?: number
}

export interface CatalogGenreCounts {
  /** genreId → 目录侧估算节目数（获取失败为 null）。 */
  counts: Record<string, number | null>
  usedCountry: 'cn' | 'us'
  /** 采样上限：count 达到该值表示「至少这么多」（iTunes resultCount 受 limit 限制）。 */
  sampleLimit: number
}

export type { CatalogPersonHit, CatalogPeopleResult } from './catalog-people'

export interface CatalogPeopleQuery {
  term: string
  country?: 'cn' | 'us' | 'auto'
  limit?: number
}

export type { GeneratedChapter } from './chapters'

export interface ChaptersResult {
  chapters: import('./chapters').GeneratedChapter[]
}

/* ------------------------------------------------------------------ */
/* 音频片段导出（REQ-07-003）                                          */
/* ------------------------------------------------------------------ */

export interface ClipSaveResult {
  canceled: boolean
  path?: string
}

/* ------------------------------------------------------------------ */
/* 全文搜索（REQ-06-005）                                              */
/* ------------------------------------------------------------------ */

export type SearchHitKind = 'episode' | 'podcast' | 'note' | 'transcript'

export interface SearchHit {
  kind: SearchHitKind
  id: string
  title: string
  subtitle: string
  snippet: string
  score: number
  episodeId?: string
  podcastId?: string
  noteId?: string
  /** 字幕命中所在句子的起始秒（点击可跳转）。 */
  cueStart?: number
  /** 笔记命中位置（秒），用于打开笔记时定位。 */
  positionSec?: number
}

export interface SearchResponse {
  query: string
  hits: SearchHit[]
  counts: Record<SearchHitKind, number>
  truncated: boolean
  tookMs: number
}

/* ------------------------------------------------------------------ */
/* 本地转写（REQ-06-001/06-002，实验批）                                */
/* ------------------------------------------------------------------ */

export type AsrUnavailableReason = 'model-missing' | 'native-missing' | 'init-failed'

export interface AsrStatus {
  available: boolean
  reason?: AsrUnavailableReason
  modelDir: string
  native: boolean
  message?: string
}

export interface AsrModelStatus {
  state: 'absent' | 'partial' | 'ready'
  modelDir: string
  version: string
  totalBytes: number
  presentBytes: number
  files: Array<{ name: string; present: boolean; size: number }>
}

export interface AsrModelProgress {
  phase: 'download' | 'verify' | 'done' | 'error'
  fileIndex: number
  fileCount: number
  fileName: string
  downloadedBytes: number
  totalBytes: number
  overall: number
  speedBytesPerSec?: number
}

/* ------------------------------------------------------------------ */
/* 第三方笔记同步（REQ-07-005 / Q-007：接口预留）                       */
/* ------------------------------------------------------------------ */

export type NoteSyncProviderId = 'readwise' | 'notion' | 'obsidian'

export interface NoteSyncProviderInfo {
  id: NoteSyncProviderId
  name: string
  kind: 'cloud' | 'local'
  requiresCredentials: boolean
  available: boolean
  reason?: 'not-configured' | 'not-implemented' | 'needs-auth'
}

export interface NoteSyncPayload {
  idempotencyKey: string
  noteId: string
  episodeId: string
  episodeTitle: string
  podcastId: string
  podcastTitle: string
  text: string
  quoteText: string | null
  positionSec: number
  tags: string[]
  createdAt: number
  updatedAt: number
  sourceRef: string
}

export interface NoteSyncExportResult {
  ok: boolean
  providerId: NoteSyncProviderId
  noteCount: number
  skipped: number
  reason?: 'not-configured' | 'not-implemented' | 'needs-auth'
  message?: string
}

/* ------------------------------------------------------------------ */
/* 存储用量明细（REQ-05-007）                                          */
/* ------------------------------------------------------------------ */

export interface StorageEntry {
  episodeId: string
  podcastId: string
  episodeTitle: string
  filePath: string
  bytes: number
  exists: boolean
  lastUsedAt: number
}

export interface StorageGroup {
  podcastId: string
  title: string
  count: number
  bytes: number
  missing: number
  entries: StorageEntry[]
}

export interface StorageOrphan {
  fileName: string
  bytes: number
}

export interface StorageReport {
  downloadDir: string
  dirAccessible: boolean
  groups: StorageGroup[]
  orphans: StorageOrphan[]
  totals: {
    records: number
    files: number
    bytes: number
    missing: number
    missingBytes: number
    orphanFiles: number
    orphanBytes: number
  }
}

export interface StorageDeleteFailure {
  episodeId: string
  ok: boolean
  error?: string
  missing?: boolean
}

export interface StorageDeleteResult {
  deleted: StorageDeleteFailure[]
  failed: StorageDeleteFailure[]
  missing: StorageDeleteFailure[]
}

/* ------------------------------------------------------------------ */
/* 其他客户端迁移（REQ-02-006）                                        */
/* ------------------------------------------------------------------ */

export type MigrationFormat = 'opml' | 'json' | 'unknown'

export interface MigrationSubscription {
  title: string
  feedUrl: string
  category: string
}

export interface MigrationReport {
  format: MigrationFormat
  detectedBy: string
  subscriptions: MigrationSubscription[]
  skipped: Array<{ title: string; reason: string }>
  unknownFields: string[]
}

export interface MigrationImportResult {
  canceled: boolean
  report?: MigrationReport
  imported?: number
  skipped?: number
  failed?: Array<{ title: string; reason: string }>
  foldersCreated?: number
}

export interface CatalogSearchResult {
  /** 本次结果实际命中的目录来源（REQ-01-002）。 */
  sources?: string[]
  /** 检索失败/不可用的目录来源（单目录失败不阻塞整体）。 */
  failedSources?: string[]
  items: CatalogPodcast[]
  /** 实际使用的地区，便于界面提示「已回退到英文库」。 */
  usedCountry: 'cn' | 'us'
  total: number
}

export interface CatalogBrowseQuery {
  /** shared/genres.ts 中定义的分类 ID。 */
  genreId: string
  country?: 'cn' | 'us' | 'auto'
  limit?: number
}

/* ------------------------------------------------------------------ */
/* 订阅、刷新（REQ-01-007 / 02-001 / 02-007）                          */
/* ------------------------------------------------------------------ */

export interface SubscribeInput {
  feedUrl?: string
  itunesId?: string
}

export interface SubscribeResult {
  podcast: Podcast
  newEpisodes: number
  /** 若订阅前该 feed 已在库中（去重合并）。 */
  alreadySubscribed: boolean
}

export interface RefreshResult {
  updated: number
  newEpisodes: number
  failed: Array<{ podcastId: string; title: string; error: string }>
}

export interface FeedPreview {
  feedUrl: string
  title: string
  author: string
  description: string
  imageUrl: string
  siteUrl: string
  language: string
  explicit: boolean
  episodeCount: number
  episodes: Array<{
    title: string
    pubDate: number
    durationSec: number
    description: string
    audioUrl: string
  }>
  podcasting2: Podcasting2Flags
}

/* ------------------------------------------------------------------ */
/* 播放器 → 迷你播放器 的跨窗口状态                                     */
/* ------------------------------------------------------------------ */

/** 迷你播放器可用的控制命令（由迷你窗口发出，主窗口执行）。 */
export type PlayerCommand =
  | 'play-pause'
  | 'next'
  | 'prev'
  | 'seek-forward'
  | 'seek-back'
  | 'seek-to'
  | 'show-main'

/** 主窗口播放器广播给迷你播放器的状态（REQ-03-015）。 */
export interface PlayerBroadcast {
  hasEpisode: boolean
  episodeId: string | null
  title: string
  podcastTitle: string
  imageUrl: string
  playing: boolean
  buffering: boolean
  position: number
  duration: number
  rate: number
  muted: boolean
  error: string | null
  theme: ThemeMode
  locale: Locale
  accent: string
}

/* ------------------------------------------------------------------ */
/* 事件                                                                */
/* ------------------------------------------------------------------ */

export type AppEvent =
  | { type: 'snapshot'; snapshot: LibrarySnapshot }
  | { type: 'download-progress'; episodeId: string; received: number; total: number; state: DownloadState }
  | { type: 'toast'; level: 'info' | 'success' | 'error'; message: string }
  | { type: 'command'; command: PlayerCommand; seekTo?: number }
  | { type: 'busy'; busy: boolean; label?: string }

/* ------------------------------------------------------------------ */
/* API 契约                                                            */
/* ------------------------------------------------------------------ */

export interface ProgressSaveInput {
  episodeId: string
  positionSec: number
  durationSec: number
  /** 本次新增收听的秒数，用于统计。 */
  listenedSec?: number
}

/** 音频地址诊断结果（帮助定位源站 UA/Referer/网络/格式问题）。 */
export interface MediaProbeResult {
  ok: boolean
  /** 请求的完整 URL（便于定位 token/路径问题）。 */
  url: string
  host: string
  status: number | null
  contentType: string | null
  contentLength: number | null
  acceptRanges: string | null
  finalUrl: string | null
  referer: string | null
  /** 4xx/5xx 或 text/json 响应的正文前 300 字（用于看源站拒绝原因）。 */
  bodyPreview: string | null
  error: string | null
  /** 多组请求头依次尝试的结果（用于判断源站 WAF 接受哪组）。 */
  attempts: Array<{
    profile: string
    status: number | null
    contentType: string | null
    error: string | null
    bodyPreview: string | null
  }>
}


/** 备份文件条目（设置页“备份与恢复”）。 */
export interface BackupEntry {
  fileName: string
  size: number
  mtime: number
  kind: 'auto' | 'migration' | 'other'
  schemaVersion: number | null
}

export interface BuildInfo {
  buildTime: string
  commit: string
  tag: string
}

export interface ShiYinApi {
  readonly platform: 'win32' | 'darwin' | 'linux'
  getSnapshot(): Promise<LibrarySnapshot>
  catalog: {
    search(query: CatalogSearchQuery): Promise<CatalogSearchResult>
    browse(query: CatalogBrowseQuery): Promise<CatalogSearchResult>
    lookup(itunesId: string): Promise<CatalogPodcast | null>
    /** 分类节目数量（目录侧估算，缓存 6h；REQ-01-003）。 */
    genreCounts(input: { country: 'cn' | 'us' | 'auto' }): Promise<CatalogGenreCounts>
    /** 按嘉宾/人名搜索：目录单集索引匹配后聚合到节目（REQ-01-006）。 */
    searchPeople(query: CatalogPeopleQuery): Promise<import('./catalog-people').CatalogPeopleResult>
  }
  feed: {
    preview(feedUrl: string): Promise<FeedPreview>
    /** 从节目主页/任意链接发现 feed 地址（REQ-01-007）。 */
    discover(input: string): Promise<{ feedUrl: string; title: string }>
    subscribe(input: SubscribeInput): Promise<SubscribeResult>
    refresh(podcastId?: string): Promise<RefreshResult>
  }
  subscriptions: {
    remove(input: { podcastId: string; keepFiles: boolean }): Promise<void>
    reorder(input: { podcastIds: string[] }): Promise<void>
    /** 分组内手动排序（KI-010）。 */
    reorderInFolder(input: { folderId: string | null; podcastIds: string[] }): Promise<void>
    setSort(mode: SortMode): Promise<void>
    update(input: { podcastId: string; patch: Partial<Podcast> }): Promise<void>
    setStarred(input: { episodeId: string; starred: boolean }): Promise<void>
    setArchived(input: { episodeId: string; archived: boolean }): Promise<void>
    /** 批量归档已听完单集（REQ-02-012 AC-4）：逐项报告成功/失败。 */
    archivePlayed(input: { podcastId?: string }): Promise<{ archived: number; failed: Array<{ episodeId: string; error: string }> }>
    markPlayed(input: { episodeId: string; played: boolean }): Promise<void>
  }
  /** 分组（REQ-02-002）。 */
  folders: {
    create(input: { name: string; parentId: string | null }): Promise<Folder>
    rename(input: { folderId: string; name: string }): Promise<void>
    remove(input: { folderId: string }): Promise<void>
    toggleCollapsed(input: { folderId: string; collapsed: boolean }): Promise<void>
    move(input: { folderId: string; parentId: string | null; toIndex?: number }): Promise<void>
    assign(input: { podcastId: string; folderId: string | null }): Promise<void>
  }
  /** 标签（REQ-02-003）。 */
  tags: {
    set(input: { podcastId: string; tags: string[] }): Promise<void>
  }
  /** 智能播放列表（REQ-02-010）。 */
  playlists: {
    create(input: {
      name: string
      kind?: PlaylistKind
      rules?: PlaylistRules
      episodeIds?: string[]
    }): Promise<Playlist>
    update(input: { playlistId: string; name?: string; rules?: PlaylistRules; episodeIds?: string[] }): Promise<void>
    remove(input: { playlistId: string }): Promise<void>
    /** 手动播放列表：追加单集（自动去重）。 */
    addEpisodes(input: { playlistId: string; episodeIds: string[] }): Promise<number>
    removeEpisode(input: { playlistId: string; episodeId: string }): Promise<void>
    /** 手动播放列表：按给定顺序重排。 */
    reorder(input: { playlistId: string; episodeIds: string[] }): Promise<void>
    /** 导出为 M3U 文件（可分享给其他播放器）。 */
    exportM3u(input: { playlistId: string }): Promise<{ canceled: boolean; path?: string; count: number }>
    /** 复制分享文本（Markdown 列表）到剪贴板。 */
    copyShareText(input: { playlistId: string }): Promise<number>
  }
  /** 时间戳笔记（REQ-07-001 / 07-004 / 07-006 / 07-007）。 */
  notes: {
    create(input: {
      episodeId: string
      positionSec: number
      text: string
      tags?: string[]
      quoteText?: string
      quoteStartSec?: number
      quoteEndSec?: number
    }): Promise<Note>
    update(input: { noteId: string; text?: string; tags?: string[]; positionSec?: number }): Promise<void>
    remove(input: { noteId: string }): Promise<void>
    /** 导出 Markdown（episodeId 缺省导出全部笔记）。 */
    exportMarkdown(input: { episodeId?: string }): Promise<{ canceled: boolean; path?: string; count: number }>
    /** 导出到 Obsidian 文件夹（每单集一个 Markdown，REQ-07-004）。 */
    exportObsidian(input: { episodeId?: string }): Promise<{ canceled: boolean; path?: string; count: number; failed: number }>
    /** 生成分享卡片图片（SVG，REQ-07-008）。 */
    exportCard(input: { noteId: string; theme?: 'dark' | 'light' }): Promise<{ canceled: boolean; path?: string }>
  }
  /** 自动章节（REQ-06-008）：从字幕启发式生成/读取。 */
  chapters: {
    get(input: { episodeId: string }): Promise<ChaptersResult>
    generate(input: { episodeId: string }): Promise<ChaptersResult>
  }
  /** 音频片段导出（REQ-07-003）：渲染进程编码 WAV 后由主进程保存。 */
  clips: {
    save(input: { data: Uint8Array; suggestedName: string }): Promise<ClipSaveResult>
  }
  /** 全文搜索（REQ-06-005）：本地检索节目/单集/笔记/字幕，不联网。 */
  search: {
    query(input: { query: string; limitPerKind?: number }): Promise<SearchResponse>
  }
  /** 本地转写（REQ-06-001/06-002，实验批）：模型/原生可用性。 */
  asr: {
    status(): Promise<AsrStatus>
    /** 开始本地转写会话（仅已下载/本地音频）。 */
    start(input: { episodeId: string }): Promise<{ sessionId: string; modelDir: string }>
    /** 推送 16kHz 单声道 PCM 分块（Float32Array）。 */
    push(input: { sessionId: string; samples: Float32Array }): Promise<{ segments: number; durationSec: number }>
    /** 结束并写入字幕缓存。 */
    finish(input: { sessionId: string }): Promise<{ cues: number; segments: number; durationSec: number; saved: boolean }>
    cancel(input: { sessionId: string }): Promise<void>
    /** 首次使用下载语音模型（Q-018/D-076）：约 240MB，SHA256 校验。 */
    modelStatus(): Promise<AsrModelStatus>
    downloadModel(): Promise<{ ok: boolean; reason?: string; message?: string }>
    cancelModelDownload(): Promise<void>
    /** 订阅模型下载进度（返回取消订阅函数）。 */
    onModelProgress(listener: (event: AsrModelProgress) => void): () => void
  }
  /** 第三方笔记同步（REQ-07-005，接口预留）：当前不联网、不存凭据。 */
  noteSync: {
    providers(): Promise<NoteSyncProviderInfo[]>
    export(input: { providerId: NoteSyncProviderId }): Promise<NoteSyncExportResult>
  }
  /** 封面缓存（REQ-05-011）：解析为本地缓存 URL，失败返回 null。 */
  covers: {
    resolve(input: { url: string }): Promise<string | null>
  }
  /** 痕迹清理（REQ-12-004）：扫描可清理类别与占用，勾选后执行。 */
  traces: {
    scan(): Promise<TraceScan>
    clear(input: { categories: TraceCategory[] }): Promise<TraceClearResult>
  }
  /** 本地音频导入（REQ-05-010）。 */  localImport: {
    /** 选择本地音频文件（多选），返回待导入清单。 */
    pick(): Promise<LocalImportPick[]>
    /** 复制文件入库并创建单集。 */
    commit(input: { entries: LocalImportEntry[] }): Promise<LocalImportResult>
  }
  /** 字幕 / 逐字稿（REQ-06-004 / 06-006）。 */
  transcripts: {
    load(input: { episodeId: string }): Promise<TranscriptResult>
    /** 从本地文件导入字幕（VTT/SRT/JSON），覆盖缓存。 */
    import(input: { episodeId: string }): Promise<{ canceled: boolean; count: number }>
    /** 导出当前字幕为指定格式文件。 */
    export(input: {
      episodeId: string
      format: 'vtt' | 'srt' | 'json'
    }): Promise<{ canceled: boolean; path?: string; count: number }>
  }
  progress: {
    save(input: ProgressSaveInput): Promise<void>
    clear(input: { episodeId: string }): Promise<void>
  }
  queue: {
    set(episodeIds: string[]): Promise<void>
    add(input: { episodeIds: string[]; position?: 'next' | 'end' }): Promise<void>
    remove(input: { episodeId: string }): Promise<void>
    move(input: { episodeId: string; toIndex: number }): Promise<void>
    clear(): Promise<void>
  }
  download: {
    start(input: { episodeIds: string[] }): Promise<void>
    cancel(input: { episodeId: string }): Promise<void>
    remove(input: { episodeId: string }): Promise<void>
    openFolder(input: { episodeId: string }): Promise<void>
    pickDirectory(): Promise<string | null>
    /** 存储用量明细（REQ-05-007）：按节目分组 + 磁盘扫描 + 孤儿检测。 */
    storageReport(): Promise<StorageReport>
    /** 删除选中单集文件；失败项保留记录并报告（AC-2）。 */
    deleteFiles(input: { episodeIds: string[] }): Promise<StorageDeleteResult>
    /** 删除孤儿文件（仅限下载目录内、未被任何记录引用）。 */
    deleteOrphans(input: { fileNames: string[] }): Promise<{ deleted: string[]; failed: Array<{ fileName: string; error: string }> }>
    /** 暂停全部下载（仅停止写入，保留 .part 供恢复续传）。 */
    pause(): Promise<void>
    /** 恢复全部下载（从已有字节继续）。 */
    resume(): Promise<void>
    status(): Promise<{
      paused: boolean
      active: number
      pending: number
      /** 下载计划状态（未启用时 enabled=false）。 */
      schedule: { enabled: boolean; allowed: boolean; reason: string }
    }>
  }
  history: {
    clear(): Promise<void>
    remove(input: { entryId: string }): Promise<void>
  }
  settings: {
    update(patch: Partial<Settings>): Promise<Settings>
    reset(): Promise<Settings>
  }
  data: {
    exportOpml(): Promise<{ canceled: boolean; path?: string }>
    importOpml(): Promise<{
      canceled: boolean
      imported: number
      /** 已订阅或重复而被跳过的条目数（REQ-02-013）。 */
      skipped: number
      failed: Array<{ title: string; reason: string }>
      /** 导入时新建的分组数（REQ-02-002）。 */
      foldersCreated?: number
    }>
    exportLibrary(): Promise<{ canceled: boolean; path?: string }>
    /** 进度 JSON 导出（REQ-12-003 / D-055）：只含进度/历史，来源缺失标注。 */
    /** 从其他客户端导入（REQ-02-006）：文件选择 + 格式识别 + 逐项映射报告。 */
    migrateImport(): Promise<MigrationImportResult>
    exportProgress(input: { podcastId?: string | null }): Promise<{
      canceled: boolean
      path?: string
      episodeCount?: number
      skipped?: number
    }>
    clearTraces(input: { history: boolean; caches: boolean; downloads?: boolean }): Promise<void>
  }
  /** 诊断信息导出（支持/交接用）。 */
  diagnostics: {
    export(): Promise<{ canceled: boolean; path?: string }>
    /** 生成简短诊断摘要并复制到剪贴板（返回摘要文本）。 */
    copySummary(): Promise<string>
  }
  /** 备份管理与恢复（自动备份配套）。 */
  backups: {
    list(): Promise<BackupEntry[]>
    restore(input: { fileName: string }): Promise<{ ok: boolean; safetyBackup: string }>
    openFolder(): Promise<void>
  }
  app: {
    version(): Promise<string>
    buildInfo(): Promise<BuildInfo>
    copyText(text: string): Promise<void>
    openExternal(url: string): Promise<void>
    revealPath(path: string): Promise<void>
  }
  /** 音频地址诊断（定位源站 UA/Referer/网络/格式问题）。 */
  media: {
    probe(url: string): Promise<MediaProbeResult>
  }
  /** 无边框窗口的自定义标题栏控制。 */
  window: {
    minimize(): void
    toggleMaximize(): Promise<boolean>
    close(): void
    isMaximized(): Promise<boolean>
  }
  /** 主窗口播放器向主进程广播状态（供迷你播放器订阅）。 */
  player: {
    publish(state: PlayerBroadcast): void
    getLast(): Promise<PlayerBroadcast | null>
    onBroadcast(listener: (state: PlayerBroadcast) => void): () => void
    /** 迷你窗口发送控制命令（主进程转发给主窗口执行）。 */
    command(command: PlayerCommand, seekTo?: number): void
  }
  /** 迷你播放器窗口控制。 */
  mini: {
    toggle(): Promise<boolean>
    isOpen(): Promise<boolean>
    showMain(): void
    close(): void
  }
  onSnapshot(listener: (snapshot: LibrarySnapshot) => void): () => void
  onEvent(listener: (event: AppEvent) => void): () => void
}

/** IPC 通道名。主进程与 preload 必须引用同一份常量，避免字符串漂移。 */
export const IPC = {
  getSnapshot: 'shiyin:snapshot:get',
  snapshotPush: 'shiyin:snapshot:push',
  eventPush: 'shiyin:event:push',
  catalogSearch: 'shiyin:catalog:search',
  catalogBrowse: 'shiyin:catalog:browse',
  catalogLookup: 'shiyin:catalog:lookup',
  catalogGenreCounts: 'shiyin:catalog:genre-counts',
  feedPreview: 'shiyin:feed:preview',
  feedDiscover: 'shiyin:feed:discover',
  feedSubscribe: 'shiyin:feed:subscribe',
  feedRefresh: 'shiyin:feed:refresh',
  unsubscribe: 'shiyin:sub:remove',
  reorder: 'shiyin:sub:reorder',
  reorderInFolder: 'shiyin:sub:reorder-folder',
  setSort: 'shiyin:sub:set-sort',
  podcastUpdate: 'shiyin:sub:update',
  folderCreate: 'shiyin:folder:create',
  folderRename: 'shiyin:folder:rename',
  folderRemove: 'shiyin:folder:remove',
  folderToggle: 'shiyin:folder:toggle',
  folderMove: 'shiyin:folder:move',
  folderAssign: 'shiyin:folder:assign',
  tagsSet: 'shiyin:tag:set',
  playlistCreate: 'shiyin:playlist:create',
  playlistUpdate: 'shiyin:playlist:update',
  playlistRemove: 'shiyin:playlist:remove',
  playlistAddEpisodes: 'shiyin:playlist:add-episodes',
  playlistRemoveEpisode: 'shiyin:playlist:remove-episode',
  playlistReorder: 'shiyin:playlist:reorder',
  localImportPick: 'shiyin:local-import:pick',
  localImportCommit: 'shiyin:local-import:commit',
  notesCreate: 'shiyin:notes:create',
  notesUpdate: 'shiyin:notes:update',
  notesRemove: 'shiyin:notes:remove',
  notesExportMarkdown: 'shiyin:notes:export-markdown',
  notesExportObsidian: 'shiyin:notes:export-obsidian',
  notesExportCard: 'shiyin:notes:export-card',
  coversResolve: 'shiyin:covers:resolve',
  noteSyncProviders: 'shiyin:note-sync:providers',
  asrStatus: 'shiyin:asr:status',
  searchQuery: 'shiyin:search:query',
  clipSave: 'shiyin:clip:save',
  chaptersGet: 'shiyin:chapters:get',
  chaptersGenerate: 'shiyin:chapters:generate',
  catalogSearchPeople: 'shiyin:catalog:search-people',
  asrStart: 'shiyin:asr:start',
  asrPush: 'shiyin:asr:push',
  asrFinish: 'shiyin:asr:finish',
  asrCancel: 'shiyin:asr:cancel',
  asrModelStatus: 'shiyin:asr:model-status',
  asrModelDownload: 'shiyin:asr:model-download',
  asrModelCancel: 'shiyin:asr:model-cancel',
  asrModelProgress: 'shiyin:asr:model-progress',
  noteSyncExport: 'shiyin:note-sync:export',
  tracesScan: 'shiyin:traces:scan',
  tracesClear: 'shiyin:traces:clear',
  playlistExportM3u: 'shiyin:playlist:export-m3u',
  playlistCopyText: 'shiyin:playlist:copy-text',
  transcriptLoad: 'shiyin:transcript:load',
  transcriptImport: 'shiyin:transcript:import',
  transcriptExport: 'shiyin:transcript:export',
  setStarred: 'shiyin:ep:star',
  setArchived: 'shiyin:ep:archive',
  archivePlayed: 'shiyin:ep:archive-played',
  markPlayed: 'shiyin:ep:played',
  progressSave: 'shiyin:progress:save',
  progressClear: 'shiyin:progress:clear',
  queueSet: 'shiyin:queue:set',
  queueAdd: 'shiyin:queue:add',
  queueRemove: 'shiyin:queue:remove',
  queueMove: 'shiyin:queue:move',
  queueClear: 'shiyin:queue:clear',
  downloadStart: 'shiyin:download:start',
  downloadPause: 'shiyin:download:pause',
  downloadResume: 'shiyin:download:resume',
  downloadStatus: 'shiyin:download:status',
  downloadCancel: 'shiyin:download:cancel',
  downloadRemove: 'shiyin:download:remove',
  downloadStorageReport: 'shiyin:download:storage-report',
  downloadDeleteFiles: 'shiyin:download:delete-files',
  downloadDeleteOrphans: 'shiyin:download:delete-orphans',
  downloadReveal: 'shiyin:download:reveal',
  downloadPickDir: 'shiyin:download:pick-dir',
  historyClear: 'shiyin:history:clear',
  historyRemove: 'shiyin:history:remove',
  settingsUpdate: 'shiyin:settings:update',
  settingsReset: 'shiyin:settings:reset',
  exportOpml: 'shiyin:data:export-opml',
  importOpml: 'shiyin:data:import-opml',
  exportLibrary: 'shiyin:data:export-library',
  exportProgress: 'shiyin:data:export-progress',
  migrateImport: 'shiyin:data:migrate-import',
  clearTraces: 'shiyin:data:clear-traces',
  appVersion: 'shiyin:app:version',
  openExternal: 'shiyin:app:open-external',
  mediaProbe: 'shiyin:media:probe',
  diagnosticsExport: 'shiyin:diagnostics:export',
  diagnosticsCopySummary: 'shiyin:diagnostics:copy-summary',
  backupsList: 'shiyin:backups:list',
  backupsRestore: 'shiyin:backups:restore',
  backupsOpenFolder: 'shiyin:backups:open-folder',
  appCopyText: 'shiyin:app:copy-text',
  appBuildInfo: 'shiyin:app:build-info',
  revealPath: 'shiyin:app:reveal',
  winMinimize: 'shiyin:win:minimize',
  winToggleMaximize: 'shiyin:win:toggle-maximize',
  winClose: 'shiyin:win:close',
  winIsMaximized: 'shiyin:win:is-maximized',
  playerPublish: 'shiyin:player:publish',
  playerPush: 'shiyin:player:push',
  playerGetLast: 'shiyin:player:last',
  miniToggle: 'shiyin:mini:toggle',
  miniShowMain: 'shiyin:mini:show-main',
  miniClose: 'shiyin:mini:close',
  miniIsOpen: 'shiyin:mini:is-open',
  miniCommand: 'shiyin:mini:command'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
