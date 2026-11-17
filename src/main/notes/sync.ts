import type {
  Episode,
  Note,
  NoteSyncExportResult,
  NoteSyncPayload,
  NoteSyncProviderId,
  NoteSyncProviderInfo,
  Podcast
} from '@shared/contracts'
import { NOTE_SYNC_PROVIDERS, buildSyncPayloads, redactSecrets } from '@shared/note-sync'

/**
 * 第三方笔记同步服务（REQ-07-005 / Q-007）——接口预留实现。
 *
 * 当前只做：
 * - provider 清单与可用性状态；
 * - 把笔记映射为同步 payload（含幂等键/来源引用）；
 * - 统一返回「未配置/未实现」的失败结果。
 *
 * **绝不**：发起网络请求、读取/保存任何凭据。后续接入真实 provider 时，
 * 在此增加 provider 实现并用系统安全存储管理凭据。
 */
export interface NoteSyncExportInput {
  notes: Note[]
  episodes: Episode[]
  podcasts: Podcast[]
  providerId: NoteSyncProviderId
}

export class NoteSyncService {
  listProviders(): NoteSyncProviderInfo[] {
    return NOTE_SYNC_PROVIDERS.map((provider) => ({ ...provider }))
  }

  /** 仅构建 payload（可被测试/未来实现复用），不做任何 I/O。 */
  buildPayloads(input: { notes: Note[]; episodes: Episode[]; podcasts: Podcast[] }): {
    payloads: NoteSyncPayload[]
    skipped: number
  } {
    const result = buildSyncPayloads(input)
    return { payloads: redactSecrets(result.payloads), skipped: result.skipped }
  }

  exportNotes(input: NoteSyncExportInput): NoteSyncExportResult {
    const provider = NOTE_SYNC_PROVIDERS.find((item) => item.id === input.providerId)
    if (!provider) {
      return { ok: false, providerId: input.providerId, noteCount: 0, skipped: 0, reason: 'not-implemented', message: '未知的同步服务' }
    }
    const result = this.buildPayloads(input)
    return {
      ok: false,
      providerId: provider.id,
      noteCount: result.payloads.length,
      skipped: result.skipped,
      reason: provider.reason ?? 'not-implemented',
      message:
        provider.kind === 'cloud'
          ? '第三方同步接口已预留，但尚未配置账号/凭据；当前不会联网，也不会上传任何笔记。'
          : '本地同步接口已预留，尚未实现写入；当前不会写入任何文件。'
    }
  }
}
