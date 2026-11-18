/** 诊断信息汇总（纯函数，便于测试；不包含笔记正文/音频内容）。 */

export interface DiagnosticsInput {
  appVersion: string
  electronVersion: string
  chromeVersion: string
  nodeVersion: string
  platform: string
  arch: string
  osRelease: string
  schemaVersion: number
  counts: { podcasts: number; episodes: number; notes: number; history: number; downloads: number }
  settings: Record<string, unknown>
  paths: { userData: string; downloadDir: string }
  libraryBytes: number
  backups: Array<{ fileName: string; size: number; mtime: number; kind: string }>
  asr: unknown
  /** 最近的主进程日志（已截断；由调用方提供）。 */
  logs: string[]
  generatedAt: string
}

const SETTINGS_REDACT: string[] = []

/** 生成可导出的诊断对象（敏感字段不包含；设置只含非凭据项）。 */
export function buildDiagnostics(input: DiagnosticsInput): Record<string, unknown> {
  const settings: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input.settings)) {
    if (SETTINGS_REDACT.includes(key)) continue
    settings[key] = value
  }
  return {
    generatedAt: input.generatedAt,
    app: {
      version: input.appVersion,
      electron: input.electronVersion,
      chrome: input.chromeVersion,
      node: input.nodeVersion
    },
    system: {
      platform: input.platform,
      arch: input.arch,
      osRelease: input.osRelease
    },
    data: {
      schemaVersion: input.schemaVersion,
      counts: input.counts,
      libraryBytes: input.libraryBytes,
      paths: input.paths,
      backups: input.backups
    },
    asr: input.asr,
    logs: input.logs,
    settings
  }
}
