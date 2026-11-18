/** 主进程日志环形缓冲（诊断导出用；纯函数便于测试）。 */

export interface LogEntry {
  time: string
  level: 'info' | 'warn' | 'error'
  message: string
}

export interface LogBuffer {
  push(level: LogEntry['level'], message: string, now?: Date): void
  snapshot(): LogEntry[]
  size(): number
}

/** 创建固定容量的日志缓冲（超过容量丢弃最旧）。 */
export function createLogBuffer(limit = 300): LogBuffer {
  const entries: LogEntry[] = []
  return {
    push(level, message, now = new Date()) {
      entries.push({ time: now.toISOString(), level, message: String(message).slice(0, 2000) })
      while (entries.length > limit) entries.shift()
    },
    snapshot() {
      return [...entries]
    },
    size() {
      return entries.length
    }
  }
}

/** 把日志条目格式化为单行文本（导出/展示用）。 */
export function formatLogEntries(entries: LogEntry[]): string[] {
  return entries.map((entry) => `${entry.time} [${entry.level}] ${entry.message}`)
}
