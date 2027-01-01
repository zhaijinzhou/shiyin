import type {
  FeedPreview,
  Podcast,
  RefreshResult,
  SubscribeInput,
  SubscribeResult
} from '@shared/contracts'
import { AppError } from '../lib/errors'
import { mapWithConcurrency } from '../lib/async'
import { podcastIdForFeed } from '../lib/id'
import type { ItunesCatalog } from '../catalog/itunes'
import type { LibraryStore } from '../store/library-store'
import { buildOpml, parseOpml } from './opml'
import { extractItunesId, loadFeedConditional, resolveFeed } from './discover'
import { buildMigrationOpml, type MigrationParseReport } from './migration'
import type { FeedConditionalCache } from './conditional-cache'
import type { ParsedFeed } from './rss'
import { toEpisode } from './mapper'

/**
 * 订阅与刷新服务（REQ-01-007 / 02-001 / 02-007）。
 *
 * 职责边界：
 * - 网络抓取 + 解析（discover.ts / rss.ts）
 * - 领域对象构建、ID 生成、去重合并、失败计数（本文件）
 * - 持久化只调用 LibraryStore，不直接读写文件
 */

export interface FeedServiceDeps {
  store: LibraryStore
  catalog: ItunesCatalog
  now?: () => number
  /** 新单集回调：用于系统通知与自动下载。 */
  onNewEpisodes?: (podcast: Podcast, episodes: string[]) => void
  /** 刷新失败回调（连续失败时提示用户）。 */
  onFeedFailure?: (podcast: Podcast, error: string) => void
  /** 条件请求缓存（ETag/Last-Modified，REQ-02-007）；缺省时退化为普通刷新。 */
  conditionalCache?: FeedConditionalCache
}

const REFRESH_CONCURRENCY = 4
const BAD_FEED_FAILURE_THRESHOLD = 3

export class FeedService {
  private readonly store: LibraryStore
  private readonly catalog: ItunesCatalog
  private readonly now: () => number
  private readonly onNewEpisodes?: (podcast: Podcast, episodeIds: string[]) => void
  private readonly onFeedFailure?: (podcast: Podcast, error: string) => void
  private readonly conditionalCache?: FeedConditionalCache
  /** 同一节目的在途刷新单飞表（KI-034），避免定时刷新与手动刷新并发重复拉取。 */
  private readonly inFlightRefreshes = new Map<string, Promise<{ newEpisodes: number }>>()

  constructor(deps: FeedServiceDeps) {
    this.store = deps.store
    this.catalog = deps.catalog
    this.now = deps.now ?? (() => Date.now())
    this.onNewEpisodes = deps.onNewEpisodes
    this.onFeedFailure = deps.onFeedFailure
    this.conditionalCache = deps.conditionalCache
  }

  async preview(feedUrlInput: string): Promise<FeedPreview> {
    const resolved = await resolveFeed(feedUrlInput, { now: this.now() })
    return {
      feedUrl: resolved.feedUrl,
      title: resolved.parsed.title,
      author: resolved.parsed.author,
      description: resolved.parsed.description,
      imageUrl: resolved.parsed.imageUrl,
      siteUrl: resolved.parsed.siteUrl,
      language: resolved.parsed.language,
      explicit: resolved.parsed.explicit,
      episodeCount: resolved.parsed.episodes.length,
      episodes: resolved.parsed.episodes.slice(0, 5).map((episode) => ({
        title: episode.title,
        pubDate: episode.pubDate,
        durationSec: episode.durationSec,
        description: episode.descriptionText,
        audioUrl: episode.audioUrl
      })),
      podcasting2: resolved.parsed.podcasting2
    }
  }

  async discover(input: string): Promise<{ feedUrl: string; title: string }> {
    const resolved = await resolveFeed(input, { now: this.now() })
    return { feedUrl: resolved.feedUrl, title: resolved.parsed.title }
  }

