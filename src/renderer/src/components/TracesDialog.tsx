import { useEffect, useMemo, useState } from 'react'
import type { TraceCategory, TraceClearResult, TraceScanItem } from '@shared/contracts'
import { formatBytes } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'
import { Icon } from './Icons'

const ORDER: TraceCategory[] = ['history', 'cache', 'covers', 'tempFiles', 'transcripts', 'orphanEpisodes']

/** 正式数据类别（需要显式勾选，删除不可恢复）。 */
const FORMAL: TraceCategory[] = ['history', 'orphanEpisodes']

/**
 * 痕迹清理对话框（REQ-12-004）。
 * 先扫描各类别数量/占用，默认勾选可重建项；正式数据需显式勾选并二次确认。
 */
export function TracesDialog({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element | null {
  const app = useApp()
  const { t } = useI18n()
  const [scan, setScan] = useState<TraceScanItem[] | null>(null)
  const [selected, setSelected] = useState<Set<TraceCategory>>(new Set(['cache', 'covers', 'tempFiles', 'transcripts']))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TraceClearResult | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setScan(null)
    setError(null)
    setResult(null)
    void (async () => {
      try {
        const data = await api.traces.scan()
        if (!cancelled) setScan(data.categories)
      } catch (scanError) {
        if (!cancelled) setError(errorText(scanError))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  const byId = useMemo(() => new Map((scan ?? []).map((item) => [item.id, item])), [scan])

  if (!open) return null

  const toggle = (id: TraceCategory): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const clear = async (): Promise<void> => {
    const categories = [...selected]
    if (categories.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const response = await api.traces.clear({ categories })
      setResult(response)
      const deletedCount = response.deleted.reduce((sum, item) => sum + item.count, 0)
      const deletedBytes = response.deleted.reduce((sum, item) => sum + item.bytes, 0)
      if (response.failures.length > 0) {
        app.toast('error', t('traces.failed', { n: response.failures.length }))
      } else {
        app.toast('success', t('traces.done', { n: deletedCount, size: formatBytes(deletedBytes) }))
      }
      // 关闭窗口并刷新扫描（下次打开重新统计）
      setTimeout(() => onClose(), 600)
    } catch (clearError) {
      setError(errorText(clearError))
    } finally {
      setBusy(false)
    }
  }

  const totalSelected = [...selected].reduce((sum, id) => sum + (byId.get(id)?.bytes ?? 0), 0)

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div className="modal traces-modal" role="dialog" aria-modal="true" aria-label={t('traces.title')} onMouseDown={(event) => event.stopPropagation()}>
        <h3 className="modal-title">{t('traces.title')}</h3>
        <p className="muted small">{t('traces.hint')}</p>

        {error ? (
          <div className="state-panel">
            <span>{error}</span>
          </div>
        ) : scan === null ? (
          <div className="state-panel">
            <div className="spinner" />
            <span>{t('traces.scanning')}</span>
          </div>
        ) : (
          <div className="traces-list">
            {ORDER.map((id) => {
              const item = byId.get(id)
              if (!item) return null
              return (
                <label key={id} className="traces-row">
                  <input type="checkbox" checked={selected.has(id)} onChange={() => toggle(id)} />
                  <span className="traces-label">{t(`traces.${id}`)}</span>
                  {FORMAL.includes(id) ? <span className="badge badge-warn">{t('traces.formal')}</span> : <span className="muted small">{t('traces.rebuildable')}</span>}
                  <span className="traces-meta">
                    {t('traces.count', { n: item.count })}
                    {item.bytes > 0 ? ` · ${formatBytes(item.bytes)}` : ''}
                  </span>
                </label>
              )
            })}
          </div>
        )}

        <div className="modal-actions">
          <button className="ghost-button" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </button>
          <button className="danger-button" disabled={busy || selected.size === 0} onClick={() => void clear()}>
            <Icon name="trash" size={15} />
            {busy ? t('common.saving') : t('traces.clearSelected')}
          </button>
        </div>
        {totalSelected > 0 ? <p className="muted small">{t('traces.selectedSize', { size: formatBytes(totalSelected) })}</p> : null}
        {result && result.failures.length > 0 ? (
          <p className="muted small">
            {result.failures
              .slice(0, 3)
              .map((failure) => `${failure.path}: ${failure.error}`)
              .join('；')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
