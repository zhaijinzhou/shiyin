import type { MigrationImportResult } from '@shared/contracts'
import { useI18n } from '../hooks/useI18n'
import { Icon } from './Icons'

/**
 * 其他客户端迁移报告（REQ-02-006）：
 * 展示格式识别依据、逐项导入统计、失败/未识别条目与未映射字段；
 * 未识别条目只报告、不写入数据。
 */
export function MigrationDialog({
  result,
  onClose
}: {
  result: MigrationImportResult
  onClose: () => void
}): JSX.Element | null {
  const { t } = useI18n()
  if (!result.report) return null
  const report = result.report
  const failed = result.failed ?? []
  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div className="modal migration-modal" role="dialog" aria-modal="true" aria-label={t('migration.title')} onMouseDown={(event) => event.stopPropagation()}>
        <h3 className="modal-title">{t('migration.title')}</h3>
        <p className="muted small">
          {t('migration.detected', { format: report.detectedBy })} · {t('migration.recognized', { n: report.subscriptions.length })}
        </p>
        <div className="migration-stats">
          <span className="chip chip-static">{t('migration.imported', { n: result.imported ?? 0 })}</span>
          <span className="chip chip-static">{t('migration.alreadySubscribed', { n: result.skipped ?? 0 })}</span>
          <span className={`chip chip-static ${failed.length > 0 ? 'chip-warn' : ''}`}>
            {t('migration.failed', { n: failed.length })}
          </span>
          <span className="chip chip-static">{t('migration.folders', { n: result.foldersCreated ?? 0 })}</span>
        </div>
        {failed.length > 0 ? (
          <section className="migration-section">
            <h4>{t('migration.failedTitle')}</h4>
            <ul className="migration-list">
              {failed.slice(0, 8).map((entry) => (
                <li key={`${entry.title}-${entry.reason}`}>
                  <span>{entry.title}</span>
                  <span className="muted small">{entry.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {report.skipped.length > 0 ? (
          <section className="migration-section">
            <h4>{t('migration.skippedTitle')}</h4>
            <ul className="migration-list">
              {report.skipped.slice(0, 8).map((entry) => (
                <li key={`${entry.title}-${entry.reason}`}>
                  <span>{entry.title}</span>
                  <span className="muted small">{entry.reason}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">{t('migration.notWritten')}</p>
          </section>
        ) : null}
        {report.unknownFields.length > 0 ? (
          <p className="muted small">{t('migration.unknownFields', { fields: report.unknownFields.slice(0, 8).join(', ') })}</p>
        ) : null}
        <div className="modal-actions">
          <button className="ghost-button" onClick={onClose}>
            <Icon name="close" size={14} />
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
