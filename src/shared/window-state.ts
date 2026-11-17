/**
 * 窗口位置/大小恢复（REQ-11-007 高 DPI / 多显示器）。
 *
 * 多显示器下坐标可能为负，显示器也可能在两次启动之间被拔掉/改变分辨率。
 * 纯函数负责：
 * - 钳制最小尺寸与工作区；
 * - 只有「足够可见」（窗口面积 ≥35% 落在某个显示器工作区）才恢复旧位置；
 * - 否则回退到主屏居中默认值，避免窗口出现在屏幕外。
 *
 * 高 DPI 缩放由 Chromium/Electron 自动按 `devicePixelRatio` 处理，
 * 这里只处理逻辑坐标（DIP）。
 */
export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

export const MIN_MAIN_SIZE = { width: 1024, height: 680 } as const
export const DEFAULT_MAIN_SIZE = { width: 1280, height: 860 } as const
/** 窗口面积需有多少落在某显示器上才认为「可见」。 */
export const MIN_VISIBLE_RATIO = 0.35

function sanitizeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function intersectionArea(a: WindowBounds, b: WorkArea): number {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const width = right - left
  const height = bottom - top
  return width > 0 && height > 0 ? width * height : 0
}

/** 窗口落在某个显示器工作区内的面积占窗口面积的比例（0..1）。 */
export function visibleRatio(bounds: WindowBounds, workAreas: WorkArea[]): number {
  const area = Math.max(1, bounds.width * bounds.height)
  return Math.min(1, Math.max(0, ...workAreas.map((areaRect) => intersectionArea(bounds, areaRect) / area)))
}

/** 窗口是否在任一显示器上足够可见。 */
export function isVisibleOnAnyDisplay(bounds: WindowBounds, workAreas: WorkArea[], minRatio = MIN_VISIBLE_RATIO): boolean {
  return visibleRatio(bounds, workAreas) >= minRatio
}

/** 把窗口尺寸/位置钳制到一个显示器工作区内（保持左上角尽量贴近原位置）。 */
export function clampBoundsToWorkArea(bounds: WindowBounds, workArea: WorkArea, min = MIN_MAIN_SIZE): WindowBounds {
  // 显示器工作区可能小于最小窗口尺寸（小屏/缩放）：此时以工作区为准，避免窗口超出屏幕
  const width = Math.round(Math.min(workArea.width, Math.max(min.width, bounds.width)))
  const height = Math.round(Math.min(workArea.height, Math.max(min.height, bounds.height)))
  const maxX = workArea.x + Math.max(0, workArea.width - width)
  const maxY = workArea.y + Math.max(0, workArea.height - height)
  return {
    x: Math.round(Math.min(maxX, Math.max(workArea.x, bounds.x))),
    y: Math.round(Math.min(maxY, Math.max(workArea.y, bounds.y))),
    width,
    height
  }
}

/** 主屏居中默认窗口。 */
export function centerInWorkArea(workArea: WorkArea, size = DEFAULT_MAIN_SIZE): WindowBounds {
  const width = Math.max(MIN_MAIN_SIZE.width, Math.min(size.width, workArea.width))
  const height = Math.max(MIN_MAIN_SIZE.height, Math.min(size.height, workArea.height))
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height
  }
}

/**
 * 恢复主窗口 bounds：
 * 1. 有合法保存值且足够可见 → 钳制到其所在的显示器；
 * 2. 否则回退主屏居中（避免屏幕外/尺寸过小）。
 */
export function restoreMainBounds(
  saved: Partial<WindowBounds> | null | undefined,
  workAreas: WorkArea[],
  fallbackSize = DEFAULT_MAIN_SIZE
): WindowBounds {
  const primary = workAreas[0] ?? { x: 0, y: 0, width: 1920, height: 1080 }
  const fallback = centerInWorkArea(primary, fallbackSize)
  if (!saved) return fallback
  const bounds: WindowBounds = {
    x: sanitizeNumber(saved.x, fallback.x),
    y: sanitizeNumber(saved.y, fallback.y),
    width: sanitizeNumber(saved.width, fallback.width),
    height: sanitizeNumber(saved.height, fallback.height)
  }
  if (bounds.width < MIN_MAIN_SIZE.width || bounds.height < MIN_MAIN_SIZE.height) return fallback
  if (!isVisibleOnAnyDisplay(bounds, workAreas)) return fallback
  let best = workAreas[0] ?? primary
  let bestArea = -1
  for (const workArea of workAreas) {
    const area = intersectionArea(bounds, workArea)
    if (area > bestArea) {
      bestArea = area
      best = workArea
    }
  }
  return clampBoundsToWorkArea(bounds, best)
}
