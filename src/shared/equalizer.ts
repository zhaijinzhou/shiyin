/**
 * 均衡器预设（REQ-04-002）。
 *
 * 仅对「已下载/本地音频」生效（Web Audio 图，见 docs/19/ADR-042）；
 * 远程流直连输出，均衡器自动忽略（UI 明确提示）。
 *
 * 5 段 peaking：60 / 230 / 910 / 3600 / 14000 Hz，增益单位 dB（-12..+12）。
 * 预设切换只改 BiquadFilter 的 gain（setTargetAtTime），不重载音频、不重置进度。
 */
import type { EqPresetId } from './contracts'

export type { EqPresetId }

export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const
export const EQ_MAX_GAIN_DB = 12
export const EQ_MIN_GAIN_DB = -12

export interface EqPreset {
  id: EqPresetId
  /** i18n key 后缀：settings.eqPreset.<id> */
  label: string
  /** 5 段增益 dB（顺序对应 EQ_FREQUENCIES）。 */
  bands: number[]
}

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', label: 'settings.eqPreset.flat', bands: [0, 0, 0, 0, 0] },
  // 人声增强：提升中高频清晰度，略降低频
  { id: 'voice', label: 'settings.eqPreset.voice', bands: [-3, 1, 4, 3, 0] },
  // 夜间：压低低频轰鸣与高频刺耳，适合小音量
  { id: 'night', label: 'settings.eqPreset.night', bands: [-6, -3, 0, 1, -4] },
  // 播客：突出人声中频、抑制低频
  { id: 'podcast', label: 'settings.eqPreset.podcast', bands: [-4, 0, 3, 2, -1] },
  { id: 'custom', label: 'settings.eqPreset.custom', bands: [0, 0, 0, 0, 0] }
]

export function isEqPresetId(value: unknown): value is EqPresetId {
  return typeof value === 'string' && EQ_PRESETS.some((preset) => preset.id === value)
}

export function clampEqGainDb(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(EQ_MAX_GAIN_DB, Math.max(EQ_MIN_GAIN_DB, value))
}

/** dB → 线性增益（BiquadFilter.gain 用 dB，但测试/调试需要线性值时使用）。 */
export function dbToGain(db: number): number {
  return Number(Math.pow(10, clampEqGainDb(db) / 20).toFixed(6))
}

/**
 * 解析当前生效的 5 段增益：
 * - 预设：取预设 bands；
 * - custom：使用用户 bands，长度不足补 0、超出截断，逐段钳制；
 * - 非法预设：回退 flat（并在返回中标记 fallback，供 UI 提示）。
 */
export function resolveEqBands(input: { preset: unknown; customBands?: unknown[] }): {
  bands: number[]
  preset: EqPresetId
  fallback: boolean
} {
  if (!isEqPresetId(input.preset)) {
    return { bands: [0, 0, 0, 0, 0], preset: 'flat', fallback: true }
  }
  if (input.preset === 'custom') {
    const source = Array.isArray(input.customBands) ? input.customBands : []
    const bands = EQ_FREQUENCIES.map((_, index) => clampEqGainDb(Number(source[index] ?? 0)))
    return { bands, preset: 'custom', fallback: false }
  }
  const preset = EQ_PRESETS.find((item) => item.id === input.preset) as EqPreset
  return { bands: preset.bands.map((value) => clampEqGainDb(value)), preset: preset.id, fallback: false }
}

/** 预设是否全部为 0（flat）。 */
export function isFlatBands(bands: number[]): boolean {
  return bands.every((value) => Math.abs(value) < 0.01)
}
