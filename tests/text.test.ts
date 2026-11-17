import { describe, expect, it } from 'vitest'
import { decodeEntities, htmlToText, parseDateLoose, parseDuration, truncate } from '../src/main/lib/text'

describe('htmlToText', () => {
  it('剥离标签与脚本，保留可读文本', () => {
    const html = `<p>你好 &amp; 世界</p><script>alert(1)</script><style>.x{}</style><div>第二段<br/>换行</div>`
    const text = htmlToText(html)
    expect(text).toContain('你好 & 世界')
    expect(text).toContain('第二段')
    expect(text).not.toContain('alert')
    expect(text).not.toContain('.x{}')
  })

  it('解码常见命名实体与数字实体', () => {
    expect(decodeEntities('a&nbsp;b&#65;&#x42;&mdash;c')).toBe('a bAB—c')
  })

  it('压缩多余空行：段落之间最多保留一个空行', () => {
    const text = htmlToText('<p>a</p><p></p><p></p><p>b</p>')
    expect(text).toBe('a\n\nb')
    expect(text).not.toMatch(/\n{3,}/)
  })

  it('空输入返回空串', () => {
    expect(htmlToText('')).toBe('')
    expect(htmlToText(undefined as unknown as string)).toBe('')
  })
})

describe('parseDuration', () => {
  it.each([
    ['3723', 3723],
    ['3723.4', 3723],
    ['62:03', 3723],
    ['1:02:03', 3723],
    ['01:02:03', 3723],
    [1800, 1800],
    ['', 0],
    ['abc', 0],
    ['1:2:3:4', 0],
    ['-5', 0],
    [null, 0]
  ])('parseDuration(%s) => %s', (input, expected) => {
    expect(parseDuration(input)).toBe(expected)
  })
})

describe('parseDateLoose', () => {
  it('解析 RFC822 与 ISO 时间', () => {
    expect(parseDateLoose('Mon, 17 Nov 2025 10:00:00 GMT')).toBe(Date.parse('Mon, 17 Nov 2025 10:00:00 GMT'))
    expect(parseDateLoose('2025-11-17T10:00:00Z')).toBe(Date.parse('2025-11-17T10:00:00Z'))
  })

  it('非法时间返回 fallback', () => {
    expect(parseDateLoose('not a date', 42)).toBe(42)
    expect(parseDateLoose(undefined, 7)).toBe(7)
  })

  it('容忍缺少星期的格式', () => {
    expect(parseDateLoose('17 Nov 2025 10:00:00 +0800')).toBeGreaterThan(0)
  })
})

describe('truncate', () => {
  it('超出长度时截断并加省略号', () => {
    expect(truncate('abcdef', 4)).toBe('abc…')
    expect(truncate('abc', 4)).toBe('abc')
  })
})
