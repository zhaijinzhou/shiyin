import { useMemo, useState } from 'react'
import type { Note } from '@shared/contracts'
import { formatDuration } from '@shared/media'
import { buildShareCardDataUri } from '@shared/share-card'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { Icon } from './Icons'

/**
 * 分享卡片弹窗（REQ-07-008）：预览 SVG 卡片并保存为图片文件。
 * 卡片只含用户笔记文本与出处，不含音频内容。
 */
export function ShareCardDialog({ note, onClose }: { note: Note; onClose: () => void }): JSX.Element | null {
  const app = useApp()
  const { t, locale } = useI18n()
  const [theme, setTheme] = useState<'dark' | 'light'>(app.settings.theme === 'light' ? 'light' : 'dark')
  const [busy, setBusy] = useState(false)

  const episode = app.snapshot?.episodes.find((item) => item.id === note.episodeId)
  const podcast = app.snapshot?.podcasts.find((item) => item.id === note.podcastId)

  const dataUri = useMemo(() => {
    if (!episode) return ''
    return buildShareCardDataUri({
      note,
      episode,
      podcast,
      theme,
      accent: app.settings.accent,
      exportedAt: new Date().toISOString()
    })
  }, [note, episode, podcast, theme, app.settings.accent])

  if (!episode) {
    return (
      <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
        <div className="modal share-card-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
          <p>{t('card.sourceMissing')}</p>
          <div className="modal-actions">
            <button className="ghost-button" onClick={onClose}>
              {t('common.close')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    const result = await app.runTask(() => api.notes.exportCard({ noteId: note.id, theme }), { silentError: true })
    setBusy(false)
    if (result && !result.canceled && result.path) app.toast('success', t('card.saved', { path: result.path }))
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div className="modal share-card-modal" role="dialog" aria-modal="true" aria-label={t('card.title')} onMouseDown={(event) => event.stopPropagation()}>
        <div className="share-card-head">
          <div>
            <h3 className="modal-title">{t('card.title')}</h3>
            <p className="muted small">
              {podcast?.title ?? t('notes.sourceUnavailable')} · {formatDuration(note.quoteStartSec ?? note.positionSec, locale)}
            </p>
          </div>
          <div className="share-card-actions">
            <select value={theme} onChange={(event) => setTheme(event.target.value as 'dark' | 'light')}>
              <option value="dark">{t('card.themeDark')}</option>
              <option value="light">{t('card.themeLight')}</option>
            </select>
          </div>
        </div>
        <div className="share-card-preview">
          <img src={dataUri} alt={t('card.title')} width={480} height={480} />
        </div>
        <p className="muted small">{t('card.hint')}</p>
        <div className="modal-actions">
          <button className="ghost-button" onClick={onClose}>
            {t('common.close')}
          </button>
          <button className="primary-button" disabled={busy} onClick={() => void save()}>
            <Icon name="downloads" size={15} />
            {busy ? t('common.saving') : t('card.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
