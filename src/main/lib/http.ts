import { AppError } from './errors'

/**
 * 主进程网络层（ADR-006）：统一超时、体积上限、重试与错误分类。
 * 不依赖 Electron，便于单元测试（测试中会注入本地 HTTP 服务）。
 */

export const USER_AGENT = 'ShiYin/0.1.0 (+local-first podcast client)'
const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024

export interface FetchTextOptions {
  timeoutMs?: number
  maxBytes?: number
  headers?: Record<string, string>
  /** 重试次数（不含首次）。默认 1 次，仅对网络错误/5xx 重试。 */
  retries?: number
  signal?: AbortSignal
  /** 条件请求：If-None-Match。 */
  ifNoneMatch?: string
  /** 条件请求：If-Modified-Since。 */
  ifModifiedSince?: string
}

export function assertHttpUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AppError('invalidUrl', raw)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('invalidUrl', raw)
  }
  return url
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError('http', `response too large (${declared} bytes)`)
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxBytes) throw new AppError('http', 'response too large')
    return new Uint8Array(buffer)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        throw new AppError('http', 'response too large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}


/** E2E 离线场景（G7 M-08）：仅当显式启用 SHIYIN_E2E_OFFLINE=1 时拦截外部网络；生产无影响。 */
function assertOnlineForE2E(target: URL): void {
  if (process.env.SHIYIN_E2E_OFFLINE !== '1') return
  if (/^(127\.0\.0\.1|localhost)$/i.test(target.hostname)) return
  throw new AppError('network', 'offline (E2E)')
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function fetchBytes(url: string, options: FetchTextOptions = {}): Promise<Uint8Array> {
  const target = assertHttpUrl(url)
  assertOnlineForE2E(target)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const retries = options.retries ?? 1
  let lastError: unknown

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    options.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(target, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'user-agent': USER_AGENT,
          accept: 'application/rss+xml, application/xml, text/xml, application/json;q=0.9, text/html;q=0.8, */*;q=0.5',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          ...options.headers
        }
      })
      if (!response.ok) {
        if (RETRYABLE_STATUS.has(response.status) && attempt < retries) {
          lastError = new AppError('http', `HTTP ${response.status}`)
          await sleep(400 * (attempt + 1))
          continue
        }
        throw new AppError('http', `HTTP ${response.status} ${response.statusText}`.trim())
      }
      return await readBodyWithLimit(response, maxBytes)
    } catch (error) {
      if (options.signal?.aborted) {
        throw new AppError('network', 'aborted')
      }
      const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
      const appError = error instanceof AppError ? error : null
      lastError = aborted ? new AppError('timeout') : appError ?? new AppError('network', error instanceof Error ? error.message : String(error))
      const retryable = !appError || appError.code === 'network' || appError.code === 'timeout'
      if (attempt < retries && retryable) {
        await sleep(400 * (attempt + 1))
        continue
      }
      throw lastError
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }
  }
  throw lastError instanceof Error ? lastError : new AppError('unknown')
}

const utf8 = new TextDecoder('utf-8')
const latin1 = new TextDecoder('windows-1252')

/** 把字节按 XML 声明里的编码解码；缺省 UTF-8，兜底 windows-1252。 */
export function decodeXmlBytes(bytes: Uint8Array): string {
  const head = new TextDecoder('utf-8').decode(bytes.slice(0, 200))
  const match = /encoding=["']([\w.:-]+)["']/i.exec(head)
  const declared = match ? match[1].toLowerCase() : ''
  const withoutBom = stripBom(bytes)
  if (declared === 'iso-8859-1' || declared === 'windows-1252' || declared === 'latin1') {
    return latin1.decode(withoutBom)
  }
  if (declared === 'gbk' || declared === 'gb2312' || declared === 'gb18030') {
    try {
      // GB18030 是 GBK/GB2312 的超集；Node 的 TextDecoder 支持该编码。
      return new TextDecoder('gb18030').decode(withoutBom)
    } catch {
      return utf8.decode(withoutBom)
    }
  }
  return utf8.decode(withoutBom)
}

function stripBom(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.slice(3)
  }
  return bytes
}

export async function fetchText(url: string, options: FetchTextOptions = {}): Promise<string> {
  const bytes = await fetchBytes(url, options)
  return decodeXmlBytes(bytes)
}

export interface FetchedResource {
  bytes: Uint8Array
  contentType: string
  finalUrl: string
  /** 条件请求：304 Not Modified（bytes 为空）。 */
  notModified: boolean
  etag: string | null
  lastModified: string | null
}

/** 需要看响应类型/最终地址时使用（feed 发现、下载）。 */
export async function fetchResource(url: string, options: FetchTextOptions = {}): Promise<FetchedResource> {
  const target = assertHttpUrl(url)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(target, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'user-agent': USER_AGENT,
        accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5',
        ...(options.ifNoneMatch ? { 'if-none-match': options.ifNoneMatch } : {}),
        ...(options.ifModifiedSince ? { 'if-modified-since': options.ifModifiedSince } : {}),
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...options.headers
      }
    })
    const etag = response.headers.get('etag')
    const lastModified = response.headers.get('last-modified')
    // 304 Not Modified：条件请求未变化，直接返回空资源（REQ-02-007 AC-3）
    if (response.status === 304) {
      return {
        bytes: new Uint8Array(0),
        contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
        finalUrl: response.url || target.toString(),
        notModified: true,
        etag,
        lastModified
      }
    }
    if (!response.ok) throw new AppError('http', `HTTP ${response.status} ${response.statusText}`.trim())
    const bytes = await readBodyWithLimit(response, maxBytes)
    return {
      bytes,
      contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
      finalUrl: response.url || target.toString(),
      notModified: false,
      etag,
      lastModified
    }
  } catch (error) {
    if (options.signal?.aborted) throw new AppError('network', 'aborted')
    if (error instanceof AppError) throw error
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw aborted ? new AppError('timeout') : new AppError('network', error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

export async function fetchJson<T>(url: string, options: FetchTextOptions = {}): Promise<T> {
  const bytes = await fetchBytes(url, {
    ...options,
    headers: { accept: 'application/json', ...options.headers }
  })
  const text = new TextDecoder('utf-8').decode(bytes)
  try {
    return JSON.parse(text) as T
  } catch {
    throw new AppError('http', 'invalid JSON response')
  }
}
