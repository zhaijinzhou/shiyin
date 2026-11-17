import { useEffect, useState } from 'react'
import type { Folder, PlaylistRules } from '@shared/contracts'
import { defaultPlaylistRules } from '@shared/contracts'
import { useI18n } from '../hooks/useI18n'
import { Icon } from './Icons'

/** 智能播放列表规则编辑器（REQ-02-010）。 */
export function PlaylistRuleEditor({
  open,
  title,
  initialName,
  initialRules,
  folders,
  allTags,
  onSubmit,
  onCancel
}: {
  open: boolean
  title: string
  initialName: string
  initialRules: PlaylistRules
  folders: Folder[]
  allTags: string[]
  onSubmit: (name: string, rules: PlaylistRules) => void
  onCancel: () => void
}): JSX.Element | null {
  const { t } = useI18n()
  const [name, setName] = useState(initialName)
  const [rules, setRules] = useState<PlaylistRules>(initialRules)

  useEffect(() => {
    if (!open) return
    setName(initialName)
    setRules(initialRules)
  }, [open, initialName, initialRules])

  if (!open) return null

  const patch = (next: Partial<PlaylistRules>): void => setRules((current) => ({ ...current, ...next }))

  const minutesValue = (seconds: number | null): string => (seconds === null ? '' : String(Math.round(seconds / 60)))
  const onMinutesChange = (key: 'minDurationSec' | 'maxDurationSec', raw: string): void => {
    if (raw.trim() === '') {
      patch({ [key]: null } as Partial<PlaylistRules>)
      return
    }
    const minutes = Number(raw)
    if (!Number.isFinite(minutes)) return
    patch({ [key]: Math.max(0, Math.round(minutes * 60)) } as Partial<PlaylistRules>)
  }

  const folderOptions = flatten(folders)

  return (
    <div className="modal-backdrop" onMouseDown={onCancel} role="presentation">
      <div className="modal rule-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()}>
        <h3 className="modal-title">{title}</h3>

        <label className="rule-name">
          <span>{t('playlists.name')}</span>
          <input
            type="text"
            value={name}
            autoFocus
            placeholder={t('playlists.namePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="rule-checks">
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={rules.unplayedOnly}
              onChange={(event) => patch({ unplayedOnly: event.target.checked, completedOnly: false })}
            />
            <span>{t('playlists.unplayedOnly')}</span>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={rules.completedOnly}
              onChange={(event) => patch({ completedOnly: event.target.checked, unplayedOnly: false })}
            />
            <span>{t('playlists.completedOnly')}</span>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={rules.starredOnly}
              onChange={(event) => patch({ starredOnly: event.target.checked })}
            />
            <span>{t('playlists.starredOnly')}</span>
          </label>
        </div>

        <div className="rule-row">
          <span className="rule-label">{t('playlists.duration')}</span>
          <input
            className="rule-number"
            type="number"
            min={0}
            value={minutesValue(rules.minDurationSec)}
            placeholder={t('playlists.unlimited')}
            onChange={(event) => onMinutesChange('minDurationSec', event.target.value)}
          />
          <span className="rule-unit">–</span>
          <input
            className="rule-number"
            type="number"
            min={0}
            value={minutesValue(rules.maxDurationSec)}
            placeholder={t('playlists.unlimited')}
            onChange={(event) => onMinutesChange('maxDurationSec', event.target.value)}
          />
          <span className="rule-unit">{t('playlists.minutes')}</span>
        </div>

        <div className="rule-row">
          <span className="rule-label">{t('playlists.publishedWithin')}</span>
          <input
            className="rule-number"
            type="number"
            min={1}
            value={rules.publishedWithinDays ?? ''}
            placeholder={t('playlists.unlimited')}
            onChange={(event) =>
              patch({ publishedWithinDays: event.target.value === '' ? null : Number(event.target.value) })
            }
          />
          <span className="rule-row">
            <span className="rule-label">{t('playlists.limit')}</span>
            <input
              className="rule-number"
              type="number"
              min={1}
              value={rules.limit ?? ''}
              placeholder={t('playlists.unlimited')}
              onChange={(event) => patch({ limit: event.target.value === '' ? null : Number(event.target.value) })}
            />
          </span>
        </div>

        {folderOptions.length > 0 ? (
          <div className="rule-group">
            <span className="rule-label">{t('playlists.folders')}</span>
            <div className="rule-tag-list">
              {folderOptions.map(({ folder, depth }) => {
                const checked = rules.folderIds.includes(folder.id)
                return (
                  <label key={folder.id} className="checkbox-field rule-tag">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        patch({
                          folderIds: event.target.checked
                            ? [...rules.folderIds, folder.id]
                            : rules.folderIds.filter((id) => id !== folder.id)
                        })
                      }
                    />
                    <span>{`${'　'.repeat(depth)}${folder.name}`}</span>
                  </label>
                )
              })}
            </div>
          </div>
        ) : null}

        {allTags.length > 0 ? (
          <div className="rule-group">
            <span className="rule-label">{t('playlists.tags')}</span>
            <div className="rule-tag-list">
              {allTags.map((tag) => {
                const checked = rules.tags.includes(tag)
                return (
                  <label key={tag} className="checkbox-field rule-tag">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        patch({
                          tags: event.target.checked ? [...rules.tags, tag] : rules.tags.filter((item) => item !== tag)
                        })
                      }
                    />
                    <span>#{tag}</span>
                  </label>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="rule-row">
          <span className="rule-label">{t('playlists.sortBy')}</span>
          <select value={rules.sortBy} onChange={(event) => patch({ sortBy: event.target.value as PlaylistRules['sortBy'] })}>
            <option value="published">{t('playlists.sort.published')}</option>
            <option value="duration">{t('playlists.sort.duration')}</option>
            <option value="lastPlayed">{t('playlists.sort.lastPlayed')}</option>
          </select>
          <label className="checkbox-field">
            <input type="checkbox" checked={rules.sortDesc} onChange={(event) => patch({ sortDesc: event.target.checked })} />
            <span>{t('playlists.sortDesc')}</span>
          </label>
        </div>

        <div className="modal-actions">
          <button className="ghost-button" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button
            className="primary-button"
            disabled={!name.trim()}
            onClick={() => onSubmit(name.trim(), { ...defaultPlaylistRules(), ...rules })}
          >
            <Icon name="check" size={15} />
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}

function flatten(folders: Folder[]): Array<{ folder: Folder; depth: number }> {
  const output: Array<{ folder: Folder; depth: number }> = []
  const byParent = new Map<string | null, Folder[]>()
  for (const folder of folders) {
    const key = folder.parentId ?? null
    const list = byParent.get(key) ?? []
    list.push(folder)
    byParent.set(key, list)
  }
  for (const list of byParent.values()) list.sort((a, b) => a.sortIndex - b.sortIndex)
  const walk = (parentId: string | null, depth: number): void => {
    if (depth > 6) return
    for (const folder of byParent.get(parentId) ?? []) {
      output.push({ folder, depth })
      walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return output
}
