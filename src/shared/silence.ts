/**
 * 跳过静音（REQ-04-001）——检测与决策逻辑（纯函数）。
 *
 * 仅用于本地/已下载音频（Web Audio 图，见 docs/19/ADR-042）；远程流直连无分析器，自动忽略。
 *
 * 策略：
 * - 每 ~100ms 读取 AnalyserNode 时域数据计算 RMS(dBFS)；
 * - 低于阈值开始累计静音时长；达到「最短静音」后向前快进（压缩静音段）；
 * - 快进步长 = min(累计静音时长, maxSkipSec)，时间轴连续（只改播放位置、不改语速）；
 * - 播放位置回退（用户 seek）或检测到声音时重置累计；
 * - 接近结尾（<0.5s）不跳，避免跳出集尾。
 */
export interface SilenceDetectorOptions {
  /** 判定为静音的阈值（dBFS，例如 -38）。缺省用 SILENCE_DEFAULTS。 */
  thresholdDb?: number
  /** 最短静音时长（秒）才触发快进。缺省用 SILENCE_DEFAULTS。 */
  minSilenceSec?: number
  /** 单次最多快进的秒数（防止一次跳太远）。 */
  maxSkipSec?: number
}

export const SILENCE_DEFAULTS: Required<SilenceDetectorOptions> = {
  thresholdDb: -38,
  minSilenceSec: 1,
  maxSkipSec: 2
}

export interface SilenceState {
  /** 已连续静音时长（秒）。 */
  silentSec: number
  /** 上次检测到的播放位置（用于计算 delta 与识别 seek）。 */
  lastPositionSec: number
}

export const INITIAL_SILENCE_STATE: SilenceState = { silentSec: 0, lastPositionSec: 0 }

/** RMS → dBFS；0/非法值返回 -Infinity（视为完全静音）。 */
export function rmsToDb(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return Number.NEGATIVE_INFINITY
  return 20 * Math.log10(rms)
}

/**
 * 根据一次采样更新静音检测状态，并可能返回快进目标。
 * @returns state：新状态；skipToSec：需要 seek 到的位置（null 表示不跳）。
 */
export function detectSilenceSkip(input: {
  rmsDb: number
  positionSec: number
  durationSec: number
  state: SilenceState
  options?: SilenceDetectorOptions
}): { state: SilenceState; skipToSec: number | null } {
  const options = { ...SILENCE_DEFAULTS, ...(input.options ?? {}) }
  const position = Math.max(0, Number.isFinite(input.positionSec) ? input.positionSec : 0)
  const duration = Number.isFinite(input.durationSec) ? input.durationSec : 0
  const previous = input.state

  // 用户 seek 或时间戳异常（回退/大跳）→ 重新累计
  let silentSec = previous.silentSec
  const delta = position - previous.lastPositionSec
  if (delta < -0.05 || delta > 2.5) silentSec = 0
  else if (delta > 1e-3) silentSec += delta

  if (!(input.rmsDb < options.thresholdDb)) {
    return { state: { silentSec: 0, lastPositionSec: position }, skipToSec: null }
  }

  // 接近结尾不跳（避免跳出结尾）
  if (duration > 0 && position >= duration - 0.5) {
    return { state: { silentSec, lastPositionSec: position }, skipToSec: null }
  }

  const threshold = Math.max(0.2, options.minSilenceSec)
  if (silentSec >= threshold) {
    const step = Math.max(0.2, Math.min(silentSec, options.maxSkipSec ?? 2))
    const target = duration > 0 ? Math.min(duration - 0.4, position + step) : position + step
    if (target > position + 0.1) {
      // 保持「仍处于静音」状态：若跳过后仍是静音，下次检测会继续压缩，而不是重新累计 1s
      return {
        state: { silentSec: Math.min(silentSec, options.maxSkipSec ?? 2), lastPositionSec: target },
        skipToSec: target
      }
    }
  }
  return { state: { silentSec, lastPositionSec: position }, skipToSec: null }
}
