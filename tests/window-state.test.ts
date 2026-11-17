import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAIN_SIZE,
  MIN_MAIN_SIZE,
  centerInWorkArea,
  clampBoundsToWorkArea,
  isVisibleOnAnyDisplay,
  restoreMainBounds,
  visibleRatio
} from '../src/shared/window-state'

const primary = { x: 0, y: 0, width: 1920, height: 1080 }
const secondary = { x: 1920, y: 0, width: 1600, height: 900 }

describe('窗口位置/大小恢复（REQ-11-007）', () => {
  it('主屏居中默认尺寸', () => {
    const bounds = centerInWorkArea(primary)
    expect(bounds).toMatchObject({ x: 320, y: 110, width: DEFAULT_MAIN_SIZE.width, height: DEFAULT_MAIN_SIZE.height })
  })

  it('保存值可见时恢复到原显示器并钳制尺寸', () => {
    const saved = { x: 2000, y: 50, width: 1400, height: 800 }
    const restored = restoreMainBounds(saved, [primary, secondary])
    expect(restored.x).toBeGreaterThanOrEqual(secondary.x)
    expect(restored.width).toBeLessThanOrEqual(secondary.width)
    expect(restored).toMatchObject({ x: 2000, y: 50, width: 1400, height: 800 })
  })

  it('窗口完全在屏幕外/显示器被拔掉 → 回退主屏居中', () => {
    const offscreen = { x: 5000, y: 200, width: 1280, height: 860 }
    expect(isVisibleOnAnyDisplay(offscreen, [primary, secondary])).toBe(false)
    expect(restoreMainBounds(offscreen, [primary])).toMatchObject(centerInWorkArea(primary))
  })

  it('部分可见按 35% 阈值判定；阈值达标则保留并钳制回工作区', () => {
    // 跨主/副屏：约 90% 落在副屏 → 恢复并钳制到副屏工作区
    const mostlyVisible = { x: 1800, y: 100, width: 1280, height: 860 }
    expect(visibleRatio(mostlyVisible, [primary, secondary])).toBeGreaterThan(0.35)
    const restored = restoreMainBounds(mostlyVisible, [primary, secondary])
    expect(restored.x).toBeGreaterThanOrEqual(secondary.x)
    expect(restored.x + restored.width).toBeLessThanOrEqual(secondary.x + secondary.width + 0.001)
    expect(restored.y + restored.height).toBeLessThanOrEqual(secondary.y + secondary.height + 0.001)
  })

  it('尺寸小于最小值或非法值 → 回退默认', () => {
    expect(restoreMainBounds({ x: 10, y: 10, width: 100, height: 100 }, [primary])).toMatchObject(centerInWorkArea(primary))
    expect(restoreMainBounds({ x: Number.NaN, y: 10, width: Number.NaN, height: 0 }, [primary])).toMatchObject(centerInWorkArea(primary))
    expect(restoreMainBounds(null, [primary])).toMatchObject(centerInWorkArea(primary))
  })

  it('显示器工作区小于最小窗口尺寸时，尺寸钳制到工作区且位置不越界', () => {
    const tiny = { x: -800, y: 0, width: 900, height: 600 }
    const clamped = clampBoundsToWorkArea({ x: -900, y: 0, width: 1280, height: 860 }, tiny)
    expect(clamped).toMatchObject({ width: 900, height: 600, x: tiny.x, y: tiny.y })
    expect(MIN_MAIN_SIZE.width).toBe(1024)
  })
})
