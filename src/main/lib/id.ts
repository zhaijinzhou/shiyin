import { createHash, randomUUID } from 'node:crypto'

/**
 * 稳定 ID 生成（ADR-005）。
 *
 * 要求：同一个 feed / 同一集在多次抓取之间 ID 保持不变，
 * 否则播放进度、收藏、下载状态会失联。
 */

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

function hash(input: string): string {
  const digest = createHash('sha256').update(input, 'utf8').digest()
  // 取前 10 字节转 36 进制，得到 16 位可读 ID
  let value = 0n
  for (let index = 0; index < 10; index += 1) {
    value = (value << 8n) | BigInt(digest[index])
  }
  let output = ''
  let remaining = value
  while (remaining > 0n && output.length < 16) {
    output = ID_ALPHABET[Number(remaining % 36n)] + output
    remaining /= 36n
  }
  return output.padStart(16, '0')
}

/** 规范化 feed 地址：小写协议与主机、去片段、去末尾斜杠。 */
export function normalizeUrl(input: string): string {
  const trimmed = (input ?? '').trim()
  if (!trimmed) return ''
  try {
    const url = new URL(trimmed)
    url.hash = ''
    url.protocol = url.protocol.toLowerCase()
    url.hostname = url.hostname.toLowerCase()
    // 只去掉根路径的末尾斜杠，保留子路径语义
    if (url.pathname.endsWith('/') && url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, '')
    }
    return url.toString()
  } catch {
    return trimmed
  }
}

export function podcastIdForFeed(feedUrl: string): string {
  return `pod_${hash(normalizeUrl(feedUrl))}`
}

/**
 * 单集 ID：优先 guid；其次 audioUrl；最后 title + pubDate。
 * 明确把 podcastId 前缀纳入哈希，避免不同节目同名单集撞 ID。
 */
export function episodeIdFor(input: {
  podcastId: string
  guid?: string | null
  audioUrl?: string | null
  title?: string | null
  pubDate?: number | null
}): string {
  const guid = (input.guid ?? '').trim()
  if (guid) return `ep_${hash(`${input.podcastId}|guid|${guid}`)}`
  const audio = normalizeUrl(input.audioUrl ?? '')
  if (audio) return `ep_${hash(`${input.podcastId}|audio|${audio}`)}`
  const title = (input.title ?? '').trim()
  const pubDate = input.pubDate ?? 0
  return `ep_${hash(`${input.podcastId}|title|${title}|${pubDate}`)}`
}

export function historyIdFor(episodeId: string, startedAt: number): string {
  return `his_${hash(`${episodeId}|${startedAt}`)}`
}

/** 分组 ID：随机 UUID 派生（分组由用户创建，不需要稳定映射到外部对象）。 */
export function newFolderId(): string {
  return `fld_${randomUUID().replace(/-/g, '').slice(0, 16)}`
}

/** 智能播放列表 ID。 */
export function newPlaylistId(): string {
  return `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`
}

/** 笔记 ID：note_<随机>（REQ-07-001）。 */
export function newNoteId(): string {
  return `note_${randomUUID().replace(/-/g, '').slice(0, 16)}`
}
