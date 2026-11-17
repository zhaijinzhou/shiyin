import { describe, expect, it } from 'vitest'
import { mergeChunkCues, planChunks, toAsrTokens, tokensToCues } from '../src/shared/asr'

describe('本地转写后处理（REQ-06-001/06-002）', () => {
  it('固定窗口切块：连续且最后一块覆盖到结尾', () => {
    const chunks = planChunks(10, { windowSec: 4, overlapSec: 0 })
    expect(chunks.map((chunk) => [chunk.start, chunk.end])).toEqual([
      [0, 4],
      [4, 8],
      [8, 10]
    ])
    expect(planChunks(0)).toEqual([])
    const overlapped = planChunks(10, { windowSec: 4, overlapSec: 1 })
    expect(overlapped.map((chunk) => chunk.start)).toEqual([0, 3, 6])
  })

  it('token 归一化：英文空格、时间戳单调、空 token 丢弃', () => {
    const tokens = toAsrTokens([' H', 'ello', ' this', '  ', ' is'], [0.2, 0.4, 0.3, 0.6, 0.8])
    expect(tokens.map((token) => token.text)).toEqual(['H', 'ello', 'this', 'is'])
    const starts = tokens.map((token) => token.start)
    for (let index = 1; index < starts.length; index += 1) expect(starts[index]).toBeGreaterThanOrEqual(starts[index - 1])
  })

  it('中文按标点断句并生成不重叠的时间轴', () => {
    const text = ['你', '好', '，', '这', '是', '第', '一', '句', '。', '再', '见', '！']
    const timestamps = text.map((_, index) => index * 0.5)
    const cues = tokensToCues(text, timestamps)
    expect(cues.map((cue) => cue.text)).toEqual(['你好', '这是第一句', '再见'])
    for (let index = 1; index < cues.length; index += 1) {
      expect(cues[index].start).toBeGreaterThanOrEqual(cues[index - 1].end - 0.001)
      expect(cues[index].start).toBeGreaterThan(cues[index - 1].start)
    }
    expect(cues[0].start).toBe(0)
    expect(cues[0].end).toBeLessThanOrEqual(cues[1].start)
  })

  it('英文按空格拼接、标点断句', () => {
    const tokens = ['H', 'ello', ',', ' this', ' is', ' a', ' test', '.']
    const cues = tokensToCues(tokens, tokens.map((_, index) => index * 0.4))
    expect(cues[0].text).toBe('Hello')
    expect(cues[1].text).toBe('this is a test')
  })

  it('无标点长句按最大时长/字符数强制断句', () => {
    const tokens = Array.from({ length: 20 }, () => '字')
    const timestamps = tokens.map((_, index) => index * 1)
    const cues = tokensToCues(tokens, timestamps, { maxCueSec: 3, maxCueChars: 4 })
    expect(cues.length).toBeGreaterThanOrEqual(5)
    for (const cue of cues) {
      expect(cue.end - cue.start).toBeLessThanOrEqual(12.5)
      expect(cue.text.length).toBeLessThanOrEqual(4)
    }
  })

  it('合并多个 VAD 片段：偏移后排序、重叠去重、空文本过滤', () => {
    const cues = mergeChunkCues([
      { offsetSec: 10, cues: [{ start: 0.2, end: 1.2, text: '第二段' }] },
      { offsetSec: 0, cues: [{ start: 0.1, end: 0.6, text: '第一段' }] },
      { offsetSec: 0.5, cues: [{ start: 0, end: 0.2, text: '重叠段' }, { start: 5, end: 6, text: '  ' }] }
    ])
    expect(cues[0].text).toContain('第一段')
    expect(cues[0].text).toContain('重叠段')
    expect(cues[1].start).toBeCloseTo(10.2)
    expect(cues[1].end).toBeCloseTo(11.2)
    expect(cues).toHaveLength(2)
  })
})
