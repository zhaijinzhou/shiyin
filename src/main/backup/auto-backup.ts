/**
 * 播放库自动备份（维护向功能）。
 *
 * - 启动时、以及每 6 小时把 `<userData>/library.json` 复制到 `<userData>/backups/auto-YYYYMMDD-HHmmss.json`；
 * - 内容与最近一份自动备份相同则跳过（避免重复）；
 * - 仅保留最近 7 份自动备份；迁移备份（library-*.json）不参与清理；
 * - 设置关闭（autoBackup=false）时不执行。
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { formatAutoBackupName, selectAutoBackupEvictions } from '@shared/backup'
import type { Settings } from '@shared/contracts'

export interface AutoBackupOptions {
  dataDir: string
  getSettings: () => Settings
  keep?: number
  now?: () => Date
}

export class AutoBackupService {
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly backupDir: string
  private readonly libraryFile: string
  private readonly keep: number
  private readonly now: () => Date

  constructor(private readonly options: AutoBackupOptions) {
    this.backupDir = join(options.dataDir, 'backups')
    this.libraryFile = join(options.dataDir, 'library.json')
    this.keep = options.keep ?? 7
    this.now = options.now ?? (() => new Date())
  }

  /** 执行一次自动备份（内容未变化则跳过）。返回是否写入新备份。 */
  runNow(): boolean {
    // 旧数据可能没有该字段：默认开启，仅显式 false 时关闭
    if (this.options.getSettings().autoBackup === false) return false
    if (!existsSync(this.libraryFile)) return false
    try {
      mkdirSync(this.backupDir, { recursive: true })
      const content = readFileSync(this.libraryFile)
      const hash = createHash('sha256').update(content).digest('hex')
      const files = readdirSync(this.backupDir).filter((name) => /^auto-.*\.json$/.test(name))
      const latest = files
        .map((file) => ({ file, time: statSync(join(this.backupDir, file)).mtimeMs }))
        .sort((a, b) => b.time - a.time)[0]
      if (latest) {
        const latestHash = createHash('sha256').update(readFileSync(join(this.backupDir, latest.file))).digest('hex')
        if (latestHash === hash) return false
      }
      const target = join(this.backupDir, formatAutoBackupName(this.now()))
      copyFileSync(this.libraryFile, `${target}.tmp`)
      renameSync(`${target}.tmp`, target)
      for (const file of selectAutoBackupEvictions(files, this.keep)) {
        try {
          unlinkSync(join(this.backupDir, file))
        } catch {
          /* ignore */
        }
      }
      return true
    } catch (error) {
      console.error('[auto-backup] failed', error)
      return false
    }
  }

  start(): void {
    this.runNow()
    this.timer = setInterval(() => this.runNow(), 6 * 60 * 60 * 1000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
