import { useEffect, useRef, useState } from 'react'
import { useApp } from '../state/AppProvider'
import { OPEN_TRANSCRIPT_EVENT, TranscriptPanel } from './TranscriptPanel'

/**
 * 全局逐字稿宿主：监听事件与深链参数（`?transcript=<episodeId|first>`），
 * 避免每个视图各自维护弹层状态。
 */
export function TranscriptHost(): JSX.Element | null {
  const app = useApp()
  const [request, setRequest] = useState<{ episodeId: string; startSec?: number } | null>(null)
  const deepLinkHandled = useRef(false)

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ episodeId?: string; startSec?: number }>).detail
      if (detail?.episodeId) setRequest({ episodeId: detail.episodeId, startSec: detail.startSec })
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
        setRequest({ episodeId: episodes[0].id })
      }
      return
    }
    deepLinkHandled.current = true
    setRequest({ episodeId: param })
  }, [app.snapshot])

  if (!request) return null
  return <TranscriptPanel episodeId={request.episodeId} startSec={request.startSec} onClose={() => setRequest(null)} />
}
