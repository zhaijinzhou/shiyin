/**
 * 下载计划（REQ-05-009）。
 *
 * 纯函数：把「计划窗口 + 充电要求 + 当前时间/电源状态」映射为是否允许开始下载。
 * 窗口支持跨午夜（如 23:00–07:00）；电源状态不可读（`onBatteryPower === null`）
 * 时按「不满足条件」处理并给出原因，符合验收条件。
 */

export interface DownloadSchedule {
  enabled: boolean
  /** 开始小时（含），0–23。 */
  startHour: number
  /** 结束小时（不含），0–23；小于开始小时表示跨午夜。 */
  endHour: number
  /** 仅充电时下载。 */
  requireCharging: boolean
}

export type ScheduleBlockReason = 'disabled' | 'outside-window' | 'on-battery' | 'power-unknown'

export interface ScheduleEvaluation {
  allowed: boolean
  reason: 'ok' | ScheduleBlockReason
}

export interface ScheduleContext {
  now: Date
  /** true=电池供电，false=接通电源，null=不可读。 */
  onBatteryPower: boolean | null
}

export function defaultDownloadSchedule(): DownloadSchedule {
  return { enabled: false, startHour: 23, endHour: 7, requireCharging: false }
}

/** 判断当前小时是否在计划窗口内（支持跨午夜；start === end 视为全天）。 */
export function isWithinWindow(startHour: number, endHour: number, now: Date): boolean {
  const start = ((Math.round(startHour) % 24) + 24) % 24
  const end = ((Math.round(endHour) % 24) + 24) % 24
  const hour = now.getHours()
  if (start === end) return true
  if (start < end) return hour >= start && hour < end
  return hour >= start || hour < end
}

export function evaluateDownloadSchedule(schedule: DownloadSchedule, context: ScheduleContext): ScheduleEvaluation {
  if (!schedule.enabled) return { allowed: true, reason: 'ok' }
  if (!isWithinWindow(schedule.startHour, schedule.endHour, context.now)) {
    return { allowed: false, reason: 'outside-window' }
  }
  if (schedule.requireCharging) {
    if (context.onBatteryPower === null) return { allowed: false, reason: 'power-unknown' }
    if (context.onBatteryPower) return { allowed: false, reason: 'on-battery' }
  }
  return { allowed: true, reason: 'ok' }
}
