import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * 本地转写模型分发：首次使用下载 + SHA256 校验（Q-018 决策 D-076）。
 *
 * 模型约 240MB，不随安装包分发；下载到 `<userData>/models/sensevoice/`（与 Sherpa 目录约定一致），
 * 先写 `.part` 临时文件，边下边算 SHA256，校验通过后原子重命名；失败/取消删除临时文件。
 *
 * 清单来源：官方 sherpa-onnx SenseVoice 模型（HuggingFace csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17）
 * 与 silero_vad.onnx（sherpa-onnx asr-models release）。SHA256/大小由本机 DSH 内置模型文件计算，
 * 可用 `pnpm asr:model:verify <模型目录>` 复核；镜像地址可用 `SHIYIN_ASR_MODEL_BASE_URL` 覆盖。
 */
export interface ModelFileSpec {
  name: string
  url: string
  /** 主源不可达时依次尝试的镜像（同文件同 SHA256）。 */
  alternateUrls?: string[]
  sha256: string
  size: number
}

export const ASR_MODEL_VERSION = 'sensevoice-zh-en-ja-ko-yue-2024-07-17-int8'
const HF_BASE = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main'
const HF_MIRROR_BASE = 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main'
const VAD_URL = 'https://hf-mirror.com/csukuangfj/vad/resolve/main/silero_vad.onnx'
const VAD_ALTERNATE_URL = 'https://huggingface.co/csukuangfj/vad/resolve/main/silero_vad.onnx'

export const ASR_MODEL_FILES: ModelFileSpec[] = [
  {
    name: 'model.int8.onnx',
    url: `${HF_BASE}/model.int8.onnx`,
    alternateUrls: [`${HF_MIRROR_BASE}/model.int8.onnx`],
    sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    size: 239233841
  },
  {
    name: 'tokens.txt',
    url: `${HF_BASE}/tokens.txt`,
    alternateUrls: [`${HF_MIRROR_BASE}/tokens.txt`],
    sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
    size: 315894
  },
  {
    name: 'silero_vad.onnx',
    url: VAD_URL,
    alternateUrls: [VAD_ALTERNATE_URL],
    sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28',
    size: 1807522
  }
]

/**
 * 模型安装目录：
 * - `<modelDir>/model.int8.onnx`、`tokens.txt`
 * - `<modelDir>/../silero/silero_vad.onnx`（与 sherpa.ts 的路径约定一致）
 */
export function modelInstallPaths(modelDir: string): Record<string, string> {
  return {
    'model.int8.onnx': join(modelDir, 'model.int8.onnx'),
    'tokens.txt': join(modelDir, 'tokens.txt'),
    'silero_vad.onnx': join(modelDir, '..', 'silero', 'silero_vad.onnx')
  }
}

/** 返回某文件应依次尝试的下载地址（显式镜像优先于内置主源/备用镜像）。 */
export function modelUrlsFor(file: ModelFileSpec, mirrorBase?: string): string[] {
  const base = mirrorBase?.replace(/\/+$/, '')
  if (base) return [`${base}/${file.name}`]
  return [file.url, ...(file.alternateUrls ?? [])]
}

export function modelFilesFor(mirrorBase?: string): ModelFileSpec[] {
  const base = mirrorBase?.replace(/\/+$/, '')
  if (!base) return ASR_MODEL_FILES
  return ASR_MODEL_FILES.map((file) => ({ ...file, url: `${base}/${file.name}` }))
}

