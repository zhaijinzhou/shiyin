/**
 * 主进程日志采集（诊断导出用）：拦截 console + 未捕获异常，保留最近 300 条。
 * 独立模块，避免 index ↔ ipc 循环依赖。
 */
import { createLogBuffer, formatLogEntries } from '@shared/log-buffer'

const buffer = createLogBuffer(300)
let installed = false

export function installLogCapture(): void {
  if (installed) return
  installed = true
  const targets = [
    ['log', 'info'],
    ['info', 'info'],
    ['warn', 'warn'],
    ['error', 'error']
  ] as const
  for (const [method, level] of targets) {
    const original = console[method].bind(console)
    console[method] = (...args: unknown[]): void => {
      original(...args)
      try {
        buffer.push(
          level,
          args
            .map((value) =>
              typeof value === 'string'
                ? value
                : value instanceof Error
                  ? value.stack ?? value.message
                  : JSON.stringify(value)
            )
            .join(' ')
        )
      } catch {
        /* ignore */
      }
    }
  }
  process.on('uncaughtException', (error) => console.error('[uncaughtException]', error))
  process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason))
}

export function mainLogs(): string[] {
  return formatLogEntries(buffer.snapshot())
}
