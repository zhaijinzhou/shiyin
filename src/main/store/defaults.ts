import type { Settings } from '@shared/contracts'

/** 默认设置（REQ-12-001 / 12-002：全部落在本地，无需账号）。 */
export function defaultSettings(downloadDir: string): Settings {
  return {
    locale: 'zh-CN',
    theme: 'dark',
    accent: '#6c8cff',
    fontScale: 1,
    density: 'comfortable',
    skipBackSec: 15,
    skipForwardSec: 30,
    playbackRate: 1,
    volume: 0.9,
    muted: false,
    downloadDir,
    maxConcurrentDownloads: 2,
    autoDownloadNew: false,
    autoArchivePlayed: true,
  autoContinueNext: true,
  crossfadeSec: 0,
  eqPreset: 'flat',
  eqBands: [0, 0, 0, 0, 0],
  downloadSpeedLimitKbps: 0,
  voiceEnhance: false,
  skipSilence: false,
  skipSilenceThresholdDb: -38,
  skipSilenceMinSec: 1,
    refreshIntervalMin: 0,
    notifications: true,
    notificationSound: false,
    closeToTray: true,
    autoBackup: true,
    globalShortcuts: false,
    searchCountry: 'auto',
    episodeSortDesc: true,
    librarySort: 'recent',
    autoDeletePlayed: false,
    keepLatestDownloads: 0,
    maxDownloadStorageMB: 0,
    downloadScheduleEnabled: false,
    downloadScheduleStartHour: 23,
    downloadScheduleEndHour: 7,
    downloadScheduleRequireCharging: false
  }
}

export const ALLOWED_RATES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.5, 3]
export const ALLOWED_SKIP = [5, 10, 15, 20, 30, 45, 60]

/** 设置补丁的取值约束（防止渲染进程写入非法值）。 */
export function sanitizeSettingsPatch(patch: Partial<Settings>): Partial<Settings> {
  const output: Partial<Settings> = {}
  if (patch.locale === 'zh-CN' || patch.locale === 'en-US') output.locale = patch.locale
  if (patch.theme && ['system', 'light', 'dark', 'oled'].includes(patch.theme)) output.theme = patch.theme
  if (typeof patch.accent === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(patch.accent)) output.accent = patch.accent
  if (typeof patch.fontScale === 'number' && Number.isFinite(patch.fontScale)) {
    output.fontScale = clamp(patch.fontScale, 0.8, 1.4)
  }
  if (patch.density === 'comfortable' || patch.density === 'compact') output.density = patch.density
  if (typeof patch.skipBackSec === 'number' && ALLOWED_SKIP.includes(patch.skipBackSec)) output.skipBackSec = patch.skipBackSec
  if (typeof patch.skipForwardSec === 'number' && ALLOWED_SKIP.includes(patch.skipForwardSec)) output.skipForwardSec = patch.skipForwardSec
  if (typeof patch.playbackRate === 'number' && patch.playbackRate >= 0.5 && patch.playbackRate <= 3) {
    output.playbackRate = Math.round(patch.playbackRate * 10) / 10
  }
  if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) output.volume = clamp(patch.volume, 0, 1)
  if (typeof patch.muted === 'boolean') output.muted = patch.muted
  if (typeof patch.downloadDir === 'string' && patch.downloadDir.trim()) output.downloadDir = patch.downloadDir
  if (typeof patch.maxConcurrentDownloads === 'number') {
    output.maxConcurrentDownloads = Math.round(clamp(patch.maxConcurrentDownloads, 1, 6))
  }
  if (typeof patch.autoDownloadNew === 'boolean') output.autoDownloadNew = patch.autoDownloadNew
  if (typeof patch.autoArchivePlayed === 'boolean') output.autoArchivePlayed = patch.autoArchivePlayed
  if (typeof patch.autoContinueNext === 'boolean') output.autoContinueNext = patch.autoContinueNext
  if (typeof patch.downloadSpeedLimitKbps === 'number' && Number.isFinite(patch.downloadSpeedLimitKbps)) {
    output.downloadSpeedLimitKbps = Math.round(clamp(patch.downloadSpeedLimitKbps, 0, 102400))
  }
  if (typeof patch.crossfadeSec === 'number' && Number.isFinite(patch.crossfadeSec)) {
    output.crossfadeSec = clamp(patch.crossfadeSec, 0, 2)
  }
  if (patch.eqPreset && ['flat', 'voice', 'night', 'podcast', 'custom'].includes(patch.eqPreset)) {
    output.eqPreset = patch.eqPreset
  }
  if (Array.isArray(patch.eqBands) && patch.eqBands.length === 5) {
    output.eqBands = patch.eqBands.map((value: unknown) => clamp(Number(value), -12, 12))
  }
  if (typeof patch.voiceEnhance === 'boolean') output.voiceEnhance = patch.voiceEnhance
  if (typeof patch.skipSilence === 'boolean') output.skipSilence = patch.skipSilence
  if (typeof patch.skipSilenceThresholdDb === 'number' && Number.isFinite(patch.skipSilenceThresholdDb)) {
    output.skipSilenceThresholdDb = clamp(patch.skipSilenceThresholdDb, -60, -10)
  }
  if (typeof patch.skipSilenceMinSec === 'number' && Number.isFinite(patch.skipSilenceMinSec)) {
    output.skipSilenceMinSec = clamp(patch.skipSilenceMinSec, 0.5, 3)
  }
  if (typeof patch.refreshIntervalMin === 'number') {
    output.refreshIntervalMin = Math.round(clamp(patch.refreshIntervalMin, 0, 24 * 60))
  }
  if (typeof patch.notifications === 'boolean') output.notifications = patch.notifications
  if (typeof patch.notificationSound === 'boolean') output.notificationSound = patch.notificationSound
  if (typeof patch.closeToTray === 'boolean') output.closeToTray = patch.closeToTray
  if (typeof patch.autoBackup === 'boolean') output.autoBackup = patch.autoBackup
  if (typeof patch.globalShortcuts === 'boolean') output.globalShortcuts = patch.globalShortcuts
  if (patch.searchCountry && ['cn', 'us', 'auto'].includes(patch.searchCountry)) output.searchCountry = patch.searchCountry
  if (typeof patch.episodeSortDesc === 'boolean') output.episodeSortDesc = patch.episodeSortDesc
  if (patch.librarySort && ['manual', 'recent', 'unplayed'].includes(patch.librarySort)) {
    output.librarySort = patch.librarySort
  }
  if (typeof patch.autoDeletePlayed === 'boolean') output.autoDeletePlayed = patch.autoDeletePlayed
  if (typeof patch.keepLatestDownloads === 'number') {
    output.keepLatestDownloads = Math.round(clamp(patch.keepLatestDownloads, 0, 1000))
  }
  if (typeof patch.maxDownloadStorageMB === 'number') {
    output.maxDownloadStorageMB = Math.round(clamp(patch.maxDownloadStorageMB, 0, 102400))
  }
  if (typeof patch.downloadScheduleEnabled === 'boolean') output.downloadScheduleEnabled = patch.downloadScheduleEnabled
  if (typeof patch.downloadScheduleStartHour === 'number') {
    output.downloadScheduleStartHour = Math.round(clamp(patch.downloadScheduleStartHour, 0, 23))
  }
  if (typeof patch.downloadScheduleEndHour === 'number') {
    output.downloadScheduleEndHour = Math.round(clamp(patch.downloadScheduleEndHour, 0, 23))
  }
  if (typeof patch.downloadScheduleRequireCharging === 'boolean') {
    output.downloadScheduleRequireCharging = patch.downloadScheduleRequireCharging
  }
  return output
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