  async subscribe(input: SubscribeInput): Promise<SubscribeResult> {
    const itunesId = input.itunesId?.trim() || (input.feedUrl ? extractItunesId(input.feedUrl) : null)
    let feedUrl = input.feedUrl?.trim() ?? ''

    if (!feedUrl && itunesId) {
      feedUrl = await this.catalog.resolveFeedUrl(itunesId)
    }
    if (!feedUrl) throw new AppError('invalidUrl')

    const resolved = await resolveFeed(feedUrl, { now: this.now() })
    const effectiveFeedUrl = resolved.feedUrl || feedUrl
    const podcastId = podcastIdForFeed(effectiveFeedUrl)

    const existing = this.store.getPodcast(podcastId) ?? this.store.findPodcastByFeed(effectiveFeedUrl)
    const catalogEntry = itunesId ? await this.catalog.lookup(itunesId).catch(() => null) : null
    const podcast = this.buildPodcast({
      podcastId,
      parsed: resolved.parsed,
      feedUrl: effectiveFeedUrl,
      itunesId: itunesId ?? null,
      catalogCover: catalogEntry?.imageUrl ?? ''
    })

    if (existing) {
      this.store.updatePodcast(existing.id, {
        lastFetchedAt: podcast.lastFetchedAt,
        lastError: null,
        failureCount: 0
      })
      const { added } = this.mergeFreshEpisodes(existing.id, resolved.parsed)
      this.store.flushNow()
      return { podcast: this.store.getPodcast(existing.id) ?? existing, newEpisodes: added, alreadySubscribed: true }
    }

    this.store.addPodcast(podcast)
    const { added, episodeIds } = this.mergeFreshEpisodes(podcast.id, resolved.parsed)
    this.store.flushNow()
    if (added > 0) this.onNewEpisodes?.(podcast, episodeIds)
    return { podcast, newEpisodes: added, alreadySubscribed: false }
  }

  /** 刷新全部订阅；podcastId 存在时只刷新该节目。 */
  async refresh(podcastId?: string): Promise<RefreshResult> {
    const targets = podcastId
      ? this.store.getPodcasts().filter((podcast) => podcast.id === podcastId)
      : this.store.getPodcasts()
    if (targets.length === 0) return { updated: 0, newEpisodes: 0, failed: [] }

    const outcomes = await mapWithConcurrency(targets, REFRESH_CONCURRENCY, async (podcast) => {
      try {
        const result = await this.refreshOne(podcast)
        return { ok: true as const, podcast, newEpisodes: result.newEpisodes }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.recordFailure(podcast, message)
        return { ok: false as const, podcast, error: message }
      }
    })

    const failed = outcomes
      .filter((outcome): outcome is { ok: false; podcast: Podcast; error: string } => !outcome.ok)
      .map((outcome) => ({ podcastId: outcome.podcast.id, title: outcome.podcast.title, error: outcome.error }))
    const updated = outcomes.filter((outcome) => outcome.ok).length
    const newEpisodes = outcomes.reduce((sum, outcome) => sum + (outcome.ok ? outcome.newEpisodes : 0), 0)
    this.store.flushNow()
    return { updated, newEpisodes, failed }
  }

  /** 只刷新超过间隔的节目（供后台定时器使用）。 */
  async refreshStale(intervalMin: number): Promise<RefreshResult> {
    const now = this.now()
    const targets = this.store.getPodcasts()
    if (targets.length === 0) return { updated: 0, newEpisodes: 0, failed: [] }
    const stale = targets.filter((podcast) => {
      const interval = podcast.fetchIntervalMin > 0 ? podcast.fetchIntervalMin : intervalMin
      if (interval <= 0) return false
      // 连续失败退避（AC-2）：3 次起每次间隔按 10min × failureCount 延长（上限 60min）
      if (podcast.failureCount >= BAD_FEED_FAILURE_THRESHOLD) {
        const backoffMs = Math.min(podcast.failureCount, 6) * 10 * 60 * 1000
        if (now - podcast.lastFetchedAt < backoffMs) return false
      }
      return now - podcast.lastFetchedAt >= interval * 60 * 1000
    })
    if (stale.length === 0) return { updated: 0, newEpisodes: 0, failed: [] }
    const outcomes = await mapWithConcurrency(stale, REFRESH_CONCURRENCY, async (podcast) => {
      try {
        const result = await this.refreshOne(podcast)
        return { ok: true as const, newEpisodes: result.newEpisodes }
      } catch (error) {
        this.recordFailure(podcast, error instanceof Error ? error.message : String(error))
        return { ok: false as const }
      }
    })
    this.store.flushNow()
    return {
      updated: outcomes.filter((outcome) => outcome.ok).length,
      newEpisodes: outcomes.reduce((sum, outcome) => sum + (outcome.ok ? outcome.newEpisodes : 0), 0),
      failed: []
    }
  }

