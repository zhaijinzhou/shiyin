/**
 * 音量渐变（REQ-04-004 淡入淡出）。
 *
 * 不依赖 Web Audio：直接对 `HTMLAudioElement.volume` 分步渐变，
 * 避免跨域 MediaElementSource 造成的静音/路由风险；代价是无法做
 * 两集音频真正重叠的「交叉渐变」，只做淡出→切换→淡入（已能满足 AC 的无爆音要求）。
 */
export interface FadePlan {
  /** 每一步的目标音量（含最终值），单调趋近 target。 */
  steps: number[]
  /** 每步间隔（毫秒）。 */
  intervalMs: number
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/**
 * 生成从 from 到 to 的音量渐变步骤。
 * - durationMs <= 0 或数据非法：直接返回 [to]（立即切换）；
 * - 步骤数 = ceil(duration/interval)，至少 1；最后一步精确等于 to。
 */
export function buildFadePlan(from: number, to: number, durationMs: number, intervalMs = 30): FadePlan {
  const start = clampVolume(from)
  const target = clampVolume(to)
  const interval = Math.max(10, Math.round(intervalMs))
  const duration = Math.max(0, durationMs)
  if (duration === 0 || start === target) return { steps: [target], intervalMs: interval }
  const stepCount = Math.max(1, Math.ceil(duration / interval))
  const steps: number[] = []
  for (let index = 1; index <= stepCount; index += 1) {
    const ratio = index / stepCount
    steps.push(Number((start + (target - start) * ratio).toFixed(4)))
  }
  steps[steps.length - 1] = target
  return { steps, intervalMs: interval }
}
