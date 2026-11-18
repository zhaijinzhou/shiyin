import { useEffect } from 'react'
import { api, errorText } from '../lib/api'
import { audioSrcFor } from '@shared/media'
import { transcribeEpisode } from '../lib/transcribe-audio'
import { useApp } from './AppProvider'
import { usePlayer } from './PlayerProvider'

/**
 * E2E 测试钩子（仅当 URL 带 `?test=1` 时挂载，生产正常流程不会出现）。
 *
 * 用途：`scripts/e2e-playback.mjs` 通过 Electron 主进程 executeJavaScript 驱动
 * 真实渲染进程播放本地测试音频，验证「解码 → 播放 → seek → 暂停 → 进度落盘」。
 * 只在测试环境启用，不暴露给普通会话；不提供文件系统或任意 IPC 能力。
 */
export function TestBridge(): null {
  const app = useApp()
  const player = usePlayer()
  const enabled = new URLSearchParams(window.location.search).get('test') === '1'

  useEffect(() => {
    if (!enabled) return
    const hook = {
      ready: () => true,
      playFirstWithAudio: (pattern: string): string | null => {
        const episode = (app.snapshot?.episodes ?? []).find((item) => item.audioUrl.includes(pattern))
        if (!episode) return null
        player.playEpisode(episode.id)
        return episode.id
      },
      status: () => ({
        episodeId: player.status.episodeId,
        playing: player.status.playing,
        position: player.status.position,
        duration: player.status.duration,
        buffering: player.status.buffering,
        error: player.status.error,
        sourceKind: player.status.sourceKind,
        audioGraph: player.status.audioGraph
      }),
      seek: (seconds: number) => player.seekTo(seconds),
      pause: () => {
        if (player.status.playing) player.toggle()
      },
      reloadSnapshot: () => api.getSnapshot(),
      /** E2E：临时修改设置（如均衡器预设），用于验证播放不中断。 */
      setSettings: (patch: Record<string, unknown>) => api.settings.update(patch as never),
      /** E2E：对当前已下载单集执行本地转写（真实模型）。 */
      transcribeCurrent: () => {
        const episode = app.snapshot?.episodes.find((item) => item.download.state === 'done' && item.download.filePath)
        if (!episode) throw new Error('没有已下载单集')
        return transcribeEpisode({ episodeId: episode.id, url: audioSrcFor(episode) })
      },
      /** E2E：读取字幕缓存的 cue 数（无字幕返回 0）。 */
      transcriptCueCount: async (episodeId: string) => {
        try {
          const result = await api.transcripts.load({ episodeId })
          return result.cues.length
        } catch {
          return 0
        }
      },
      currentEpisodeId: () => player.status.episodeId,
      backupList: () => api.backups.list(),
      diagnosticsSummary: () => api.diagnostics.copySummary(),
      backupRestore: (fileName: string) => api.backups.restore({ fileName }),
      /** E2E：迷你播放器开关（验证回归）。 */
      miniToggle: () => api.mini.toggle(),
      mediaProbe: (url: string) => api.media.probe(url),
      /** E2E：目录搜索探针（离线场景断言优雅失败，不抛异常）。 */
      catalogSearchProbe: async (term: string) => {
        try {
          const result = await api.catalog.search({ term, limit: 5 })
          return { ok: true, count: result.items.length }
        } catch (error) {
          return { ok: false, message: errorText(error) }
        }
      },
      /** 可访问性审计使用：按视图名导航（与深链 ?view= 等价，仅供 ?test=1 测试环境）。 */
      navigate: (view: string): boolean => {
        const plain = ['search', 'discover', 'library', 'starred', 'notes', 'playlists', 'queue', 'history', 'stats', 'downloads', 'settings']
        if (plain.includes(view)) {
          app.navigate({ name: view } as never)
          return true
        }
        if (view === 'player') {
          const episode = app.snapshot?.episodes?.[0]
          if (episode) {
            app.navigate({ name: 'player', episodeId: episode.id } as never)
            return true
          }
        }
        if (view === 'podcast') {
          const podcast = app.snapshot?.podcasts?.[0]
          if (podcast) {
            app.navigate({ name: 'podcast', podcastId: podcast.id } as never)
            return true
          }
        }
        return false
      }
    }
    ;(window as unknown as Record<string, unknown>).__shiyinTest = hook
    return () => {
      delete (window as unknown as Record<string, unknown>).__shiyinTest
    }
  }, [enabled, app.snapshot, player])

  return null
}
