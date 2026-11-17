import { useEffect, useState } from 'react'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { OPEN_NOTE_EVENT, NoteDialog } from './NoteDialog'

/**
 * 全局笔记宿主：监听事件（单集行/播放条）并解析默认位置（播放中位置或已保存进度）。
 */
export function NoteHost(): JSX.Element | null {
  const app = useApp()
  const player = usePlayer()
  const [request, setRequest] = useState<{ episodeId: string; positionSec?: number } | null>(null)

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ episodeId?: string; positionSec?: number }>).detail
      if (detail?.episodeId) setRequest({ episodeId: detail.episodeId, positionSec: detail.positionSec })
    }
    window.addEventListener(OPEN_NOTE_EVENT, handler)
    return () => window.removeEventListener(OPEN_NOTE_EVENT, handler)
  }, [])

  if (!request) return null
  const episode = app.snapshot?.episodes.find((item) => item.id === request.episodeId)
  if (!episode) return null
  const sameEpisode = player.status.episodeId === request.episodeId
  const initialPosition = request.positionSec ?? (sameEpisode ? player.status.position : (episode.progress?.positionSec ?? 0))

  return (
    <NoteDialog
      open
      episodeId={request.episodeId}
      initialPosition={initialPosition}
      onClose={() => setRequest(null)}
    />
  )
}
