import { app, dialog } from 'electron'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, type TraceCategory } from '@shared/contracts'
import { formatAllNotesMarkdown, formatEpisodeNotesMarkdown, obsidianFileName } from '@shared/notes'
import { buildShareCardSvg } from '@shared/share-card'
import { AppError } from '../lib/errors'
import { AUDIO_EXTENSIONS } from '../local-import'
import { chooseFile, dateStamp, saveAs, type IpcRegistrar } from './helpers'

/** 注册笔记、章节、片段、全文搜索、本地转写、字幕、封面缓存、本地导入与痕迹清理相关 IPC。 */
export function registerContentIpc({ context, handle, afterWrite }: IpcRegistrar): void {
  const { store } = context

  /* ---------------- 时间戳笔记（REQ-07-001 / 07-004） ---------------- */
  handle(
    IPC.notesCreate,
    async (input: {
      episodeId: string
      positionSec: number
      text: string
      tags?: string[]
      quoteText?: string
      quoteStartSec?: number
      quoteEndSec?: number
    }) => {
      try {
        const note = store.createNote({
          episodeId: String(input?.episodeId ?? ''),
          positionSec: Number(input?.positionSec ?? 0),
          text: String(input?.text ?? ''),
          tags: Array.isArray(input?.tags) ? input.tags.map(String) : [],
          quoteText: input?.quoteText ? String(input.quoteText) : undefined,
          quoteStartSec: typeof input?.quoteStartSec === 'number' ? input.quoteStartSec : undefined,
          quoteEndSec: typeof input?.quoteEndSec === 'number' ? input.quoteEndSec : undefined
        })
        store.flushNow()
        afterWrite()
        return note
      } catch (error) {
        throw new AppError('validation', error instanceof Error ? error.message : String(error))
      }
    }
  )
  handle(IPC.notesUpdate, async (input: { noteId: string; text?: string; tags?: string[]; positionSec?: number }) => {
    store.updateNote(String(input?.noteId ?? ''), {
      text: input?.text,
      tags: Array.isArray(input?.tags) ? input.tags.map(String) : undefined,
      positionSec: typeof input?.positionSec === 'number' ? input.positionSec : undefined
    })
    store.flushNow()
    afterWrite()
  })
  handle(IPC.notesRemove, async (input: { noteId: string }) => {
    store.removeNote(String(input?.noteId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.notesExportMarkdown, async (input: { episodeId?: string }) => {
    const episodeId = input?.episodeId ? String(input.episodeId) : undefined
    const notes = episodeId ? store.getNotesForEpisode(episodeId) : store.getNotes()
    if (notes.length === 0) return { canceled: true, count: 0 }
    const exportedAt = new Date().toISOString()
    const episode = episodeId ? store.getEpisode(episodeId) : undefined
    const content = episode
      ? formatEpisodeNotesMarkdown({
          podcast: store.getPodcast(episode.podcastId),
          episode,
          notes,
          exportedAt
        })
      : formatAllNotesMarkdown({
          podcasts: store.getPodcasts(),
          episodes: store.raw().episodes,
          notes,
          exportedAt
        })
    const target = await saveAs(context.getWindow(), {
      title: '导出笔记',
      defaultPath: join(app.getPath('documents'), `拾音笔记-${dateStamp()}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (!target) return { canceled: true, count: 0 }
    // 原子写：先写 .tmp 再 rename，避免半截文件（REQ-07-004 AC）
    writeFileSync(`${target}.tmp`, content, 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target, count: notes.length }
  })

  handle(IPC.notesExportObsidian, async (input?: { episodeId?: string }) => {
    const episodeId = input?.episodeId ? String(input.episodeId) : undefined
    const notes = episodeId ? store.getNotesForEpisode(episodeId) : store.getNotes()
    if (notes.length === 0) return { canceled: true, count: 0, failed: 0 }
    const window = context.getWindow()
    const picked = window
      ? await dialog.showOpenDialog(window, {
          title: '选择 Obsidian 库文件夹',
          properties: ['openDirectory', 'createDirectory']
        })
      : { canceled: true, filePaths: [] }
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true, count: 0, failed: 0 }
    const folder = picked.filePaths[0]
    const exportedAt = new Date().toISOString()
    const groups = new Map<string, typeof notes>()
    for (const note of notes) {
      const group = groups.get(note.episodeId) ?? []
      group.push(note)
      groups.set(note.episodeId, group)
    }
    const used = new Set<string>()
    let count = 0
    let failed = 0
    for (const [id, groupNotes] of groups) {
      const episode = store.getEpisode(id)
      if (!episode) continue
      const fileName = obsidianFileName(episode, store.getPodcast(episode.podcastId), exportedAt, used)
      const target = join(folder, fileName)
      const content = formatEpisodeNotesMarkdown({
        podcast: store.getPodcast(episode.podcastId),
        episode,
        notes: groupNotes,
        exportedAt
      })
      try {
        writeFileSync(`${target}.tmp`, content, 'utf8')
        renameSync(`${target}.tmp`, target)
        count += 1
      } catch (error) {
        failed += 1
        console.error('[notes] obsidian export failed', target, error)
      }
    }
    return { canceled: false, path: folder, count, failed }
  })

  handle(IPC.notesExportCard, async (input: { noteId: string; theme?: 'dark' | 'light' }) => {
    const note = store.getNote(String(input?.noteId ?? ''))
    if (!note) throw new AppError('validation', '笔记不存在')
    const episode = store.getEpisode(note.episodeId)
    if (!episode) throw new AppError('validation', '来源单集已不存在，无法生成分享卡片')
    const svg = buildShareCardSvg({
      note,
      episode,
      podcast: store.getPodcast(episode.podcastId),
      theme: input?.theme === 'light' ? 'light' : 'dark',
      accent: store.getSettings().accent,
      exportedAt: new Date().toISOString()
    })
    const target = await saveAs(context.getWindow(), {
      title: '保存分享卡片',
      defaultPath: join(app.getPath('documents'), `拾音卡片-${dateStamp()}.svg`),
      filters: [{ name: 'SVG 图片', extensions: ['svg'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(`${target}.tmp`, svg, 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target }
  })

  /* ---------------- 自动章节（REQ-06-008） ---------------- */
  handle(IPC.chaptersGet, async (input: { episodeId: string }) => ({ chapters: context.chapters.get(input.episodeId) }))
  handle(IPC.chaptersGenerate, async (input: { episodeId: string }) => context.chapters.generate(input))

  /* ---------------- 音频片段导出（REQ-07-003） ---------------- */
  handle(IPC.clipSave, async (input: { data: Uint8Array; suggestedName?: string }) => {
    const data = input?.data
    if (!(data instanceof Uint8Array) || data.length === 0) throw new AppError('validation', '音频片段为空')
    if (data.length > 200 * 1024 * 1024) throw new AppError('validation', '音频片段过大（>200MB）')
    const safeName = (input.suggestedName ?? '音频片段.wav').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
    const target = await saveAs(context.getWindow(), {
      title: '保存音频片段',
      defaultPath: join(app.getPath('music'), safeName.endsWith('.wav') ? safeName : `${safeName}.wav`),
      filters: [{ name: 'WAV 音频', extensions: ['wav'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(target, Buffer.from(data))
    return { canceled: false, path: target }
  })

  /* ---------------- 全文搜索（REQ-06-005） ---------------- */
  handle(IPC.searchQuery, async (input: { query: string; limitPerKind?: number }) =>
    context.search.query({ query: input?.query ?? '', limitPerKind: input?.limitPerKind })
  )

  /* ---------------- 本地转写（REQ-06-001/06-002，实验批） ---------------- */
  handle(IPC.asrStatus, async () => context.asr.manager.status())
  handle(IPC.asrStart, async (input: { episodeId: string }) => context.asr.manager.start(input))
  handle(IPC.asrPush, async (input: { sessionId: string; samples: Float32Array }) =>
    context.asr.manager.push({ sessionId: input.sessionId, samples: input.samples })
  )
  handle(IPC.asrFinish, async (input: { sessionId: string }) => context.asr.manager.finish(input))
  handle(IPC.asrCancel, async (input: { sessionId: string }) => context.asr.manager.cancel(input))
  handle(IPC.asrModelStatus, async () => context.asr.downloader.status())
  handle(IPC.asrModelDownload, async () => context.asr.downloader.download())
  handle(IPC.asrModelCancel, async () => context.asr.downloader.cancel())

  /* ---------------- 第三方笔记同步（REQ-07-005，接口预留） ---------------- */
  handle(IPC.noteSyncProviders, async () => context.noteSync.listProviders())
  handle(IPC.noteSyncExport, async (input: { providerId: string }) =>
    context.noteSync.exportNotes({
      notes: store.raw().notes,
      episodes: store.raw().episodes,
      podcasts: store.raw().podcasts,
      providerId: input?.providerId as never
    })
  )

  /* ---------------- 封面缓存（REQ-05-011） ---------------- */
  handle(IPC.coversResolve, async (input: { url: string }) => context.covers.resolve(String(input?.url ?? '')))

  /* ---------------- 痕迹清理（REQ-12-004） ---------------- */
  handle(IPC.tracesScan, async () => context.traces().scan())
  handle(IPC.tracesClear, async (input: { categories: string[] }) => {
    const allowed: TraceCategory[] = ['history', 'cache', 'covers', 'tempFiles', 'transcripts', 'orphanEpisodes']
    const categories = Array.isArray(input?.categories)
      ? input.categories.filter((item): item is TraceCategory => (allowed as string[]).includes(String(item)))
      : []
    const result = await context.traces().clear(categories)
    store.flushNow()
    afterWrite()
    return result
  })

  /* ---------------- 本地音频导入（REQ-05-010） ---------------- */
  handle(IPC.localImportPick, async () => {
    const dialogWindow = context.getWindow()
    const result = await (dialogWindow
      ? dialog.showOpenDialog(dialogWindow, {
          title: '导入本地音频',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }]
        })
      : dialog.showOpenDialog({
          title: '导入本地音频',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }]
        }))
    if (result.canceled || result.filePaths.length === 0) return []
    return context.localImport.describe(result.filePaths)
  })
  handle(IPC.localImportCommit, async (input: { entries: Array<{ path: string; title: string; coverUrl: string }> }) => {
    const result = context.localImport.importFiles(Array.isArray(input?.entries) ? input.entries : [])
    store.flushNow()
    afterWrite()
    return result
  })

  /* ---------------- 字幕 / 逐字稿（REQ-06-004 / 06-006） ---------------- */
  handle(IPC.transcriptLoad, async (input: { episodeId: string }) =>
    context.transcripts.load(String(input?.episodeId ?? ''))
  )
  handle(IPC.transcriptImport, async (input: { episodeId: string }) => {
    const episodeId = String(input?.episodeId ?? '')
    const source = await chooseFile(context.getWindow(), {
      title: '导入字幕文件',
      properties: ['openFile'],
      filters: [{ name: '字幕', extensions: ['vtt', 'srt', 'json'] }]
    })
    if (!source) return { canceled: true, count: 0 }
    const count = context.transcripts.importFromFile(episodeId, source)
    return { canceled: false, count }
  })
  handle(IPC.transcriptExport, async (input: { episodeId: string; format: 'vtt' | 'srt' | 'json' }) => {
    const episodeId = String(input?.episodeId ?? '')
    const format = input?.format === 'vtt' || input?.format === 'json' ? input.format : 'srt'
    const rendered = await context.transcripts.renderExport(episodeId, format)
    const episode = store.getEpisode(episodeId)
    const target = await saveAs(context.getWindow(), {
      title: '导出字幕',
      defaultPath: join(app.getPath('documents'), `${(episode?.title ?? 'transcript').slice(0, 40)}.${format}`),
      filters: [{ name: format.toUpperCase(), extensions: [format] }]
    })
    if (!target) return { canceled: true, count: 0 }
    writeFileSync(target, rendered.content, 'utf8')
    return { canceled: false, path: target, count: rendered.count }
  })
}
