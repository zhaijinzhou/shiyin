import { describe, expect, it } from 'vitest'
import { SpeedLimiter } from '../src/main/download/speed-limit'

/** 虚拟时钟：wait(ms) 直接推进 now，不真正睡眠。 */
function virtualClock(start = 0) {
  let current = start
  const waits: number[] = []
  const now = (): number => current
  const wait = async (ms: number): Promise<void> => {
    waits.push(ms)
    current += ms
  }
  return { now, wait, waits, advance: (ms: number) => (current += ms), current: () => current }
}

describe('下载限速（REQ-05-004）', () => {
  it('0 = 不限速：立即放行且不安排等待', async () => {
    const clock = virtualClock()
    const limiter = new SpeedLimiter({ bytesPerSecond: 0, now: clock.now, wait: clock.wait })
    expect(limiter.unlimited).toBe(true)
    await limiter.consume(10 * 1024 * 1024)
    expect(clock.waits).toEqual([])
  })

  it('桶内额度直接放行，超出部分按速率等待', async () => {
    const clock = virtualClock()
    const limiter = new SpeedLimiter({ bytesPerSecond: 512 * 1024, now: clock.now, wait: clock.wait })
    // 桶容量 = 1s 额度（512KB），先消耗 100KB 立即返回
    await limiter.consume(100 * 1024)
    expect(clock.waits).toEqual([])
    // 再消耗 512KB：剩余额度 412KB，缺口 100KB → 等待 ~195ms
    await limiter.consume(512 * 1024)
    expect(clock.waits.length).toBe(1)
    expect(clock.waits[0]).toBeGreaterThan(150)
    expect(clock.waits[0]).toBeLessThan(260)
  })

  it('长时间平均速率约等于限速（1MB/s 传 3MB 约 2 秒额外等待）', async () => {
    const clock = virtualClock()
    const limiter = new SpeedLimiter({ bytesPerSecond: 1024 * 1024, now: clock.now, wait: clock.wait })
    const start = clock.current()
    for (let index = 0; index < 48; index += 1) await limiter.consume(64 * 1024)
    const elapsed = clock.current() - start
    // 桶容量 1MB 突发，剩余 2MB 需要约 2s
    expect(elapsed).toBeGreaterThanOrEqual(1700)
    expect(elapsed).toBeLessThanOrEqual(2300)
  })

  it('运行中调整限速：切到不限速后立即放行，调低后等待变长', async () => {
    const clock = virtualClock()
    const limiter = new SpeedLimiter({ bytesPerSecond: 1024 * 1024, now: clock.now, wait: clock.wait })
    limiter.setLimit(0)
    await limiter.consume(5 * 1024 * 1024)
    expect(clock.waits).toEqual([])

    limiter.setLimit(64 * 1024)
    await limiter.consume(256 * 1024)
    expect(clock.waits.length).toBeGreaterThan(0)
  })

  it('非法/负数限速安全归零（不限速），不抛异常', async () => {
    const clock = virtualClock()
    const limiter = new SpeedLimiter({ bytesPerSecond: -1, now: clock.now, wait: clock.wait })
    expect(limiter.limit).toBe(0)
    limiter.setLimit(Number.NaN)
    expect(limiter.limit).toBe(0)
    await limiter.consume(1024)
    expect(clock.waits).toEqual([])
  })
})
