import type { TranscriptCue } from './transcript'

/**
 * 本地转写后处理（REQ-06-001/06-002）：
 * 把 sherpa-onnx 输出的 token + 时间戳整理成「句子级字幕」。
 *
 * sherpa 输出：
 * - 中文：token 为单字/标点，`timestamps` 为每个 token 的起始秒；
 * - 英文：token 为 BPE 片段，部分带前导空格，`timestamps` 同上。
 * 这里只做纯数据整理，不依赖任何原生模块，便于单测。
 *
 * 规则：
 * - 按标点（。！？!?；;，,、）断句；同时限制单句最大时长/字符数，避免无标点长句；
 * - 每个 cue 的结束时间取「下一个 cue 起点 - 间隙」或 token 估算时长（默认 0.4s）；
 * - 输出按时间排序、相邻 cue 不重叠；可直接映射为既有 `TranscriptCue` 复用字幕面板/导出。
 */
export interface AsrToken {
  text: string
  /** token 原文是否带前导空格（英文 BPE 片段），用于拼接时决定是否补空格。 */
  spaceBefore?: boolean
  /** token 起始秒。 */
  start: number
}

export interface AsrTimingOptions {
  /** 单句最大时长（秒），默认 12。 */
  maxCueSec?: number
  /** 单句最大字符数（中文按字、英文按字符），默认 80。 */
  maxCueChars?: number
  /** 无法由下一个 token 推断时，最后一个 token 的估计时长（秒），默认 0.4。 */
  tailSec?: number
}

const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '；', ';'])
const SOFT_BREAK = new Set(['，', ',', '、'])
const TRAILING_PUNCT = /[。！？!?；;，,、.]+$/

export interface AsrChunkPlan {
  index: number
  /** 起始秒。 */
  start: number
  /** 结束秒（不含）。 */
  end: number
}

/**
 * 无 VAD 时的兜底切块：按固定窗口（可重叠）切分音频，供分块识别。
 * 返回秒区间；最后一块补齐到总时长。
 */
export function planChunks(totalSec: number, options: { windowSec?: number; overlapSec?: number } = {}): AsrChunkPlan[] {
  const windowSec = Math.max(1, options.windowSec ?? 300)
  const overlapSec = Math.max(0, Math.min(options.overlapSec ?? 0, windowSec / 2))
  const total = Math.max(0, totalSec)
  if (total <= 0) return []
  const stride = Math.max(0.5, windowSec - overlapSec)
  const chunks: AsrChunkPlan[] = []
  let start = 0
  while (start < total - 0.05) {
    const end = Math.min(total, start + windowSec)
    chunks.push({ index: chunks.length, start, end })
    if (end >= total) break
    start += stride
  }
  return chunks
}

/** 把 token 时间戳转为带结束时间的 token 序列；结束时间用下一个 token 起点或 tailSec 估算。 */
export function toAsrTokens(tokens: string[], timestamps: number[], options: AsrTimingOptions = {}): AsrToken[] {
  const tailSec = options.tailSec ?? 0.4
  const output: AsrToken[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const normalized = normalizeToken(tokens[index])
    if (!normalized.text) continue
    const start = Math.max(0, Number(timestamps[index] ?? 0))
    output.push({ text: normalized.text, spaceBefore: normalized.spaceBefore, start })
  }
  // 补齐每个 token 的 start 单调（异常数据保护）
  for (let index = 1; index < output.length; index += 1) {
    if (output[index].start < output[index - 1].start) output[index].start = output[index - 1].start
  }
  void tailSec
  return output
}

function normalizeToken(raw: string): { text: string; spaceBefore: boolean } {
  if (!raw) return { text: '', spaceBefore: false }
  const replaced = raw.replace(/\u2581/g, ' ')
  return { text: replaced.replace(/\s+/g, ' ').trim(), spaceBefore: /^\s/.test(replaced) }
}

