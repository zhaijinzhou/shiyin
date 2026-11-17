import { useEffect, useState } from 'react'
import type { Note } from '@shared/contracts'
import { formatDuration } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { Icon } from './Icons'

/** 打开笔记弹窗的全局事件（单集行/播放条/全局视图均可触发）。 */
export const OPEN_NOTE_EVENT = 'shiyin:open-note'

export function openNote(episodeId: string, positionSec?: number): void {
  window.dispatchEvent(new CustomEvent(OPEN_NOTE_EVENT, { detail: { episodeId, positionSec } }))
}

/**
 * 新建/编辑时间戳笔记弹窗（REQ-07-001）。
 * 位置默认取「记录时播放位置」；从单集行进入时取已保存进度，从播放条进入时取当前播放位置。
 */
export function NoteDialog({
  open,
  episodeId,
  initialPosition,
  note,
  onClose
}: {
  open: boolean
  episodeId: string
  initialPosition: number
  note?: Note | null
  onClose: () => void
}): JSX.Element | null {
  const app = useApp()
  const { t, locale } = useI18n()
  const [text, setText] = useState('')
  const [tags, setTags] = useState('')
  const [position, setPosition] = useState(initialPosition)

  useEffect(() => {
    if (!open) return
    setText(note?.text ?? '')
    setTags(note?.tags.join(', ') ?? '')
    setPosition(note?.positionSec ?? initialPosition)
  }, [open, note, initialPosition])

  if (!open) return null

  const submit = async (): Promise<void> => {
    if (!text.trim()) return
    const tagList = tags
      .split(/[,，\s]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
    if (note) {
      const done = await app.runTask(
        () => api.notes.update({ noteId: note.id, text, tags: tagList, positionSec: position }),
        { successToast: t('notes.saved') }
      )
      if (done !== undefined) onClose()
    } else {
      const created = await app.runTask(
        () => api.notes.create({ episodeId, positionSec: position, text, tags: tagList }),
        { successToast: t('notes.saved') }
      )
      if (created) onClose()
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div className="modal note-modal" role="dialog" aria-modal="true" aria-label={t('notes.add')} onMouseDown={(event) => event.stopPropagation()}>
        <h3 className="modal-title">{note ? t('notes.edit') : t('notes.add')}</h3>
        <label className="rule-name">
          <span>{t('notes.positionAt', { time: formatDuration(position, locale) })}</span>
          <input
            type="number"
            className="rule-number"
            min={0}
            value={Math.round(position)}
            onChange={(event) => setPosition(Math.max(0, Number(event.target.value) || 0))}
          />
        </label>
        <label className="rule-name">
          <span>{t('notes.textLabel')}</span>
          <textarea
            className="note-textarea"
            rows={5}
            autoFocus
            value={text}
            placeholder={t('notes.textPlaceholder')}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void submit()
            }}
          />
        </label>
        <label className="rule-name">
          <span>{t('notes.tagsLabel')}</span>
          <input type="text" value={tags} placeholder={t('notes.tagsPlaceholder')} onChange={(event) => setTags(event.target.value)} />
        </label>
        <div className="modal-actions">
          <button className="ghost-button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="primary-button" disabled={!text.trim()} onClick={() => void submit()}>
            <Icon name="check" size={15} />
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
