/** 自动备份的纯函数策略（便于测试）：命名、时间解析、淘汰选择。 */

export const AUTO_BACKUP_PREFIX = 'auto-'

export function formatAutoBackupName(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${AUTO_BACKUP_PREFIX}${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.json`
}

export function parseAutoBackupTime(fileName: string): number | null {
  const match = /^auto-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/.exec(fileName)
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  const time = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  ).getTime()
  return Number.isFinite(time) ? time : null
}

/** 选择需要删除的旧自动备份（保留最新 keep 个）。 */
export function selectAutoBackupEvictions(files: string[], keep: number): string[] {
  const entries = files
    .map((file) => ({ file, time: parseAutoBackupTime(file) }))
    .filter((entry): entry is { file: string; time: number } => entry.time !== null)
    .sort((a, b) => b.time - a.time)
  return entries.slice(Math.max(0, keep)).map((entry) => entry.file)
}


export type BackupKind = 'auto' | 'migration' | 'other'

/** 根据文件名判断备份类型。 */
export function classifyBackupFile(fileName: string): BackupKind {
  if (/^auto-\d{8}-\d{6}\.json$/.test(fileName)) return 'auto'
  if (/^library-.*\.json$/.test(fileName)) return 'migration'
  return 'other'
}

/** 备份文件大小展示（KB / MB）。 */
export function formatBackupBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
