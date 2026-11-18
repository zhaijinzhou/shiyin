import type { MediaProbeResult } from '@shared/contracts'
import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  type AppEvent,
  type AsrModelProgress,
  type LibrarySnapshot,
  type PlayerBroadcast,
  type PlayerCommand,
  type ShiYinApi
} from '@shared/contracts'

/**
 * preload 桥（ADR-004）：渲染进程唯一的特权入口。
 *
 * 安全约束：
 * - contextIsolation 开启，只暴露白名单方法，不暴露 ipcRenderer / require / process；
 * - IPC 错误统一去掉 Electron 的「Error invoking remote method」前缀，方便界面直接展示。
 */

function stripInvokePrefix(message: string, channel: string): string {
  return message
    .replace(new RegExp(`^Error invoking remote method '${channel}': (Error: )?`), '')
    .replace(/^Error: /, '')
}

async function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, payload)) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(stripInvokePrefix(message, channel))
  }
}

const api: ShiYinApi = {
  platform: process.platform as ShiYinApi['platform'],
  getSnapshot: () => invoke<LibrarySnapshot>(IPC.getSnapshot),
  catalog: {
    search: (query) => invoke(IPC.catalogSearch, query),
    browse: (query) => invoke(IPC.catalogBrowse, query),
    lookup: (itunesId) => invoke(IPC.catalogLookup, { itunesId }),
    genreCounts: (input) => invoke(IPC.catalogGenreCounts, input),
    searchPeople: (input) => invoke(IPC.catalogSearchPeople, input)
  },
  feed: {
    preview: (feedUrl) => invoke(IPC.feedPreview, { feedUrl }),
    discover: (input) => invoke(IPC.feedDiscover, { input }),
    subscribe: (input) => invoke(IPC.feedSubscribe, input),
    refresh: (podcastId) => invoke(IPC.feedRefresh, { podcastId })
  },
  subscriptions: {
    remove: (input) => invoke(IPC.unsubscribe, input),
    reorder: (input) => invoke(IPC.reorder, input),
    reorderInFolder: (input) => invoke(IPC.reorderInFolder, input),
    setSort: (mode) => invoke(IPC.setSort, { mode }),
    update: (input) => invoke(IPC.podcastUpdate, input),
    setStarred: (input) => invoke(IPC.setStarred, input),
    setArchived: (input) => invoke(IPC.setArchived, input),
    archivePlayed: (input) => invoke(IPC.archivePlayed, input),
    markPlayed: (input) => invoke(IPC.markPlayed, input)
  },
  folders: {
    create: (input) => invoke(IPC.folderCreate, input),
    rename: (input) => invoke(IPC.folderRename, input),
    remove: (input) => invoke(IPC.folderRemove, input),
    toggleCollapsed: (input) => invoke(IPC.folderToggle, input),
    move: (input) => invoke(IPC.folderMove, input),
    assign: (input) => invoke(IPC.folderAssign, input)
  },
  tags: {
    set: (input) => invoke(IPC.tagsSet, input)
  },
  playlists: {
    create: (input) => invoke(IPC.playlistCreate, input),
    update: (input) => invoke(IPC.playlistUpdate, input),
    remove: (input) => invoke(IPC.playlistRemove, input),
    addEpisodes: (input) => invoke(IPC.playlistAddEpisodes, input),
    removeEpisode: (input) => invoke(IPC.playlistRemoveEpisode, input),
    reorder: (input) => invoke(IPC.playlistReorder, input),
    exportM3u: (input) => invoke(IPC.playlistExportM3u, input),
    copyShareText: (input) => invoke(IPC.playlistCopyText, input)
  },
  notes: {
    create: (input) => invoke(IPC.notesCreate, input),
    update: (input) => invoke(IPC.notesUpdate, input),
    remove: (input) => invoke(IPC.notesRemove, input),
    exportMarkdown: (input) => invoke(IPC.notesExportMarkdown, input),
    exportObsidian: (input) => invoke(IPC.notesExportObsidian, input),
    exportCard: (input) => invoke(IPC.notesExportCard, input)
  },
  covers: {
    resolve: (input) => invoke(IPC.coversResolve, input)
  },
  chapters: {
    get: (input) => invoke(IPC.chaptersGet, input),
    generate: (input) => invoke(IPC.chaptersGenerate, input)
  },
  clips: {
    save: (input) => invoke(IPC.clipSave, input)
  },
  search: {
    query: (input) => invoke(IPC.searchQuery, input)
  },
  asr: {
    status: () => invoke(IPC.asrStatus),
    start: (input) => invoke(IPC.asrStart, input),
    push: (input) => invoke(IPC.asrPush, input),
    finish: (input) => invoke(IPC.asrFinish, input),
    cancel: (input) => invoke(IPC.asrCancel, input),
    modelStatus: () => invoke(IPC.asrModelStatus),
    downloadModel: () => invoke(IPC.asrModelDownload),
    cancelModelDownload: () => invoke(IPC.asrModelCancel),
    onModelProgress: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, data: AsrModelProgress): void => listener(data)
      ipcRenderer.on(IPC.asrModelProgress, handler)
      return () => ipcRenderer.removeListener(IPC.asrModelProgress, handler)
    }
  },
  noteSync: {
    providers: () => invoke(IPC.noteSyncProviders),
    export: (input) => invoke(IPC.noteSyncExport, input)
  },
  traces: {
    scan: () => invoke(IPC.tracesScan),
    clear: (input) => invoke(IPC.tracesClear, input)
  },
  localImport: {
    pick: () => invoke(IPC.localImportPick),
    commit: (input) => invoke(IPC.localImportCommit, input)
  },
  transcripts: {
    load: (input) => invoke(IPC.transcriptLoad, input),
    import: (input) => invoke(IPC.transcriptImport, input),
    export: (input) => invoke(IPC.transcriptExport, input)
  },
  progress: {
    save: (input) => invoke(IPC.progressSave, input),
    clear: (input) => invoke(IPC.progressClear, input)
  },
  queue: {
    set: (episodeIds) => invoke(IPC.queueSet, { episodeIds }),
    add: (input) => invoke(IPC.queueAdd, input),
    remove: (input) => invoke(IPC.queueRemove, input),
    move: (input) => invoke(IPC.queueMove, input),
    clear: () => invoke(IPC.queueClear)
  },
  download: {
    start: (input) => invoke(IPC.downloadStart, input),
    cancel: (input) => invoke(IPC.downloadCancel, input),
    remove: (input) => invoke(IPC.downloadRemove, input),
    storageReport: () => invoke(IPC.downloadStorageReport),
    deleteFiles: (input) => invoke(IPC.downloadDeleteFiles, input),
    deleteOrphans: (input) => invoke(IPC.downloadDeleteOrphans, input),
    pause: () => invoke(IPC.downloadPause),
    resume: () => invoke(IPC.downloadResume),
    status: () => invoke(IPC.downloadStatus),
    openFolder: (input) => invoke(IPC.downloadReveal, input),
    pickDirectory: () => invoke(IPC.downloadPickDir)
  },
  history: {
    clear: () => invoke(IPC.historyClear),
    remove: (input) => invoke(IPC.historyRemove, input)
  },
  settings: {
    update: (patch) => invoke(IPC.settingsUpdate, { patch }),
    reset: () => invoke(IPC.settingsReset)
  },
  data: {
    exportOpml: () => invoke(IPC.exportOpml),
    importOpml: () => invoke(IPC.importOpml),
    exportLibrary: () => invoke(IPC.exportLibrary),
    exportProgress: (input) => invoke(IPC.exportProgress, input),
    migrateImport: () => invoke(IPC.migrateImport),
    clearTraces: (input) => invoke(IPC.clearTraces, input)
  },
  media: {
    probe: (url: string) => invoke<MediaProbeResult>(IPC.mediaProbe, { url })
  },
  diagnostics: {
    export: () => invoke(IPC.diagnosticsExport),
    copySummary: () => invoke(IPC.diagnosticsCopySummary)
  },
  backups: {
    list: () => invoke(IPC.backupsList),
    restore: (input) => invoke(IPC.backupsRestore, input),
    openFolder: () => invoke(IPC.backupsOpenFolder)
  },
  app: {
    version: () => invoke(IPC.appVersion),
    buildInfo: () => invoke(IPC.appBuildInfo),
    copyText: (text) => invoke(IPC.appCopyText, { text }),
    openExternal: (url) => invoke(IPC.openExternal, { url }),
    revealPath: (path) => invoke(IPC.revealPath, { path })
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.winMinimize),
    toggleMaximize: () => invoke<boolean>(IPC.winToggleMaximize),
    close: () => ipcRenderer.send(IPC.winClose),
    isMaximized: () => invoke<boolean>(IPC.winIsMaximized)
  },
  player: {
    publish: (state: PlayerBroadcast) => ipcRenderer.send(IPC.playerPublish, state),
    getLast: () => invoke<PlayerBroadcast | null>(IPC.playerGetLast),
    onBroadcast: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, state: PlayerBroadcast): void => listener(state)
      ipcRenderer.on(IPC.playerPush, handler)
      return () => {
        ipcRenderer.removeListener(IPC.playerPush, handler)
      }
    },
    command: (command: PlayerCommand, seekTo?: number) => ipcRenderer.send(IPC.miniCommand, { command, seekTo })
  },
  mini: {
    toggle: () => invoke<boolean>(IPC.miniToggle),
    isOpen: () => invoke<boolean>(IPC.miniIsOpen),
    showMain: () => ipcRenderer.send(IPC.miniShowMain),
    close: () => ipcRenderer.send(IPC.miniClose)
  },
  onSnapshot: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: LibrarySnapshot): void => listener(snapshot)
    ipcRenderer.on(IPC.snapshotPush, handler)
    return () => {
      ipcRenderer.removeListener(IPC.snapshotPush, handler)
    }
  },
  onEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AppEvent): void => listener(payload)
    ipcRenderer.on(IPC.eventPush, handler)
    return () => {
      ipcRenderer.removeListener(IPC.eventPush, handler)
    }
  }
}

contextBridge.exposeInMainWorld('shiyin', api)
