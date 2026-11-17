import type {
  Episode,
  Note,
  NoteSyncExportResult,
  NoteSyncPayload,
  NoteSyncProviderId,
  NoteSyncProviderInfo,
  Podcast
} from './contracts'

/**
 * 第三方笔记同步（REQ-07-005 / Q-007）——**接口预留阶段**。
 *
 * 产品负责人决策：先留好接口与结构，便于后续升级；当前**不接网络、不存凭据**。
 * 因此本模块只定义：
 * - provider 清单与能力边界（云端/本地、是否需要凭据、是否可用）；
 * - 同步 payload 的稳定结构（由笔记/单集/节目映射而来，带幂等键）；
 * - 凭据脱敏工具（保证导出/日志里不出现 token/secret）。
 *
 * 后续实现真实同步时，需要新增：凭据安全存储（Windows Credential Manager）、
 * OAuth/API 流程、失败重试与幂等、隐私说明变更；这些均未实现。
 */
export type {
  NoteSyncExportResult,
  NoteSyncPayload,
  NoteSyncProviderId,
  NoteSyncProviderInfo
}

/** 预留的 provider 清单（当前均不可用，仅描述能力边界）。 */
export const NOTE_SYNC_PROVIDERS: NoteSyncProviderInfo[] = [
  { id: 'readwise', name: 'Readwise', kind: 'cloud', requiresCredentials: true, available: false, reason: 'not-configured' },
  { id: 'notion', name: 'Notion', kind: 'cloud', requiresCredentials: true, available: false, reason: 'not-configured' },
  { id: 'obsidian', name: 'Obsidian（本地目录）', kind: 'local', requiresCredentials: false, available: false, reason: 'not-implemented' }
]

/** 单条待同步笔记的稳定结构（字段与 Markdown 导出保持同源）。 */
export interface BuildSyncPayloadResult {
  payloads: NoteSyncPayload[]
  /** 来源单集/节目已不可用的笔记数（跳过并报告，不静默丢弃）。 */
  skipped: number
}

/** 把笔记映射为同步 payload（纯函数）。 */
export function buildSyncPayloads(input: {
  notes: Note[]
  episodes: Episode[]
  podcasts: Podcast[]
}): BuildSyncPayloadResult {
  const episodeById = new Map(input.episodes.map((episode) => [episode.id, episode]))
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const payloads: NoteSyncPayload[] = []
  let skipped = 0
  for (const note of input.notes) {
    const episode = episodeById.get(note.episodeId)
    const podcast = episode ? podcastById.get(episode.podcastId) : undefined
    if (!episode || !podcast) {
      skipped += 1
      continue
    }
    payloads.push({
      idempotencyKey: `shiyin-note-${note.id}`,
      noteId: note.id,
      episodeId: episode.id,
      episodeTitle: episode.title,
      podcastId: podcast.id,
      podcastTitle: podcast.title,
      text: note.text,
      quoteText: note.quoteText ?? null,
      positionSec: note.positionSec,
      tags: [...note.tags],
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      sourceRef: `shiyin://episode/${episode.id}?t=${Math.max(0, Math.round(note.positionSec))}`
    })
  }
  return { payloads, skipped }
}

const SECRET_KEY_RE = /(token|secret|password|apikey|api_key|authorization|cookie)/i

/** 递归脱敏：任何 token/secret 字段都不会出现在待同步数据/日志中。 */
export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item)) as unknown as T
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SECRET_KEY_RE.test(key) ? '[redacted]' : redactSecrets(item)
    }
    return output as T
  }
  return value
}

