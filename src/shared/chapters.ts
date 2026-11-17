/**
 * 自动生成章节（REQ-06-008）——基于字幕时间轴的启发式，不依赖模型。
 *
 * 思路：
 * - 以字幕句子为最小单位，优先在「明显停顿（gap）」处切分；
 * - 同时保证章节长度接近目标（默认约 3 分钟），避免过碎；
 * - 章节标题取该章第一句文本（截断）；
 * - 章节数超过上限时合并最短的相邻章节（保留时间轴连续）。
 *
 * 结果可保存/编辑；生成是确定性的纯函数，便于单测与重复生成。
 */
import type { TranscriptCue } from './transcript'

export interface GeneratedChapter {
  /** 章节起始秒。 */
  start: number
  /** 章节结束秒（下一章起点或音频结尾）。 */
  end: number
  title: string
}

export interface ChapterOptions {
  /** 目标章节长度（秒），默认 180。 */
  targetSec?: number
  /** 最短章节长度（秒），默认 45。 */
  minSec?: number
  /** 最多章节数，默认 12。 */
  maxChapters?: number
  /** 标题最大字符数，默认 28。 */
  maxTitleChars?: number
}

const DEFAULT_OPTIONS: Required<ChapterOptions> = {
  targetSec: 180,
  minSec: 45,
  maxChapters: 12,
  maxTitleChars: 28
}

/** 清理标题：折叠空白、去掉尾部标点、截断。 */
export function chapterTitle(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const trimmed = flat.replace(/[。！？!?；;，,、.]+$/g, '')
  if (trimmed.length <= maxChars) return trimmed || flat.slice(0, maxChars)
  return `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`
}

export function generateChapters(cues: TranscriptCue[], options: ChapterOptions = {}): GeneratedChapter[] {
  const config = { ...DEFAULT_OPTIONS, ...options }
  const valid = cues
    .filter((cue) => Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start && cue.text.trim())
    .sort((a, b) => a.start - b.start)
  if (valid.length === 0) return []

  const chapters: GeneratedChapter[] = []
  let start = 0
  let title = valid[0].text
  const push = (end: number): void => {
    chapters.push({ start: Math.max(0, start), end, title: chapterTitle(title, config.maxTitleChars) })
  }
  for (let index = 1; index < valid.length; index += 1) {
    const cue = valid[index]
    const previous = valid[index - 1]
    const elapsed = cue.start - start
    const gap = cue.start - previous.end
    const longPause = gap >= 4
    const targetReached = elapsed >= config.targetSec && gap >= 0.35
    const minReached = elapsed >= config.minSec && gap >= 2
    if ((targetReached || longPause || minReached) && chapters.length + 1 < config.maxChapters) {
      push(cue.start)
      start = cue.start
      title = cue.text
    }
  }
  push(valid[valid.length - 1].end)

  // 章节数仍超限：合并最短的相邻章节（保持连续时间轴）
  while (chapters.length > config.maxChapters) {
    let shortestIndex = 0
    let shortest = Number.POSITIVE_INFINITY
    for (let index = 0; index < chapters.length - 1; index += 1) {
      const length = chapters[index].end - chapters[index].start
      if (length < shortest) {
        shortest = length
        shortestIndex = index
      }
    }
    const next = chapters[shortestIndex + 1]
    chapters[shortestIndex] = { ...chapters[shortestIndex], end: next.end }
    chapters.splice(shortestIndex + 1, 1)
  }
  return chapters
}
