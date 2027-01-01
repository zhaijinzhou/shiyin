import { app, clipboard, ipcMain, net, session, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  APP_NAME,
  IPC,
  type PlayerBroadcast,
  type PlayerCommand
} from '@shared/contracts'
import { classifyBackupFile } from '@shared/backup'
import { BUILD_INFO } from '@shared/build-info'
import { buildDiagnostics, buildDiagnosticsSummary } from '@shared/diagnostics'
import { normalizeXimalayaAudioUrl } from '@shared/media'
import { buildProgressExport } from '@shared/progress-export'
import { parseMigrationFile } from '../feed/migration'
import { AppError } from '../lib/errors'
import { mediaHeaderProfiles } from '../lib/media-headers'
import { isAllowedLocalFile } from '../lib/paths'
import { defaultSettings, sanitizeSettingsPatch } from '../store/defaults'
import { chooseFile, collectDiagnosticsInput, dateStamp, saveAs, type IpcRegistrar } from './helpers'

/** 注册设置、导入导出、诊断、备份、媒体探测、迷你播放器与窗口控制相关 IPC。 */
export function registerSystemIpc({ context, handle, afterWrite }: IpcRegistrar): void {
  const { store } = context

  /* ---------------- 设置 ---------------- */
  handle(IPC.settingsUpdate, async (input: { patch: Record<string, unknown> }) => {
    const patch = sanitizeSettingsPatch((input?.patch ?? {}) as never)
    const settings = store.updateSettings(patch)
    store.flushNow()
    afterWrite()
    context.onSettingsChanged?.(settings)
    return settings
  })
  handle(IPC.settingsReset, async () => {
    const defaults = defaultSettings(store.getSettings().downloadDir)
    store.updateSettings(defaults)
    store.flushNow()
    afterWrite()
    context.onSettingsChanged?.(defaults)
    return defaults
  })

  /* ---------------- 数据导出/导入 ---------------- */
  handle<undefined, { canceled: boolean; path?: string }>(IPC.exportOpml, async () => {
    const target = await saveAs(context.getWindow(), {
      title: '导出 OPML',
      defaultPath: join(app.getPath('documents'), `${APP_NAME}-订阅-${dateStamp()}.opml`),
      filters: [{ name: 'OPML', extensions: ['opml'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(target, context.feeds.exportOpml(), 'utf8')
    return { canceled: false, path: target }
  })
  handle<
    undefined,
    { canceled: boolean; imported: number; skipped: number; failed: Array<{ title: string; reason: string }> }
  >(IPC.importOpml, async () => {
    const source = await chooseFile(context.getWindow(), {
      title: '导入 OPML',
      properties: ['openFile'],
      filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }]
    })
    if (!source) return { canceled: true, imported: 0, skipped: 0, failed: [] }
    const xml = readFileSync(source, 'utf8')
    const imported = await context.feeds.importOpml(xml)
    afterWrite()
    return { canceled: false, ...imported }
  })
  handle(IPC.migrateImport, async () => {
    const source = await chooseFile(context.getWindow(), {
      title: '从其他客户端迁移',
      properties: ['openFile'],
      filters: [
        { name: '订阅导出文件', extensions: ['opml', 'xml', 'json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (!source) return { canceled: true }
    const content = readFileSync(source, 'utf8')
    const report = parseMigrationFile(content)
    const result = await context.feeds.importMigration(report)
    if (result.imported > 0) afterWrite()
    return { canceled: false, report, ...result }
  })
  handle<undefined, { canceled: boolean; path?: string }>(IPC.exportLibrary, async () => {
    const target = await saveAs(context.getWindow(), {
      title: '导出数据备份',
      defaultPath: join(app.getPath('documents'), `${APP_NAME}-数据备份-${dateStamp()}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!target) return { canceled: true }
    store.flushNow()
    copyFileSync(store.libraryFile, target)
    return { canceled: false, path: target }
  })
  handle<{ podcastId?: string | null }, { canceled: boolean; path?: string; episodeCount?: number; skipped?: number }>(
    IPC.exportProgress,
    async (input) => {
      const snapshot = store.snapshot()
      const file = buildProgressExport({
        podcasts: snapshot.podcasts,
        episodes: snapshot.episodes,
        history: snapshot.history,
        appVersion: snapshot.appVersion,
        exportedAt: new Date().toISOString(),
        podcastId: input?.podcastId ?? null
      })
      if (file.episodes.length === 0) {
        return { canceled: false, episodeCount: 0, skipped: 0 }
      }
      const target = await saveAs(context.getWindow(), {
        title: '导出进度 JSON',
        defaultPath: join(app.getPath('documents'), `${APP_NAME}-进度-${dateStamp()}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (!target) return { canceled: true }
      writeFileSync(`${target}.tmp`, JSON.stringify(file, null, 2), 'utf8')
      renameSync(`${target}.tmp`, target)
      return { canceled: false, path: target, episodeCount: file.counts.episodeCount, skipped: file.counts.skipped }
    }
  )

  handle(IPC.clearTraces, async (input: { history: boolean; caches: boolean }) => {
    store.clearTraces({ history: Boolean(input?.history) })
    store.flushNow()
    if (input?.caches) {
      try {
        await session.defaultSession.clearCache()
        context.transcripts.clearCache()
      } catch (error) {
        console.error('[ipc] 清理缓存失败', error)
      }
    }
    afterWrite()
  })

  /* ---------------- 应用/诊断/备份 ---------------- */
  handle<undefined, string>(IPC.appVersion, () => context.appVersion)
  handle(IPC.appBuildInfo, async () => BUILD_INFO)
  handle(IPC.mediaProbe, async (input: { url: string }) => probeMediaUrl(input?.url))

  handle(IPC.diagnosticsExport, async () => {
    const diagnostics = buildDiagnostics(collectDiagnosticsInput(context))
    const target = await saveAs(context.getWindow(), {
      title: '导出诊断信息',
      defaultPath: join(app.getPath('documents'), `shiyin-diagnostics-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(`${target}.tmp`, JSON.stringify(diagnostics, null, 2), 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target }
  })

  handle(IPC.diagnosticsCopySummary, async () => {
    const summary = buildDiagnosticsSummary(collectDiagnosticsInput(context))
    clipboard.writeText(summary)
    return summary
  })

  handle(IPC.backupsList, async () => {
    const dir = join(app.getPath('userData'), 'backups')
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const path = join(dir, name)
        try {
          const stats = statSync(path)
          let schemaVersion: number | null = null
          try {
            const parsed = JSON.parse(readFileSync(path, 'utf8')) as { schemaVersion?: number }
            schemaVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : null
          } catch {
            schemaVersion = null
          }
          return { fileName: name, size: stats.size, mtime: stats.mtimeMs, kind: classifyBackupFile(name), schemaVersion }
        } catch {
          return null
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .sort((a, b) => b.mtime - a.mtime)
  })

  handle(IPC.backupsRestore, async (input: { fileName: string }) => {
    const fileName = typeof input?.fileName === 'string' ? input.fileName : ''
    if (!fileName || fileName !== basename(fileName) || !fileName.endsWith('.json')) {
      throw new AppError('validation', 'invalid backup file')
    }
    const dir = join(app.getPath('userData'), 'backups')
    const source = join(dir, fileName)
    if (!existsSync(source)) throw new AppError('validation', 'backup not found')
    const content = readFileSync(source)
    let parsed: { schemaVersion?: number }
    try {
      parsed = JSON.parse(content.toString('utf8')) as { schemaVersion?: number }
    } catch {
      throw new AppError('validation', 'backup is not valid JSON')
    }
    if (parsed.schemaVersion !== 5) throw new AppError('validation', 'backup schema is not v5')
    const safetyName = `library-pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    const safetyPath = join(dir, safetyName)
    const libraryFile = join(app.getPath('userData'), 'library.json')
    if (existsSync(libraryFile)) {
      writeFileSync(`${safetyPath}.tmp`, readFileSync(libraryFile))
      renameSync(`${safetyPath}.tmp`, safetyPath)
    }
    writeFileSync(`${libraryFile}.tmp`, content)
    renameSync(`${libraryFile}.tmp`, libraryFile)
    store.load()
    context.broadcastSnapshot()
    return { ok: true, safetyBackup: safetyName }
  })

  handle(IPC.backupsOpenFolder, async () => {
    const dir = join(app.getPath('userData'), 'backups')
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })

  handle(IPC.appCopyText, async (input: { text: string }) => {
    clipboard.writeText(typeof input?.text === 'string' ? input.text : '')
  })

  handle(IPC.openExternal, async (input: { url: string }) => {
    const url = String(input?.url ?? '')
    if (!/^https?:\/\//i.test(url)) return
    await shell.openExternal(url)
  })
  handle(IPC.revealPath, async (input: { path: string }) => {
    const target = String(input?.path ?? '')
    if (!isAllowedLocalFile(store, target, [app.getPath('userData')])) return
    shell.showItemInFolder(target)
  })

  /* ---------------- 迷你播放器 / 播放器状态广播 ---------------- */
  ipcMain.on(IPC.playerPublish, (_event, state: PlayerBroadcast) => {
    if (!state || typeof state !== 'object') return
    context.miniWindow?.push(state)
  })
  handle<undefined, PlayerBroadcast | null>(IPC.playerGetLast, () => context.miniWindow?.getLast() ?? null)
  handle<undefined, boolean>(IPC.miniToggle, () => context.miniWindow?.toggle() ?? false)
  handle<undefined, boolean>(IPC.miniIsOpen, () => context.miniWindow?.isOpen() ?? false)
  ipcMain.on(IPC.miniShowMain, () => {
    context.miniWindow?.showMain()
  })
  ipcMain.on(IPC.miniClose, () => {
    context.miniWindow?.close()
  })
  ipcMain.on(IPC.miniCommand, (_event, payload: { command?: PlayerCommand; seekTo?: number }) => {
    const allowed: PlayerCommand[] = ['play-pause', 'next', 'prev', 'seek-forward', 'seek-back', 'seek-to', 'show-main']
    if (!payload || typeof payload.command !== 'string' || !allowed.includes(payload.command)) return
    if (payload.command === 'show-main') {
      context.miniWindow?.showMain()
      return
    }
    const seekTo = typeof payload.seekTo === 'number' && Number.isFinite(payload.seekTo) ? payload.seekTo : undefined
    context.miniWindow?.dispatchCommand(payload.command, seekTo)
  })

  // preload 使用 ipcRenderer.send，因此这里必须用 ipcMain.on（handle 只响应 invoke）
  ipcMain.on(IPC.winMinimize, () => {
    context.getWindow()?.minimize()
  })
  ipcMain.handle(IPC.winToggleMaximize, () => {
    const window = context.getWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.on(IPC.winClose, () => {
    if (context.closeWindow) context.closeWindow()
    else context.getWindow()?.close()
  })
  ipcMain.handle(IPC.winIsMaximized, () => context.getWindow()?.isMaximized() ?? false)
}

async function probeMediaUrl(rawInput: unknown) {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : ''
  const result = {
    ok: false,
    url: raw,
    host: '',
    status: null as number | null,
    contentType: null as string | null,
    contentLength: null as number | null,
    acceptRanges: null as string | null,
    finalUrl: null as string | null,
    referer: null as string | null,
    bodyPreview: null as string | null,
    error: null as string | null,
    attempts: [] as Array<{
      profile: string
      status: number | null
      contentType: string | null
      error: string | null
      bodyPreview: string | null
    }>
  }
  let target: URL
  try {
    target = new URL(raw)
  } catch {
    return { ...result, error: 'invalid url' }
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return { ...result, error: 'unsupported protocol' }
  }
  const probeTarget = normalizeXimalayaAudioUrl(target.toString())
  const targetUrl = new URL(probeTarget)
  result.host = targetUrl.hostname
  result.referer = /(^|\.)(ximalaya|xmcdn)\.com$/i.test(targetUrl.hostname)
    ? 'https://www.ximalaya.com/'
    : `${target.protocol}//${target.host}/`

  for (const profile of mediaHeaderProfiles(targetUrl)) {
    const attemptHeaders: Record<string, string> = { ...profile.headers, range: 'bytes=0-1023' }
    const attempt = {
      profile: profile.id,
      status: null as number | null,
      contentType: null as string | null,
      error: null as string | null,
      bodyPreview: null as string | null
    }
    try {
      const response = await net.fetch(probeTarget, { headers: attemptHeaders, redirect: 'follow' })
      attempt.status = response.status
      attempt.contentType = response.headers.get('content-type')
      const ok = response.ok || response.status === 206
      const type = (attempt.contentType ?? '').toLowerCase()
      if (!ok || type.includes('text/') || type.includes('json')) {
        try {
          attempt.bodyPreview = (await response.text()).slice(0, 300)
        } catch {
          /* ignore */
        }
      } else {
        try {
          await response.body?.cancel()
        } catch {
          /* ignore */
        }
      }
      if (ok && result.status === null) {
        result.status = response.status
        result.ok = true
        result.contentType = attempt.contentType
        const length = response.headers.get('content-length')
        result.contentLength = length ? Number(length) : null
        result.acceptRanges = response.headers.get('accept-ranges')
        result.finalUrl = response.url || probeTarget
        result.bodyPreview = attempt.bodyPreview
      }
    } catch (error) {
      attempt.error = error instanceof Error ? error.message : String(error)
    }
    result.attempts.push(attempt)
  }
  if (!result.ok) {
    const last = result.attempts[result.attempts.length - 1]
    result.status = last?.status ?? null
    result.contentType = last?.contentType ?? null
    result.bodyPreview = last?.bodyPreview ?? null
    result.finalUrl = probeTarget
  }
  return result
}
