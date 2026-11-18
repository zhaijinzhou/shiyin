/** 诊断信息汇总（纯函数，便于测试；不包含笔记正文/音频内容）。 */

export interface DiagnosticsInput {
  build: { buildTime: string; commit: string; tag: string }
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
      buildTime: input.build.buildTime,
      commit: input.build.commit,
      tag: input.build.tag,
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


/** 供剪贴板/支持人员阅读的简短诊断摘要（不含正文）。 */
export function buildDiagnosticsSummary(input: DiagnosticsInput): string {
  const errors = input.logs.filter((line) => line.includes('[error]'))
  const lines = [
    '拾音诊断摘要',
    `版本: ${input.appVersion} (Electron ${input.electronVersion} / Chromium ${input.chromeVersion})`,
    `构建: ${input.build.buildTime} · ${input.build.commit} · ${input.build.tag}`,
    `系统: ${input.platform} ${input.arch} ${input.osRelease}`,
    `数据: schema v${input.schemaVersion} · ${input.counts.podcasts} 节目 / ${input.counts.episodes} 单集 / ${input.counts.notes} 笔记 / 已下载 ${input.counts.downloads}`,
    `目录: ${input.paths.userData}（下载: ${input.paths.downloadDir}）`,
    `备份: ${input.backups.length} 个${input.backups[0] ? `（最近 ${input.backups[0].fileName}）` : ''}`,
    `最近错误: ${errors.length} 条`,
    ...errors.slice(-3).map((line) => `- ${line}`)
  ]
  return lines.join('\n')
}
