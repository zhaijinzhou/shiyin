import { describe, expect, it } from 'vitest'
import { buildDiagnostics, buildDiagnosticsSummary, type DiagnosticsInput } from '../src/shared/diagnostics'

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    build: { buildTime: '2026-11-18T00:00:00.000Z', commit: 'abc1234', tag: 'REL-0.5.15' },
    appVersion: '0.5.13',
    electronVersion: '33.4.11',
    chromeVersion: '130.0.6723.191',
    nodeVersion: '20.0.0',
    platform: 'win32',
    arch: 'x64',
    osRelease: '10.0.26100',
    schemaVersion: 5,
    counts: { podcasts: 6, episodes: 22, notes: 3, history: 16, downloads: 4 },
    settings: { locale: 'zh-CN', autoBackup: true },
    paths: { userData: 'C:/data', downloadDir: 'C:/downloads' },
    libraryBytes: 72686,
    backups: [],
    asr: null,
    logs: ['2026-11-18T00:00:00.000Z [info] boot'],
    generatedAt: '2026-11-18T00:00:00.000Z',
    ...overrides
  }
}

describe('诊断信息导出', () => {
  it('包含应用/系统/数据概要', () => {
    const result = buildDiagnostics(input()) as Record<string, unknown>
    expect((result.app as { version: string }).version).toBe('0.5.13')
    expect((result.system as { platform: string }).platform).toBe('win32')
    expect((result.data as { schemaVersion: number }).schemaVersion).toBe(5)
    expect((result.data as { counts: { notes: number } }).counts.notes).toBe(3)
  })

  it('不包含笔记正文或音频内容字段', () => {
    const result = buildDiagnostics(input()) as Record<string, unknown>
    const text = JSON.stringify(result)
    expect(text).not.toContain('notesText')
    expect(text).not.toContain('audioUrl')
    expect(text).not.toContain('transcript')
  })

  it('设置原样保留非敏感项', () => {
    const result = buildDiagnostics(input()) as { settings: Record<string, unknown> }
    expect(result.settings.autoBackup).toBe(true)
    expect(result.settings.locale).toBe('zh-CN')
  })
})

describe('诊断摘要（剪贴板）', () => {
  it('包含版本/系统/数据规模与目录', () => {
    const summary = buildDiagnosticsSummary(input())
    expect(summary).toContain('拾音诊断摘要')
    expect(summary).toContain('0.5.13')
    expect(summary).toContain('win32 x64')
    expect(summary).toContain('6 节目 / 22 单集 / 3 笔记')
    expect(summary).toContain('C:/data')
  })

  it('汇总最近错误日志', () => {
    const summary = buildDiagnosticsSummary(
      input({ logs: ['2026-11-18T00:00:00.000Z [info] ok', '2026-11-18T00:01:00.000Z [error] boom'] })
    )
    expect(summary).toContain('最近错误: 1 条')
    expect(summary).toContain('- 2026-11-18T00:01:00.000Z [error] boom')
  })
})

describe('诊断中的构建信息', () => {
  it('包含构建时间/提交/标签', () => {
    const result = buildDiagnostics(input()) as { app: { buildTime: string; commit: string; tag: string } }
    expect(result.app.buildTime).toBe('2026-11-18T00:00:00.000Z')
    expect(result.app.commit).toBe('abc1234')
    expect(result.app.tag).toBe('REL-0.5.15')
  })
})
