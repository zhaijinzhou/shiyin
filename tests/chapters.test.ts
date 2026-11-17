import { describe, expect, it } from 'vitest'
import { chapterTitle, generateChapters } from '../src/shared/chapters'
import type { TranscriptCue } from '../src/shared/transcript'

function cue(start: number, end: number, text: string): TranscriptCue {
  return { start, end, text }
}

/** 连续句子的字幕：每句 5s 长，句间 gap 指定。 */
function series(count: number, sentenceSec = 5, gapSec = 0.5): TranscriptCue[] {
  return Array.from({ length: count }, (_, index) => {
    const start = index * (sentenceSec + gapSec)
    return cue(start, start + sentenceSec, `第 ${index + 1} 句内容`)
  })
}

describe('自动生成章节（REQ-06-008）', () => {
  it('空字幕/无效字幕返回空章节', () => {
    expect(generateChapters([])).toEqual([])
    expect(generateChapters([cue(5, 5, 'zero'), cue(10, 12, '   ')])).toEqual([])
  })

  it('单句字幕生成单章节并继承标题', () => {
    const chapters = generateChapters([cue(0, 8, '欢迎收听本期节目。')])
    expect(chapters).toEqual([{ start: 0, end: 8, title: '欢迎收听本期节目' }])
  })

  it('长停顿处自动切分章节', () => {
    const cues = [
      cue(0, 5, '第一段开场'),
      cue(5.4, 10, '第一段继续'),
      cue(20, 25, '停顿后新话题'),
      cue(25.4, 30, '第二段继续')
    ]
    const chapters = generateChapters(cues, { targetSec: 60, minSec: 10 })
    expect(chapters.length).toBeGreaterThanOrEqual(2)
    expect(chapters[1].start).toBe(20)
    expect(chapters[0].end).toBe(20)
    expect(chapters.map((item) => item.title)).toEqual(['第一段开场', '停顿后新话题'])
  })

  it('接近目标长度后按句子边界切分（不切在句子中间）', () => {
    const cues = series(30, 5, 0.5) // 每句 5.5s，总约 165s
    const chapters = generateChapters(cues, { targetSec: 60, minSec: 20 })
    expect(chapters.length).toBeGreaterThan(2)
    for (const chapter of chapters) expect(cues.some((item) => item.start === chapter.start)).toBe(true)
    for (let index = 0; index < chapters.length; index += 1) {
      expect(chapters[index].end).toBe(chapters[index + 1]?.start ?? cues[cues.length - 1].end)
    }
  })

  it('超过 maxChapters 时合并最短相邻章节，时间轴保持连续', () => {
    const cues = series(40, 5, 0.5)
    const chapters = generateChapters(cues, { targetSec: 20, minSec: 5, maxChapters: 4 })
    expect(chapters.length).toBeLessThanOrEqual(4)
    expect(chapters[0].start).toBe(0)
    expect(chapters[chapters.length - 1].end).toBe(cues[cues.length - 1].end)
    for (let index = 0; index < chapters.length - 1; index += 1) {
      expect(chapters[index].end).toBe(chapters[index + 1].start)
    }
  })

  it('标题清理：去尾部标点、折叠空白、超长截断', () => {
    expect(chapterTitle('  你好   世界。 ', 28)).toBe('你好 世界')
    expect(chapterTitle('一'.repeat(40), 10)).toHaveLength(10)
    expect(chapterTitle('', 10)).toBe('')
  })
})