  private refreshOne(podcast: Podcast): Promise<{ newEpisodes: number }> {
    const existing = this.inFlightRefreshes.get(podcast.id)
    if (existing) return existing
    const task = this.executeRefreshOne(podcast).finally(() => {
      this.inFlightRefreshes.delete(podcast.id)
    })
    this.inFlightRefreshes.set(podcast.id, task)
    return task
  }

  private async executeRefreshOne(podcast: Podcast): Promise<{ newEpisodes: number }> {
    const now = this.now()
    const validators = this.conditionalCache?.get(podcast.feedUrl) ?? null
    const loaded = await loadFeedConditional(podcast.feedUrl, {
      now,
      etag: validators?.etag ?? null,
      lastModified: validators?.lastModified ?? null
    })
    if (this.conditionalCache) {
      this.conditionalCache.set(podcast.feedUrl, {
        etag: loaded.etag,
        lastModified: loaded.lastModified,
        now
      })
    }
    if (loaded.notModified || !loaded.parsed) {
      // 304：内容未变化，只更新时间戳，不重复解析/插入（AC-3）
      this.store.updatePodcast(podcast.id, { lastFetchedAt: now, lastError: null, failureCount: 0 })
      this.store.flushNow()
      return { newEpisodes: 0 }
    }
    const parsed = loaded.parsed
    this.store.updatePodcast(podcast.id, {
      title: parsed.title || podcast.title,
      author: parsed.author || podcast.author,
      description: parsed.description || podcast.description,
      imageUrl: parsed.imageUrl || podcast.imageUrl,
      siteUrl: parsed.siteUrl || podcast.siteUrl,
      language: parsed.language || podcast.language,
      categories: parsed.categories.length > 0 ? parsed.categories : podcast.categories,
      explicit: parsed.explicit,
      podcasting2: parsed.podcasting2,
      lastFetchedAt: now,
      lastError: null,
      failureCount: 0
    })
    const { added, episodeIds } = this.mergeFreshEpisodes(podcast.id, parsed)
    const updatedPodcast = this.store.getPodcast(podcast.id)
    if (added > 0 && updatedPodcast) this.onNewEpisodes?.(updatedPodcast, episodeIds)
    return { newEpisodes: added }
  }

  private mergeFreshEpisodes(podcastId: string, parsed: ParsedFeed): { added: number; episodeIds: string[] } {
    const now = this.now()
    const episodes = parsed.episodes.map((episode) => toEpisode(podcastId, episode, now))
    const { added, addedEpisodes } = this.store.mergeEpisodes(podcastId, episodes)
    this.store.updatePodcast(podcastId, {
      episodeCount: this.store.getEpisodesOf(podcastId).length,
      podcasting2: parsed.podcasting2
    })
    return { added, episodeIds: addedEpisodes.map((episode) => episode.id) }
  }

  private recordFailure(podcast: Podcast, message: string): void {
    const failureCount = podcast.failureCount + 1
    this.store.updatePodcast(podcast.id, {
      lastError: message,
      failureCount,
      // 记录最后一次尝试时间：连续失败后的退避依赖它
      lastFetchedAt: this.now()
    })
    if (failureCount === BAD_FEED_FAILURE_THRESHOLD) {
      const current = this.store.getPodcast(podcast.id)
      if (current) this.onFeedFailure?.(current, message)
    }
  }

  private buildPodcast(input: {
    podcastId: string
    parsed: ParsedFeed
    feedUrl: string
    itunesId: string | null
    catalogCover: string
  }): Podcast {
    const now = this.now()
    const { parsed } = input
    const settings = this.store.getSettings()
    return {
      id: input.podcastId,
      title: parsed.title,
      author: parsed.author,
      description: parsed.description,
      imageUrl: parsed.imageUrl || input.catalogCover,
      feedUrl: input.feedUrl,
      siteUrl: parsed.siteUrl,
      language: parsed.language,
      categories: parsed.categories,
      explicit: parsed.explicit,
      itunesId: input.itunesId,
      subscribedAt: now,
      lastFetchedAt: now,
      lastEpisodeAt: parsed.episodes.reduce((max, episode) => Math.max(max, episode.pubDate), 0),
      sortIndex: 0,
      folderId: null,
      tags: [],
      podcasting2: parsed.podcasting2,
      fetchIntervalMin: 0,
      // 全局「自动下载新单集」作为新订阅的默认值（REQ-05-003，可被节目级设置覆盖）
      autoDownload: settings.autoDownloadNew,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: parsed.episodes.length
    }
  }

