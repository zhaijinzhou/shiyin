/**
 * 下载限速（REQ-05-004）——全局令牌桶。
 *
 * 所有并发下载共享同一个限速器（`DownloadManager` 单例），
 * 在写入每个网络分块前 `await consume(bytes)`，从而限制总带宽而非单任务。
 *
 * 单位：bytes/秒；`0` 表示不限速。默认桶容量 = 1 秒额度，
 * 允许短时突发（避免小分块把速度压得过碎），长时间平均速率≈limit。
 *
 * `now`/`wait` 可注入，便于用虚拟时钟做确定性单测（真实实现用 Date.now + setTimeout）。
 */
export type SpeedLimiterWait = (ms: number) => Promise<void>

export class SpeedLimiter {
  private limitBytesPerSecond: number
  private tokens: number
  private lastRefillAt: number
  private readonly now: () => number
  private readonly wait: SpeedLimiterWait

  constructor(options: { bytesPerSecond?: number; now?: () => number; wait?: SpeedLimiterWait } = {}) {
    this.limitBytesPerSecond = Math.max(0, options.bytesPerSecond ?? 0)
    this.now = options.now ?? (() => Date.now())
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.lastRefillAt = this.now()
    this.tokens = this.capacity()
  }

  get limit(): number {
    return this.limitBytesPerSecond
  }

  get unlimited(): boolean {
    return this.limitBytesPerSecond <= 0
  }

  /** 运行时调整限速（设置页修改后立即生效；0=不限速）。 */
  setLimit(bytesPerSecond: number): void {
    const next = Math.max(0, Number.isFinite(bytesPerSecond) ? bytesPerSecond : 0)
    if (next === this.limitBytesPerSecond) return
    this.refill()
    this.limitBytesPerSecond = next
    // 调整后按新容量裁剪/回填，避免切到不限速后仍被旧桶拖慢
    this.lastRefillAt = this.now()
    this.tokens = Math.min(this.capacity(), Math.max(0, this.tokens))
  }

  /** 消耗 bytes 的发送额度；超出桶容量时等待，直到产生足够令牌。 */
  async consume(bytes: number): Promise<void> {
    if (this.unlimited || bytes <= 0) return
    let remaining = bytes
    while (remaining > 0) {
      this.refill()
      if (this.tokens >= remaining) {
        this.tokens -= remaining
        return
      }
      // 先花掉桶内已有额度，再为剩余部分等待相应时长（等待期间会补充令牌）
      if (this.tokens > 0) {
        remaining -= this.tokens
        this.tokens = 0
      }
      const waitMs = Math.max(1, Math.ceil((remaining / this.limitBytesPerSecond) * 1000))
      await this.wait(waitMs)
    }
  }

  private capacity(): number {
    return this.unlimited ? 0 : Math.max(8192, this.limitBytesPerSecond)
  }

  private refill(): void {
    if (this.unlimited) {
      this.lastRefillAt = this.now()
      return
    }
    const now = this.now()
    const elapsed = Math.max(0, now - this.lastRefillAt)
    if (elapsed > 0) {
      this.tokens = Math.min(this.capacity(), this.tokens + (elapsed * this.limitBytesPerSecond) / 1000)
      this.lastRefillAt = now
    }
  }
}
