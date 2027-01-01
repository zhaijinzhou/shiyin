/**
 * 虚拟列表窗口计算纯函数（支持变高行测量缓存与精准滚动偏移）。
 */

export interface VirtualWindowInput {
  count: number
  scrollTop: number
  viewportHeight: number
  estimatedItemHeight: number
  gap?: number
  overscan?: number
  measuredHeights?: ReadonlyMap<number, number>
}

export interface VirtualWindow {
  startIndex: number
  endIndex: number
  topSpacer: number
  bottomSpacer: number
  totalHeight: number
}

function itemHeightAt(
  index: number,
  estimatedItemHeight: number,
  measuredHeights?: ReadonlyMap<number, number>
): number {
  const measured = measuredHeights?.get(index)
  return measured !== undefined && Number.isFinite(measured) && measured > 0 ? measured : estimatedItemHeight
}

/** 计算可见窗口 [startIndex, endIndex] 及前后占位高度。 */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const count = Math.max(0, Math.floor(input.count))
  if (count === 0) {
    return { startIndex: 0, endIndex: -1, topSpacer: 0, bottomSpacer: 0, totalHeight: 0 }
  }

  const estimated = Math.max(1, input.estimatedItemHeight)
  const gap = Math.max(0, input.gap ?? 0)
  const overscan = Math.max(0, Math.floor(input.overscan ?? 8))
  const scrollTop = Math.max(0, input.scrollTop)
  const viewportHeight = Math.max(1, input.viewportHeight)
  const measured = input.measuredHeights

  // 快速路径：尚未有任何实测高度时，直接 O(1) 计算
  if (!measured || measured.size === 0) {
    const stride = estimated + gap
    const totalHeight = count * estimated + Math.max(0, count - 1) * gap
    const rawStart = Math.min(count - 1, Math.floor(scrollTop / stride))
    const rawEnd = Math.min(count - 1, Math.ceil((scrollTop + viewportHeight) / stride))
    const startIndex = Math.max(0, rawStart - overscan)
    const endIndex = Math.max(startIndex, Math.min(count - 1, rawEnd + overscan))
    const topSpacer = startIndex > 0 ? startIndex * stride - gap : 0
    const remaining = count - 1 - endIndex
    const bottomSpacer = remaining > 0 ? remaining * stride - gap : 0
    return { startIndex, endIndex, topSpacer, bottomSpacer, totalHeight }
  }

  // 变高路径：累计偏移定位可见区间
  let offset = 0
  let rawStart = -1
  let rawEnd = count - 1
  const viewBottom = scrollTop + viewportHeight
  const offsets = new Float64Array(count)
  const heights = new Float64Array(count)

  for (let i = 0; i < count; i += 1) {
    const h = itemHeightAt(i, estimated, measured)
    offsets[i] = offset
    heights[i] = h
    const itemBottom = offset + h
    if (rawStart === -1 && itemBottom >= scrollTop) rawStart = i
    if (offset <= viewBottom) rawEnd = i
    offset = itemBottom + (i < count - 1 ? gap : 0)
  }

  const totalHeight = offset
  if (rawStart === -1) rawStart = count - 1

  const startIndex = Math.max(0, rawStart - overscan)
  const endIndex = Math.max(startIndex, Math.min(count - 1, rawEnd + overscan))

  const topSpacer = startIndex > 0 ? Math.max(0, offsets[startIndex] - gap) : 0
  const lastRenderedBottom = offsets[endIndex] + heights[endIndex]
  const bottomSpacer = endIndex < count - 1 ? Math.max(0, totalHeight - lastRenderedBottom - gap) : 0

  return { startIndex, endIndex, topSpacer, bottomSpacer, totalHeight }
}

/** 计算指定索引项距离列表顶部的偏移与高度（用于 scrollToIndex）。 */
export function offsetForIndex(input: {
  index: number
  count: number
  estimatedItemHeight: number
  gap?: number
  measuredHeights?: ReadonlyMap<number, number>
}): { offset: number; height: number } {
  const count = Math.max(0, Math.floor(input.count))
  if (count === 0) return { offset: 0, height: 0 }
  const target = Math.max(0, Math.min(count - 1, Math.floor(input.index)))
  const estimated = Math.max(1, input.estimatedItemHeight)
  const gap = Math.max(0, input.gap ?? 0)
  const measured = input.measuredHeights

  if (!measured || measured.size === 0) {
    return { offset: target * (estimated + gap), height: estimated }
  }

  let offset = 0
  for (let i = 0; i < target; i += 1) {
    offset += itemHeightAt(i, estimated, measured) + gap
  }
  return { offset, height: itemHeightAt(target, estimated, measured) }
}
