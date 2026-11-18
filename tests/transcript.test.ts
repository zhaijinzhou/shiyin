import { describe, expect, it } from 'vitest'
import {
  findActiveCueIndex,
  findActiveParagraphIndex,
  formatTranscript,
  groupTranscriptCues,
  guessFormat,
  parseTimestamp,
  parseTranscript
} from '../src/shared/transcript'

const SRT = `1
00:00:01,000 --> 00:00:03,500
大家好，欢迎收听。

2
00:00:04,000 --> 00:00:06,000
今天我们聊聊播客客户端。

3
00:00:07,250 --> 00:00:09,000
这是第三句。
`

const VTT = `WEBVTT

NOTE 这是注释放这里

intro
00:00:00.500 --> 00:00:02.000
第一句 <b>字幕</b>

00:00:02.500 --> 00:00:04.000
第二句
`

describe('parseTimestamp', () => {
  it('支持 时:分:秒.毫秒 / 时:分:秒,毫秒 / 秒', () => {
    expect(parseTimestamp('00:01:02.500')).toBeCloseTo(62.5)
    expect(parseTimestamp('00:01:02,500')).toBeCloseTo(62.5)
    expect(parseTimestamp('01:02')).toBeCloseTo(62)
    expect(parseTimestamp('12.25')).toBeCloseTo(12.25)
    expect(parseTimestamp('bad')).toBe(0)
  })
})

describe('parseTranscript（SRT / VTT / JSON）', () => {
  it('解析 SRT：序号、时间与多行文本', () => {
    const { format, cues } = parseTranscript(SRT)
    expect(format).toBe('srt')
    expect(cues).toHaveLength(3)
    expect(cues[0]).toEqual({ start: 1, end: 3.5, text: '大家好，欢迎收听。' })
    expect(cues[2].start).toBeCloseTo(7.25)
  })

  it('解析 VTT：忽略 WEBVTT 头、NOTE 与 cue id，保留文本', () => {
    const { format, cues } = parseTranscript(VTT)
    expect(format).toBe('vtt')
    expect(cues).toHaveLength(2)
    expect(cues[0]).toEqual({ start: 0.5, end: 2, text: '第一句 <b>字幕</b>' })
    expect(cues[1].text).toBe('第二句')
  })

  it('解析 JSON：数组与 {segments}/{cues} 结构', () => {
    const arrayJson = JSON.stringify([{ start: 1, end: 2, text: 'A' }, { startTime: 3, endTime: 4, text: 'B' }])
    expect(parseTranscript(arrayJson).cues.map((cue) => cue.text)).toEqual(['A', 'B'])
    const wrapped = JSON.stringify({ segments: [{ start: 2, end: 3, text: 'C' }] })
    expect(parseTranscript(wrapped).cues[0].text).toBe('C')
  })

  it('空文本/非法内容返回空列表而不抛错', () => {
    expect(parseTranscript('')).toEqual({ format: 'vtt', cues: [] })
    expect(parseTranscript('这不是字幕').cues).toEqual([])
  })
})

describe('formatTranscript / guessFormat', () => {
  const cues = [
    { start: 1, end: 3.5, text: '第一句' },
    { start: 4, end: 6, text: '第二句' }
  ]

  it('导出 SRT 使用逗号毫秒且序号连续', () => {
    const srt = formatTranscript(cues, 'srt')
    expect(srt).toContain('1\n00:00:01,000 --> 00:00:03,500\n第一句')
    expect(srt).toContain('2\n00:00:04,000 --> 00:00:06,000\n第二句')
  })

  it('导出 VTT 带 WEBVTT 头与点号毫秒', () => {
    const vtt = formatTranscript(cues, 'vtt')
    expect(vtt.startsWith('WEBVTT')).toBe(true)
    expect(vtt).toContain('00:00:01.000 --> 00:00:03.500')
  })

  it('导出 JSON 可被再次解析（round-trip）', () => {
    const json = formatTranscript(cues, 'json')
    const parsed = parseTranscript(json)
    expect(parsed.format).toBe('json')
    expect(parsed.cues).toHaveLength(2)
    expect(parsed.cues[0]).toEqual(cues[0])
  })

  it('按扩展名或内容猜测格式', () => {
    expect(guessFormat('a.vtt')).toBe('vtt')
    expect(guessFormat('a.srt')).toBe('srt')
    expect(guessFormat('a.json')).toBe('json')
    expect(guessFormat('a.txt', 'WEBVTT\n')).toBe('vtt')
    expect(guessFormat('a.txt', '1\n00:00:01,000 --> 00:00:02,000\nx')).toBe('srt')
  })
})

describe('findActiveCueIndex（REQ-06-003 播放跟随高亮）', () => {
  const cues = [
    { start: 0, end: 6.5, text: '第一句' },
    { start: 6.5, end: 14, text: '第二句' },
    { start: 20, end: 30, text: '第三句' }
  ]

  it('命中起始/中间位置', () => {
    expect(findActiveCueIndex(cues, 0)).toBe(0)
    expect(findActiveCueIndex(cues, 3)).toBe(0)
    expect(findActiveCueIndex(cues, 6.5)).toBe(1)
    expect(findActiveCueIndex(cues, 13.9)).toBe(1)
    expect(findActiveCueIndex(cues, 25)).toBe(2)
  })

  it('句子间隙/结束后返回 -1（不误高亮）', () => {
    expect(findActiveCueIndex(cues, 15)).toBe(-1)
    expect(findActiveCueIndex(cues, 19.9)).toBe(-1)
    expect(findActiveCueIndex(cues, 30)).toBe(-1)
    expect(findActiveCueIndex(cues, 999)).toBe(-1)
  })

  it('负位置/空列表/非法值安全返回 -1', () => {
    expect(findActiveCueIndex(cues, -1)).toBe(-1)
    expect(findActiveCueIndex([], 5)).toBe(-1)
    expect(findActiveCueIndex(cues, Number.NaN)).toBe(-1)
  })

  it('大量字幕用二分查找仍然正确', () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({ start: index * 10, end: index * 10 + 9, text: `句 ${index}` }))
    expect(findActiveCueIndex(many, 0)).toBe(0)
    expect(findActiveCueIndex(many, 5000)).toBe(500)
    expect(findActiveCueIndex(many, 5009)).toBe(-1)
    expect(findActiveCueIndex(many, 5010)).toBe(501)
  })
})

describe('groupTranscriptCues（段落聚合）', () => {
  it('按间隔/长度合并为段落', () => {
    const cues = [
      { start: 0, end: 2, text: '第一句。' },
      { start: 2.2, end: 4, text: '第二句。' },
      { start: 20, end: 22, text: '隔了很久的新段落。' }
    ]
    const paragraphs = groupTranscriptCues(cues, { gapSec: 3 })
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[0].text).toContain('第一句。 第二句。')
    expect(paragraphs[0].start).toBe(0)
    expect(paragraphs[0].end).toBe(4)
    expect(paragraphs[1].start).toBe(20)
  })

  it('按播放位置定位段落', () => {
    const paragraphs = groupTranscriptCues(
      [
        { start: 0, end: 2, text: 'a' },
        { start: 2, end: 4, text: 'b' },
        { start: 30, end: 32, text: 'c' }
      ],
      { gapSec: 3 }
    )
    expect(findActiveParagraphIndex(paragraphs, 1)).toBe(0)
    expect(findActiveParagraphIndex(paragraphs, 31)).toBe(1)
    expect(findActiveParagraphIndex(paragraphs, -1)).toBe(-1)
  })
})
