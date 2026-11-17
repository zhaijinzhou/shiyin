/**
 * 字幕 / 逐字稿（REQ-06-004 点文字跳转 / REQ-06-006 字幕导入导出）。
 *
 * 支持 WebVTT、SubRip（SRT）与「JSON 片段」三种格式：
 * - 解析为统一 Cue 列表（纯函数，可单测）；
 * - 可导出为 SRT / VTT / JSON 文本；
 * - 时间戳统一为秒（浮点），点击片段即 seek 到起始时间。
 */

export interface TranscriptCue {
  start: number
  end: number
  text: string
}

export type TranscriptFormat = 'vtt' | 'srt' | 'json'

export interface ParsedTranscript {
  format: TranscriptFormat
  cues: TranscriptCue[]
}

/** 解析 "00:01:02.500" / "01:02,500" / "02.5" 等时间戳为秒。 */
export function parseTimestamp(raw: string): number {
  const value = raw.trim().replace(',', '.')
  if (!value) return 0
  const parts = value.split(':')
  if (parts.length === 1) {
    const seconds = Number.parseFloat(parts[0])
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  }
  if (parts.length === 3) {
    const hours = Number.parseFloat(parts[0])
    const minutes = Number.parseFloat(parts[1])
    const seconds = Number.parseFloat(parts[2])
    if (![hours, minutes, seconds].every((item) => Number.isFinite(item))) return 0
    return Math.max(0, hours * 3600 + minutes * 60 + seconds)
  }
  if (parts.length === 2) {
    const minutes = Number.parseFloat(parts[0])
    const seconds = Number.parseFloat(parts[1])
    if (![minutes, seconds].every((item) => Number.isFinite(item))) return 0
    return Math.max(0, minutes * 60 + seconds)
  }
  return 0
}

function splitCueBlocks(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
}

function parseCue(block: string): TranscriptCue | null {
  const lines = block.split('\n').map((line) => line.trim())
  // 跳过 VTT 的纯标识行（cue id）
  while (lines.length > 0 && !lines[0].includes('-->')) lines.shift()
  if (lines.length === 0) return null
  const timing = lines[0]
  const match = /^(.+?)\s*-->\s*(.+?)(?:\s+.*)?$/.exec(timing)
  if (!match) return null
  const start = parseTimestamp(match[1])
  const end = parseTimestamp(match[2])
  const text = lines.slice(1).join(' ').replace(/\s+/g, ' ').trim()
  if (!text) return null
  return { start, end: end > start ? end : start, text }
}

function parseJsonTranscript(raw: string): TranscriptCue[] {
  try {
    const data = JSON.parse(raw) as unknown
    const list = Array.isArray(data)
      ? data
      : typeof data === 'object' && data !== null && Array.isArray((data as { segments?: unknown[] }).segments)
        ? ((data as { segments: unknown[] }).segments)
        : typeof data === 'object' && data !== null && Array.isArray((data as { cues?: unknown[] }).cues)
          ? ((data as { cues: unknown[] }).cues)
          : []
    const cues: TranscriptCue[] = []
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      const start = Number(record.start ?? record.startTime ?? 0)
      const end = Number(record.end ?? record.endTime ?? start)
      const text = String(record.text ?? record.body ?? record.content ?? '').trim()
      if (!text || !Number.isFinite(start)) continue
      cues.push({ start: Math.max(0, start), end: Math.max(start, Number.isFinite(end) ? end : start), text: text.replace(/\s+/g, ' ') })
    }
    return cues.sort((a, b) => a.start - b.start)
  } catch {
    return []
  }
}

/** 解析字幕文本：自动识别格式，返回 cues（按时间排序）；无法识别返回空列表。 */
export function parseTranscript(raw: string): ParsedTranscript {
  const text = (raw ?? '').replace(/^\uFEFF/, '').trim()
  if (!text) return { format: 'vtt', cues: [] }
  if (text.startsWith('{') || text.startsWith('[')) {
    return { format: 'json', cues: parseJsonTranscript(text) }
  }
  const normalized = text.replace(/\r\n?/g, '\n')
  // 去掉 WEBVTT 头与 NOTE/STYLE/REGION 块
  const body = normalized
    .replace(/^WEBVTT.*$/im, '')
    .split(/\n{2,}/)
    .filter((block) => !/^(NOTE|STYLE|REGION)\b/i.test(block.trim()))
    .join('\n\n')
  const isVtt = /WEBVTT/i.test(normalized)
  const format: TranscriptFormat = isVtt ? 'vtt' : 'srt'
  const cues = splitCueBlocks(body)
    .map(parseCue)
    .filter((cue): cue is TranscriptCue => Boolean(cue))
    .sort((a, b) => a.start - b.start)
  return { format, cues }
}

function formatTimestamp(seconds: number, separator: ',' | '.'): string {
  const total = Math.max(0, seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = Math.floor(total % 60)
  const millis = Math.round((total - Math.floor(total)) * 1000)
  const pad = (value: number, length = 2): string => `${value}`.padStart(length, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}${separator}${pad(millis, 3)}`
}

export function formatTranscript(cues: TranscriptCue[], format: TranscriptFormat): string {
  if (format === 'json') {
    return `${JSON.stringify({ cues }, null, 2)}\n`
  }
  if (format === 'vtt') {
    const lines = ['WEBVTT', '']
    for (const cue of cues) {
      lines.push(`${formatTimestamp(cue.start, '.')} --> ${formatTimestamp(cue.end, '.')}`, cue.text, '')
    }
    return lines.join('\n')
  }
  const lines: string[] = []
  cues.forEach((cue, index) => {
    lines.push(`${index + 1}`, `${formatTimestamp(cue.start, ',')} --> ${formatTimestamp(cue.end, ',')}`, cue.text, '')
  })
  return lines.join('\n')
}

/** 根据扩展名/内容猜测格式（导入文件时使用）。 */
export function guessFormat(fileName: string, content = ''): TranscriptFormat {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.vtt')) return 'vtt'
  if (lower.endsWith('.srt')) return 'srt'
  if (lower.endsWith('.json')) return 'json'
  if (content.trim().startsWith('{') || content.trim().startsWith('[')) return 'json'
  return /WEBVTT/i.test(content) ? 'vtt' : 'srt'
}

/**
 * 找到当前播放位置对应的字幕句下标（REQ-06-003 播放跟随高亮）。
 *
 * 规则：返回满足 `start <= position < end` 的句；没有则返回 -1。
 * 位置在两句之间的间隙时返回 -1（不误高亮到下一句）。
 */
export function findActiveCueIndex(cues: TranscriptCue[], positionSec: number): number {
  if (!Array.isArray(cues) || cues.length === 0) return -1
  const position = Number(positionSec)
  if (!Number.isFinite(position) || position < 0) return -1
  let low = 0
  let high = cues.length - 1
  let candidate = -1
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    if (cues[mid].start <= position) {
      candidate = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  if (candidate === -1) return -1
  const cue = cues[candidate]
  return position < cue.end ? candidate : -1
}