export function sha256Hex(data: Uint8Array | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

export type ModelDownloadPhase = 'download' | 'verify' | 'done' | 'error'

export interface ModelDownloadProgress {
  phase: ModelDownloadPhase
  fileIndex: number
  fileCount: number
  fileName: string
  /** 当前已下载字节（总体）。 */
  downloadedBytes: number
  /** 总体字节。 */
  totalBytes: number
  /** 0..1 */
  overall: number
  speedBytesPerSec?: number
}

export type ModelState = 'absent' | 'partial' | 'ready'

export interface ModelStatus {
  state: ModelState
  modelDir: string
  version: string
  totalBytes: number
  presentBytes: number
  files: Array<{ name: string; present: boolean; size: number }>
}

/** 只做存在性/大小检查（哈希只在下载/显式校验时做，避免每次启动读 240MB）。 */
export function inspectModel(modelDir: string, files: ModelFileSpec[] = ASR_MODEL_FILES): ModelStatus {
  const paths = modelInstallPaths(modelDir)
  let presentBytes = 0
  let presentCount = 0
  const list = files.map((file) => {
    const path = paths[file.name]
    const present = Boolean(path && existsSync(path) && statSync(path).size === file.size)
    if (present) {
      presentBytes += file.size
      presentCount += 1
    }
    return { name: file.name, present, size: file.size }
  })
  const state: ModelState = presentCount === files.length ? 'ready' : presentCount === 0 ? 'absent' : 'partial'
  return { state, modelDir, version: ASR_MODEL_VERSION, totalBytes: files.reduce((sum, file) => sum + file.size, 0), presentBytes, files: list }
}

/** 逐文件校验 SHA256（用于诊断/下载后确认）。 */
export function verifyModelFiles(modelDir: string, files: ModelFileSpec[] = ASR_MODEL_FILES): Array<{ name: string; ok: boolean; reason?: string }> {
  const paths = modelInstallPaths(modelDir)
  return files.map((file) => {
    const path = paths[file.name]
    if (!path || !existsSync(path)) return { name: file.name, ok: false, reason: 'missing' }
    const bytes = readFileSync(path)
    if (bytes.length !== file.size) return { name: file.name, ok: false, reason: `size ${bytes.length} != ${file.size}` }
    if (sha256Hex(bytes) !== file.sha256) return { name: file.name, ok: false, reason: 'sha256 mismatch' }
    return { name: file.name, ok: true }
  })
}

export interface ModelDownloadDeps {
  modelDir: string
  files?: ModelFileSpec[]
  fetchImpl?: typeof fetch
  onProgress?: (event: ModelDownloadProgress) => void
  signal?: AbortSignal
}

export interface ModelDownloadResult {
  ok: boolean
  reason?: 'canceled' | 'checksum' | 'network' | 'write'
  message?: string
}

/**
 * 顺序下载缺失文件（已存在且大小正确则跳过），带进度/取消/SHA256 校验/原子落盘。
 */
export class AsrModelDownloader {
  private readonly deps: ModelDownloadDeps
  private readonly files: ModelFileSpec[]
  private readonly fetchImpl: typeof fetch
  private controller: AbortController | null = null
  private downloading = false

  constructor(deps: ModelDownloadDeps) {
    this.deps = deps
    this.files = deps.files ?? ASR_MODEL_FILES
    this.fetchImpl = deps.fetchImpl ?? fetch
  }

  get isDownloading(): boolean {
    return this.downloading
  }

  cancel(): void {
    this.controller?.abort()
  }

  status(): ModelStatus {
    return inspectModel(this.deps.modelDir, this.files)
  }

  async download(): Promise<ModelDownloadResult> {
    if (this.downloading) return { ok: false, reason: 'network', message: '已有下载任务进行中' }
    this.downloading = true
    const controller = new AbortController()
    this.controller = controller
    const paths = modelInstallPaths(this.deps.modelDir)
    const totalBytes = this.files.reduce((sum, file) => sum + file.size, 0)
    let downloadedBytes = 0
    try {
      for (let index = 0; index < this.files.length; index += 1) {
        const file = this.files[index]
        const target = paths[file.name]
        if (!target) throw new Error(`未知模型文件：${file.name}`)
        if (existsSync(target) && statSync(target).size === file.size) {
          downloadedBytes += file.size
          this.deps.onProgress?.({
            phase: 'verify',
            fileIndex: index,
            fileCount: this.files.length,
            fileName: file.name,
            downloadedBytes,
            totalBytes,
            overall: downloadedBytes / totalBytes
          })
          continue
        }
        mkdirSync(resolve(target, '..'), { recursive: true })
        const urls = modelUrlsFor(file)
        const errors: string[] = []
        const fileStart = downloadedBytes
        let saved = false
        for (const url of urls) {
          const temp = `${target}.part`
          rmSync(temp, { force: true })
          let response: Response
          try {
            response = await this.fetchImpl(url, { signal: controller.signal })
          } catch (error) {
            if (controller.signal.aborted) throw error
            errors.push(`${url} → ${error instanceof Error ? error.message : String(error)}`)
            continue
          }
          if (!response.ok || !response.body) {
            errors.push(`${url} → HTTP ${response.status}`)
            continue
          }
          const reader = response.body.getReader()
          const fd = openSync(temp, 'w')
          const hash = createHash('sha256')
          const startedAt = Date.now()
          let readBytes = 0
          try {
            for (;;) {
              const { done, value } = await reader.read()
              if (done) break
              if (controller.signal.aborted) throw new DOMException('已取消', 'AbortError')
              const chunk = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer)
              hash.update(chunk)
              writeSync(fd, chunk)
              readBytes += chunk.length
              downloadedBytes = fileStart + readBytes
              const elapsed = Math.max(0.001, (Date.now() - startedAt) / 1000)
              this.deps.onProgress?.(
                {
                  phase: 'download',
                  fileIndex: index,
                  fileCount: this.files.length,
                  fileName: file.name,
                  downloadedBytes,
                  totalBytes,
                  overall: Math.min(1, downloadedBytes / totalBytes),
                  speedBytesPerSec: Math.round(readBytes / elapsed)
                }
              )
            }
          } catch (error) {
            closeSync(fd)
            rmSync(temp, { force: true })
            downloadedBytes = fileStart
            if (controller.signal.aborted) throw error
            errors.push(`${url} → ${error instanceof Error ? error.message : String(error)}`)
            continue
          }
          closeSync(fd)
          const digest = hash.digest('hex')
          if (digest !== file.sha256) {
            rmSync(temp, { force: true })
            downloadedBytes = fileStart
            errors.push(`${url} → SHA256 不匹配（期望 ${file.sha256.slice(0, 12)}…，实际 ${digest.slice(0, 12)}…）`)
            continue
          }
          renameSync(temp, target)
          saved = true
          break
        }
        if (!saved) {
          throw new Error(`模型文件下载失败（${file.name}）：${errors.join('；')}`)
        }
      }
      this.deps.onProgress?.({
        phase: 'done',
        fileIndex: this.files.length - 1,
        fileCount: this.files.length,
        fileName: '',
        downloadedBytes: totalBytes,
        totalBytes,
        overall: 1
      })
      return { ok: true }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return { ok: false, reason: 'canceled', message: '已取消下载' }
      }
      const message = error instanceof Error ? error.message : String(error)
      this.deps.onProgress?.({
        phase: 'error',
        fileIndex: 0,
        fileCount: this.files.length,
        fileName: '',
        downloadedBytes,
        totalBytes,
        overall: downloadedBytes / Math.max(1, totalBytes)
      })
      return { ok: false, reason: message.includes('SHA256') ? 'checksum' : message.includes('HTTP') ? 'network' : 'write', message }
    } finally {
      this.downloading = false
      this.controller = null
      // 清理可能残留的 .part
      for (const file of this.files) {
        const target = paths[file.name]
        if (target) rmSync(`${target}.part`, { force: true })
      }
    }
  }
}
