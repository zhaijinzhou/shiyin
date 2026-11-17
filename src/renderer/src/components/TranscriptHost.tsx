import { useEffect, useRef, useState } from 'react'
import { useApp } from '../state/AppProvider'
import { OPEN_TRANSCRIPT_EVENT, TranscriptPanel } from './TranscriptPanel'

/**
 * 全局逐字稿宿主：监听事件与深链参数（`?transcript=<episodeId|first>`），
 * 避免每个视图各自维护弹层状态。
 */
export function TranscriptHost(): JSX.Element | null {
  const app = useApp()
  const [episodeId, setEpisodeId] = useState<string | null>(null)
  const deepLinkHandled = useRef(false)

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ episodeId?: string }>).detail
      if (detail?.episodeId) setEpisodeId(detail.episodeId)
    }
    window.addEventListener(OPEN_TRANSCRIPT_EVENT, handler)
    return () => window.removeEventListener(OPEN_TRANSCRIPT_EVENT, handler)
  }, [])

  useEffect(() => {
    if (deepLinkHandled.current) return
    const param = new URLSearchParams(window.location.search).get('transcript')
    if (!param) return
    const episodes = app.snapshot?.episodes ?? []
    if (param === 'first') {
      if (episodes.length > 0) {
        deepLinkHandled.current = true
        setEpisodeId(episodes[0].id)
      }
      return
    }
    deepLinkHandled.current = true
    setEpisodeId(param)
  }, [app.snapshot])

  if (!episodeId) return null
  return <TranscriptPanel episodeId={episodeId} onClose={() => setEpisodeId(null)} />
}
