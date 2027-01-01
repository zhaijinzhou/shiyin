import { describe, expect, it } from 'vitest'
import { computeVirtualWindow, offsetForIndex } from '../src/shared/virtual-list'

describe('virtual-list 窗口与偏移计算', () => {
  it('空列表返回安全空区间', () => {
    const win = computeVirtualWindow({
      count: 0,
      scrollTop: 0,
      viewportHeight: 600,
      estimatedItemHeight: 50
    })
    expect(win).toEqual({ startIndex: 0, endIndex: -1, topSpacer: 0, bottomSpacer: 0, totalHeight: 0 })
  })

  it('固定高度快速路径在顶部与中部返回正确切片与占位', () => {
    const top = computeVirtualWindow({
      count: 1000,
      scrollTop: 0,
      viewportHeight: 500,
      estimatedItemHeight: 50,
      gap: 0,
      overscan: 2
    })
    expect(top.startIndex).toBe(0)
    expect(top.endIndex).toBe(12)
    expect(top.topSpacer).toBe(0)
    expect(top.bottomSpacer).toBe((1000 - 1 - 12) * 50)
    expect(top.totalHeight).toBe(50_000)

    const mid = computeVirtualWindow({
      count: 1000,
      scrollTop: 10_000,
      viewportHeight: 500,
      estimatedItemHeight: 50,
      gap: 0,
      overscan: 2
    })
    expect(mid.startIndex).toBe(198)
    expect(mid.endIndex).toBe(212)
    expect(mid.topSpacer).toBe(198 * 50)
    expect(mid.bottomSpacer).toBe((1000 - 1 - 212) * 50)
  })

  it('带 gap 时总高与前后占位精确守恒', () => {
    const count = 200
    const estimated = 40
    const gap = 6
    const win = computeVirtualWindow({
      count,
      scrollTop: 2300,
      viewportHeight: 400,
      estimatedItemHeight: estimated,
      gap,
      overscan: 3
    })
    const renderedCount = win.endIndex - win.startIndex + 1
    const renderedHeight = renderedCount * estimated + (renderedCount - 1) * gap
    const topGap = win.topSpacer > 0 ? gap : 0
    const bottomGap = win.bottomSpacer > 0 ? gap : 0
    expect(win.topSpacer + topGap + renderedHeight + bottomGap + win.bottomSpacer).toBe(win.totalHeight)
  })

  it('变高实测缓存下能正确累加偏移并定位可见窗口', () => {
    const measured = new Map<number, number>([
      [0, 120],
      [1, 80],
      [2, 200]
    ])
    const win = computeVirtualWindow({
      count: 100,
      scrollTop: 400,
      viewportHeight: 200,
      estimatedItemHeight: 50,
      gap: 0,
      overscan: 1,
      measuredHeights: measured
    })
    // 0: 0..120, 1: 120..200, 2: 200..400, 3: 400..450
    expect(win.startIndex).toBe(1) // rawStart=2 (itemBottom=400 >= 400), minus overscan 1 => 1
    expect(win.topSpacer).toBe(120)
    expect(win.totalHeight).toBe(120 + 80 + 200 + 97 * 50)
  })

  it('滚动超出末尾时仍返回有效末页区间', () => {
    const win = computeVirtualWindow({
      count: 50,
      scrollTop: 99_999,
      viewportHeight: 400,
      estimatedItemHeight: 50,
      overscan: 2
    })
    expect(win.endIndex).toBe(49)
    expect(win.bottomSpacer).toBe(0)
    expect(win.startIndex).toBe(47)
  })

  it('offsetForIndex 支持变高测量与边界钳制', () => {
    const measured = new Map<number, number>([
      [0, 100],
      [1, 60]
    ])
    expect(
      offsetForIndex({ index: 2, count: 10, estimatedItemHeight: 40, gap: 4, measuredHeights: measured })
    ).toEqual({ offset: 100 + 4 + 60 + 4, height: 40 })
    expect(
      offsetForIndex({ index: 999, count: 10, estimatedItemHeight: 40, gap: 4 })
    ).toEqual({ offset: 9 * 44, height: 40 })
  })
})
