import { translate } from './i18n'

/**
 * 睡眠定时（REQ-03-010）纯逻辑：只描述「选项 → 秒数」与剩余时间文案，
 * 倒计时由渲染层 PlayerProvider 用 setInterval 驱动，便于单测与跨端复用。
 */

export type SleepTimerMode = 'off' | 'timer' | 'endOfEpisode'

export interface SleepPreset {
  /** 分钟数；endOfEpisode 专门表示「本集结束」。 */
  minutes: number | 'end'
  labelKey: string
}

export const SLEEP_PRESETS: SleepPreset[] = [
  { minutes: 15, labelKey: 'sleep.15' },
  { minutes: 30, labelKey: 'sleep.30' },
  { minutes: 45, labelKey: 'sleep.45' },
  { minutes: 60, labelKey: 'sleep.60' },
  { minutes: 'end', labelKey: 'sleep.endOfEpisode' }
]

export function minutesToSeconds(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0
  return Math.round(minutes * 60)
}

/** 倒计时文案：60 → "1:00"，15 → "0:15"。 */
export function formatSleepRemaining(totalSeconds: number): string {
  const total = Math.max(0, Math.round(totalSeconds))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${`${seconds}`.padStart(2, '0')}`
}

/** 播放条上的睡眠定时状态文案（如「30 分」/「本集结束」/「1:42」）。 */
export function sleepStatusLabel(
  mode: SleepTimerMode,
  remainingSeconds: number,
  presetMinutes: number | 'end' | null,
  locale: 'zh-CN' | 'en-US' = 'zh-CN'
): string {
  if (mode === 'off') return translate(locale, 'sleep.off')
  if (mode === 'endOfEpisode') return translate(locale, 'sleep.endOfEpisode')
  if (presetMinutes === 'end' || presetMinutes === null) return formatSleepRemaining(remainingSeconds)
  return translate(locale, 'sleep.countdown', { t: formatSleepRemaining(remainingSeconds) })
}
