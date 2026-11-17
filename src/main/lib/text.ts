/**
 * 纯文本工具：HTML shownotes 去标签、实体解码、时长/日期解析。
 *
 * 安全约定（ADR-004）：渲染进程一律以纯文本渲染 shownotes，
 * 因此这里必须把 HTML 彻底剥离，而不是只做转义。
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  times: '×',
  divide: '÷',
  frac12: '½',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  uuml: 'ü',
  ouml: 'ö',
  auml: 'ä',
  szlig: 'ß'
}

export function decodeEntities(input: string): string {
  if (!input) return ''
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) ? safeFromCodePoint(code) : match
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? safeFromCodePoint(code) : match
    }
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named === undefined ? match : named
  })
}

function safeFromCodePoint(code: number): string {
  if (code <= 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

/** HTML → 可读纯文本。移除脚本/样式，块级标签转换行，压缩空白。 */
export function htmlToText(html: string): string {
  if (!html) return ''
  let text = html
  // 去掉注释、脚本、样式（含内容）
  text = text.replace(/<!--[\s\S]*?-->/g, ' ')
  text = text.replace(/<(script|style|noscript|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  // 块级元素换行
  text = text.replace(/<\/?(p|div|br|li|tr|h[1-6]|section|article|blockquote|ul|ol|table)\b[^>]*>/gi, '\n')
  // 剩余标签剥离
  text = text.replace(/<[^>]+>/g, ' ')
  text = decodeEntities(text)
  // 统一空白：行内多空格压缩，最多保留一个空行
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text
}

/** 截断长文本（保留完整词边界除外，播客简介按字符截断即可）。 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
}

/**
 * 解析 itunes:duration：
 * - "3723" / "3723.5"（秒）
 * - "62:03"（分:秒）
 * - "1:02:03"（时:分:秒）
 * 无法识别返回 0。
 */
export function parseDuration(raw: unknown): number {
  if (raw === null || raw === undefined) return 0
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
  const value = String(raw).trim()
  if (!value) return 0
  if (/^\d+(\.\d+)?$/.test(value)) {
    const seconds = Number.parseFloat(value)
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  }
  const parts = value.split(':').map((part) => part.trim())
  if (parts.length < 2 || parts.length > 3) return 0
  if (parts.some((part) => part !== '' && !/^\d+(\.\d+)?$/.test(part))) return 0
  const numbers = parts.map((part) => (part === '' ? 0 : Number.parseFloat(part)))
  let seconds = 0
  for (const number of numbers) seconds = seconds * 60 + number
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
}

/** 解析 RSS 日期；非法返回 fallback。 */
export function parseDate(raw: unknown, fallback = 0): number {
  if (raw === null || raw === undefined) return fallback
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const value = String(raw).trim()
  if (!value) return fallback
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/** RFC 822 之类的时间可能包含 `GMT`/`+0800`，Date.parse 已覆盖；此函数仅做兜底清理。 */
export function parseDateLoose(raw: unknown, fallback = 0): number {
  const first = parseDate(raw, 0)
  if (first > 0) return first
  const value = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  if (!value) return fallback
  const cleaned = value.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s*/i, '')
  const second = Date.parse(cleaned)
  return Number.isFinite(second) && second > 0 ? second : fallback
}