/** token 文本拼接：按 token 自带的前导空格决定英文是否补空格，中文直接拼接。 */
function joinToken(parts: AsrToken[]): string {
  let text = ''
  for (const part of parts) {
    if (!part.text) continue
    if (part.spaceBefore && text && !text.endsWith(' ')) text += ' '
    text += part.text
  }
  return text.trim()
}

/**
 * token → 句子级 cue（绝对时间）。
 * 断句优先级：句末标点 > 逗号/顿号 > 最大时长 > 最大字符数。
 */
export function tokensToCues(tokens: string[], timestamps: number[], options: AsrTimingOptions = {}): TranscriptCue[] {
  const maxCueSec = options.maxCueSec ?? 12
  const maxCueChars = options.maxCueChars ?? 80
  const tailSec = options.tailSec ?? 0.4
  const asrTokens = toAsrTokens(tokens, timestamps, options)
  if (asrTokens.length === 0) return []

  const cues: TranscriptCue[] = []
  let buffer: AsrToken[] = []
  let bufferChars = 0

  const flush = (): void => {
    if (buffer.length === 0) return
    const text = joinToken(buffer)
    if (!text) {
      buffer = []
      bufferChars = 0
      return
    }
    const start = buffer[0].start
    cues.push({ start, end: start + tailSec, text })
    buffer = []
    bufferChars = 0
  }

  for (let index = 0; index < asrTokens.length; index += 1) {
    const token = asrTokens[index]
    buffer.push(token)
    bufferChars += token.text.trim().length
    const next = asrTokens[index + 1]
    const lastChar = token.text.trim().slice(-1)
    const span = next ? next.start - buffer[0].start : 0
    const shouldBreak =
      SENTENCE_END.has(lastChar) ||
      SOFT_BREAK.has(lastChar) ||
      (next !== undefined && span >= maxCueSec) ||
      (next !== undefined && bufferChars >= maxCueChars)
    if (shouldBreak) flush()
  }
  flush()
  if (cues.length === 0) return []

  // 用「下一个 cue 起点」修正结束时间，保持相邻不重叠
  for (let index = 0; index < cues.length; index += 1) {
    const next = cues[index + 1]
    const text = cues[index].text.trim()
    cues[index].text = text.replace(TRAILING_PUNCT, '') || text
    if (next) {
      cues[index].end = Math.max(cues[index].start + 0.1, Math.min(next.start, cues[index].start + maxCueSec))
    } else {
      const lastToken = asrTokens[asrTokens.length - 1]
      cues[index].end = Math.max(cues[index].start + 0.1, lastToken.start + tailSec)
    }
  }
  return cues
}

/**
 * 合并多个音频块（VAD 片段）的转写结果：
 * 每块内 token 时间戳是块内相对时间，调用方需先加 `offsetSec`。
 * 这里负责排序、去重（起点过近）与非重叠修正。
 */
export function mergeChunkCues(chunks: Array<{ offsetSec: number; cues: TranscriptCue[] }>): TranscriptCue[] {
  const all = chunks
    .flatMap((chunk) =>
      chunk.cues.map((cue) => ({
        start: round3(chunk.offsetSec + cue.start),
        end: round3(chunk.offsetSec + cue.end),
        text: cue.text.trim()
      }))
    )
    .filter((cue) => cue.text.length > 0)
    .sort((a, b) => a.start - b.start)
  const output: TranscriptCue[] = []
  for (const cue of all) {
    const last = output[output.length - 1]
    if (last && cue.start < last.end - 0.05) {
      // 去重/重叠：合并文本，保留更早起点
      last.text = `${last.text} ${cue.text}`.trim()
      last.end = Math.max(last.end, cue.end)
      continue
    }
    output.push({ ...cue })
  }
  return output
}

/** 映射为既有字幕结构（可直接传入 TranscriptPanel / 导出 VTT/SRT/JSON）。 */
export function cuesToTranscript(cues: TranscriptCue[]): Array<{ start: number; end: number; text: string }> {
  return cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}