  /* -------------------------------------------------------------- */
  /* OPML                                                            */
  /* -------------------------------------------------------------- */

  exportOpml(): string {
    return buildOpml(
      {
        podcasts: this.store.getPodcasts().map((podcast) => ({
          title: podcast.title,
          feedUrl: podcast.feedUrl,
          siteUrl: podcast.siteUrl,
          itunesId: podcast.itunesId,
          folderId: podcast.folderId
        })),
        folders: this.store.getFolders().map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          sortIndex: folder.sortIndex
        }))
      },
      { createdAt: this.now() }
    )
  }

  /**
   * 其他客户端迁移（REQ-02-006）：把解析报告中的订阅转成 OPML 复用导入管线；
   * 返回导入统计 + 原始映射报告（未识别条目在 report.skipped 中，不写入数据）。
   */
  async importMigration(report: MigrationParseReport): Promise<{
    imported: number
    skipped: number
    failed: Array<{ title: string; reason: string }>
    foldersCreated: number
  }> {
    if (report.subscriptions.length === 0) {
      return { imported: 0, skipped: 0, failed: [], foldersCreated: 0 }
    }
    return this.importOpml(buildMigrationOpml(report.subscriptions))
  }

  async importOpml(xml: string): Promise<{
    imported: number
    skipped: number
    failed: Array<{ title: string; reason: string }>
    foldersCreated: number
  }> {
    const parsed = parseOpml(xml)
    if (parsed.entries.length === 0) throw new AppError('invalidFeed', 'OPML 中没有可导入的订阅')
    // 已订阅集合 + 本次导入过程中新订阅的集合：同一 OPML 内的重复条目也只导一次
    const seen = new Set(this.store.getPodcasts().map((podcast) => podcast.feedUrl))
    let imported = 0
    let skipped = 0
    let foldersCreated = 0
    const failed: Array<{ title: string; reason: string }> = []

    /** 按路径逐级创建/查找分组，返回最深一级的 id。 */
    const ensureFolderPath = (names: string[]): string | null => {
      let parentId: string | null = null
      for (const name of names) {
        const found = this.store.getFolders().find((folder) => folder.parentId === parentId && folder.name === name)
        if (found) {
          parentId = found.id
          continue
        }
        try {
          const created = this.store.addFolder({ name, parentId })
          parentId = created.id
          foldersCreated += 1
        } catch {
          // 超出深度上限时退回上一级，不阻断导入
          break
        }
      }
      return parentId
    }

    // 先建目录，避免每个订阅重复创建
    const categoryFolders = new Map<string, string | null>()
    for (const path of parsed.categories) {
      const key = path.join('/')
      if (!categoryFolders.has(key)) categoryFolders.set(key, ensureFolderPath(path))
    }

    await mapWithConcurrency(parsed.entries, 3, async (entry) => {
      let subscribedId: string | null = null
      if (seen.has(entry.feedUrl)) {
        skipped += 1
        return
      }
      // 先占位，避免并发/重复条目重复订阅
      seen.add(entry.feedUrl)
      try {
        const result = await this.subscribe({ feedUrl: entry.feedUrl })
        imported += 1
        subscribedId = result.podcast.id
      } catch (error) {
        failed.push({ title: entry.title || entry.feedUrl, reason: error instanceof Error ? error.message : String(error) })
      }
      if (subscribedId && entry.category) {
        const folderId = categoryFolders.get(entry.category) ?? ensureFolderPath(entry.category.split('/'))
        if (folderId) this.store.assignPodcastFolder(subscribedId, folderId)
      }
    })
    this.store.flushNow()
    return { imported, skipped, failed, foldersCreated }
  }
}
