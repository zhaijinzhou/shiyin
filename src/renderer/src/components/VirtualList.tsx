import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEventHandler,
  type WheelEventHandler
} from 'react'
import { computeVirtualWindow, offsetForIndex } from '@shared/virtual-list'

export interface VirtualListHandle {
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void
  getElement: () => HTMLDivElement | null
}

export interface VirtualListProps<T> {
  items: readonly T[]
  estimatedItemHeight: number
  gap?: number
  overscan?: number
  /** 条目数不超过此阈值时直接全量渲染，避免小列表引入任何占位开销。 */
  virtualizeThreshold?: number
  className?: string
  getKey: (item: T, index: number) => string | number
  renderItem: (item: T, index: number) => ReactNode
  onWheel?: WheelEventHandler<HTMLDivElement>
  onTouchMove?: TouchEventHandler<HTMLDivElement>
}

function findScrollContainer(element: HTMLElement): HTMLElement {
  const selfStyle = window.getComputedStyle(element)
  if (selfStyle.overflowY === 'auto' || selfStyle.overflowY === 'scroll') return element
  let parent = element.parentElement
  while (parent) {
    const style = window.getComputedStyle(parent)
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') return parent
    parent = parent.parentElement
  }
  return element
}

function VirtualListInner<T>(
  {
    items,
    estimatedItemHeight,
    gap = 0,
    overscan = 8,
    virtualizeThreshold = 80,
    className,
    getKey,
    renderItem,
    onWheel,
    onTouchMove
  }: VirtualListProps<T>,
  ref: React.ForwardedRef<VirtualListHandle>
): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const measuredRef = useRef<Map<number, number>>(new Map())
  const [measureVersion, setMeasureVersion] = useState(0)
  const [scrollState, setScrollState] = useState({ scrollTop: 0, viewportHeight: 600 })

  const shouldVirtualize = items.length > virtualizeThreshold

  // 当列表长度变化或数据源显著重置时清理越界测量缓存
  useEffect(() => {
    const map = measuredRef.current
    let trimmed = false
    for (const key of map.keys()) {
      if (key >= items.length) {
        map.delete(key)
        trimmed = true
      }
    }
    if (trimmed) setMeasureVersion((v) => v + 1)
  }, [items.length])

  const syncScrollMetrics = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    const scroller = findScrollContainer(el)
    let scrollTop = scroller.scrollTop
    if (scroller !== el) {
      // 计算列表顶部相对于滚动容器内容起点的偏移
      const scrollerRect = scroller.getBoundingClientRect()
      const listRect = el.getBoundingClientRect()
      const listOffsetInScroller = listRect.top - scrollerRect.top + scroller.scrollTop
      scrollTop = Math.max(0, scroller.scrollTop - listOffsetInScroller)
    }
    const viewportHeight = Math.max(200, scroller.clientHeight || window.innerHeight)
    setScrollState((prev) =>
      Math.abs(prev.scrollTop - scrollTop) < 8 && Math.abs(prev.viewportHeight - viewportHeight) < 8
        ? prev
        : { scrollTop, viewportHeight }
    )
  }, [])

  useEffect(() => {
    if (!shouldVirtualize) return
    const el = containerRef.current
    if (!el) return
    const scroller = findScrollContainer(el)
    let rafId: number | null = null
    const onScroll = (): void => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        syncScrollMetrics()
      })
    }
    syncScrollMetrics()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null
    ro?.observe(scroller)
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      ro?.disconnect()
    }
  }, [shouldVirtualize, syncScrollMetrics])

  const win = useMemo(() => {
    if (!shouldVirtualize) {
      return {
        startIndex: 0,
        endIndex: items.length - 1,
        topSpacer: 0,
        bottomSpacer: 0,
        totalHeight: 0
      }
    }
    // measureVersion 参与依赖以触发重算
    void measureVersion
    return computeVirtualWindow({
      count: items.length,
      scrollTop: scrollState.scrollTop,
      viewportHeight: scrollState.viewportHeight,
      estimatedItemHeight,
      gap,
      overscan,
      measuredHeights: measuredRef.current
    })
  }, [
    shouldVirtualize,
    items.length,
    scrollState.scrollTop,
    scrollState.viewportHeight,
    estimatedItemHeight,
    gap,
    overscan,
    measureVersion
  ])

  // 测量当前已渲染子项真实高度，写入缓存
  useLayoutEffect(() => {
    if (!shouldVirtualize) return
    const el = containerRef.current
    if (!el) return
    const nodes = el.querySelectorAll<HTMLElement>('[data-vindex]')
    let changed = false
    for (const node of nodes) {
      const idx = Number(node.dataset.vindex)
      if (!Number.isInteger(idx)) continue
      const h = node.getBoundingClientRect().height
      if (h > 0) {
        const prev = measuredRef.current.get(idx)
        if (prev === undefined || Math.abs(prev - h) > 1) {
          measuredRef.current.set(idx, h)
          changed = true
        }
      }
    }
    if (changed) setMeasureVersion((v) => v + 1)
  }, [shouldVirtualize, win.startIndex, win.endIndex, items])

  useImperativeHandle(
    ref,
    () => ({
      getElement: () => containerRef.current,
      scrollToIndex: (index: number, behavior: ScrollBehavior = 'smooth') => {
        const el = containerRef.current
        if (!el || index < 0 || index >= items.length) return
        const scroller = findScrollContainer(el)
        // 如果目标项已在 DOM 中，优先用真实 DOM rect 精准居中
        const existing = el.querySelector<HTMLElement>(`[data-vindex="${index}"]`)
        if (existing) {
          const scrollerRect = scroller.getBoundingClientRect()
          const targetRect = existing.getBoundingClientRect()
          const delta = targetRect.top - scrollerRect.top - scroller.clientHeight / 2 + targetRect.height / 2
          scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + delta), behavior })
          return
        }
        // 未渲染时使用偏移估算直达目标区域
        const { offset, height } = offsetForIndex({
          index,
          count: items.length,
          estimatedItemHeight,
          gap,
          measuredHeights: measuredRef.current
        })
        let baseOffset = 0
        if (scroller !== el) {
          const scrollerRect = scroller.getBoundingClientRect()
          const listRect = el.getBoundingClientRect()
          baseOffset = listRect.top - scrollerRect.top + scroller.scrollTop
        }
        const top = baseOffset + offset - scroller.clientHeight / 2 + height / 2
        scroller.scrollTo({ top: Math.max(0, top), behavior })
      }
    }),
    [items.length, estimatedItemHeight, gap]
  )

  const visibleIndices: number[] = []
  for (let i = win.startIndex; i <= win.endIndex; i += 1) visibleIndices.push(i)

  return (
    <div ref={containerRef} className={className} onWheel={onWheel} onTouchMove={onTouchMove}>
      {shouldVirtualize && win.topSpacer > 0 ? (
        <div aria-hidden="true" style={{ height: `${win.topSpacer}px`, flexShrink: 0 }} />
      ) : null}
      {visibleIndices.map((index) => {
        const item = items[index]
        return (
          <div key={getKey(item, index)} data-vindex={index} style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            {renderItem(item, index)}
          </div>
        )
      })}
      {shouldVirtualize && win.bottomSpacer > 0 ? (
        <div aria-hidden="true" style={{ height: `${win.bottomSpacer}px`, flexShrink: 0 }} />
      ) : null}
    </div>
  )
}

export const VirtualList = forwardRef(VirtualListInner) as <T>(
  props: VirtualListProps<T> & { ref?: React.Ref<VirtualListHandle> }
) => JSX.Element
