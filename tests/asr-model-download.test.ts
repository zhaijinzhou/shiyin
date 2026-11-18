import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ASR_MODEL_FILES,
  AsrModelDownloader,
  inspectModel,
  modelInstallPaths,
  sha256Hex,
  verifyModelFiles,
  type ModelFileSpec
} from '../src/main/transcribe/model-download'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-model-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

const MODEL = new TextEncoder().encode('fake-model-bytes')
const TOKENS = new TextEncoder().encode('a\nb\n')
const VAD = new TextEncoder().encode('vad')

function spec(name: string, bytes: Uint8Array): ModelFileSpec {
  return { name, url: `https://example.test/${name}`, sha256: sha256Hex(Buffer.from(bytes)), size: bytes.length }
}

function files(): ModelFileSpec[] {
  return [spec('model.int8.onnx', MODEL), spec('tokens.txt', TOKENS), spec('silero_vad.onnx', VAD)]
}

function fetchFor(map: Record<string, Uint8Array>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input)
    const bytes = map[url.split('/').pop() ?? ''] ?? map[Object.keys(map).find((key) => url.endsWith(key)) ?? '']
    if (!bytes) return new Response('not found', { status: 404 })
    return new Response(bytes)
  }) as typeof fetch
}

describe('模型分发清单与校验（Q-018/D-076）', () => {
  it('清单包含 3 个文件且带 SHA256/大小；安装路径符合 sherpa 约定', () => {
    expect(ASR_MODEL_FILES.map((file) => file.name)).toEqual(['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx'])
    for (const file of ASR_MODEL_FILES) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(file.size).toBeGreaterThan(0)
      expect(file.url).toMatch(/^https:\/\//)
    }
    const paths = modelInstallPaths('/data/models/sensevoice')
    expect(paths['model.int8.onnx']).toContain('sensevoice')
    expect(paths['silero_vad.onnx']).toContain('silero')
  })

  it('首次下载成功：写入 3 个文件、状态 ready、进度完成', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const progress: number[] = []
    const downloader = new AsrModelDownloader({
      modelDir,
      files: files(),
      fetchImpl: fetchFor({ 'model.int8.onnx': MODEL, 'tokens.txt': TOKENS, 'silero_vad.onnx': VAD }),
      onProgress: (event) => {
        if (event.phase === 'download') progress.push(event.overall)
      }
    })
    const result = await downloader.download()
    expect(result.ok).toBe(true)
    const paths = modelInstallPaths(modelDir)
    expect(readFileSync(paths['model.int8.onnx'])).toEqual(Buffer.from(MODEL))
    expect(readFileSync(paths['silero_vad.onnx'])).toEqual(Buffer.from(VAD))
    expect(downloader.status().state).toBe('ready')
    expect(progress.length).toBeGreaterThan(0)
    expect(verifyModelFiles(modelDir, files()).every((item) => item.ok)).toBe(true)
  })

  it('SHA256 不匹配时失败、删除临时文件且不落最终文件', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const bad = files()
    bad[0] = { ...bad[0], sha256: '0'.repeat(64) }
    const downloader = new AsrModelDownloader({
      modelDir,
      files: bad,
      fetchImpl: fetchFor({ 'model.int8.onnx': MODEL, 'tokens.txt': TOKENS, 'silero_vad.onnx': VAD })
    })
    const result = await downloader.download()
    expect(result).toMatchObject({ ok: false, reason: 'checksum' })
    const paths = modelInstallPaths(modelDir)
    expect(existsSync(paths['model.int8.onnx'])).toBe(false)
    expect(existsSync(`${paths['model.int8.onnx']}.part`)).toBe(false)
    expect(downloader.status().state).not.toBe('ready')
  })

  it('取消下载返回 canceled，不残留 .part', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const downloader = new AsrModelDownloader({
      modelDir,
      files: files(),
      fetchImpl: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        })) as typeof fetch
    })
    const pending = downloader.download()
    await new Promise((resolve) => setTimeout(resolve, 20))
    downloader.cancel()
    const result = await pending
    expect(result).toMatchObject({ ok: false, reason: 'canceled' })
    const paths = modelInstallPaths(modelDir)
    for (const path of Object.values(paths)) expect(existsSync(`${path}.part`)).toBe(false)
  })

  it('已存在的同大小文件跳过下载（支持断点/重复点击）', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const paths = modelInstallPaths(modelDir)
    mkdirSync(modelDir, { recursive: true })
    mkdirSync(join(modelDir, '..', 'silero'), { recursive: true })
    writeFileSync(paths['model.int8.onnx'], MODEL)
    writeFileSync(paths['tokens.txt'], TOKENS)
    writeFileSync(paths['silero_vad.onnx'], VAD)
    let fetched = 0
    const downloader = new AsrModelDownloader({
      modelDir,
      files: files(),
      fetchImpl: ((...args: Parameters<typeof fetch>) => {
        fetched += 1
        return fetchFor({})(...args)
      }) as typeof fetch
    })
    const result = await downloader.download()
    expect(result.ok).toBe(true)
    expect(fetched).toBe(0)
  })

  it('inspectModel 区分 absent/partial/ready；verifyModelFiles 报告缺失', () => {
    const modelDir = join(tempDir(), 'sensevoice')
    expect(inspectModel(modelDir, files()).state).toBe('absent')
    const paths = modelInstallPaths(modelDir)
    mkdirSync(modelDir, { recursive: true })
    mkdirSync(join(modelDir, '..', 'silero'), { recursive: true })
    writeFileSync(paths['model.int8.onnx'], MODEL)
    expect(inspectModel(modelDir, files()).state).toBe('partial')
    const verified = verifyModelFiles(modelDir, files())
    expect(verified.filter((item) => item.ok).length).toBe(1)
    expect(verified.filter((item) => !item.ok).map((item) => item.name)).toContain('tokens.txt')
  })
})

describe('模型下载镜像回退', () => {
  it('主源失败后尝试备用镜像并成功', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const filesWithMirror: ModelFileSpec[] = files().map((file) => ({
      ...file,
      alternateUrls: [`https://mirror.test/${file.name}`]
    }))
    const fetched: string[] = []
    const fetchFallback = (async (input: string | URL | Request) => {
      const url = String(input)
      fetched.push(url)
      const name = url.split('/').pop() ?? ''
      const bytes = name === 'model.int8.onnx' ? MODEL : name === 'tokens.txt' ? TOKENS : VAD
      if (url.includes('example.test')) return new Response('blocked', { status: 503 })
      return new Response(bytes)
    }) as typeof fetch
    const downloader = new AsrModelDownloader({ modelDir, files: filesWithMirror, fetchImpl: fetchFallback })
    const result = await downloader.download()
    expect(result.ok).toBe(true)
    expect(fetched.some((url) => url.includes('example.test'))).toBe(true)
    expect(fetched.filter((url) => url.includes('mirror.test')).length).toBe(3)
    expect(inspectModel(modelDir, filesWithMirror).state).toBe('ready')
  })
})

describe('模型下载校验失败换源', () => {
  it('主源内容哈希错误时换备用源成功', async () => {
    const modelDir = join(tempDir(), 'sensevoice')
    const filesWithMirror: ModelFileSpec[] = files().map((file) => ({
      ...file,
      alternateUrls: [`https://mirror.test/${file.name}`]
    }))
    const corrupted = new Uint8Array([1, 2, 3])
    const fetchCorrupt = (async (input: string | URL | Request) => {
      const url = String(input)
      const name = url.split('/').pop() ?? ''
      const good = name === 'model.int8.onnx' ? MODEL : name === 'tokens.txt' ? TOKENS : VAD
      return new Response(url.includes('example.test') ? corrupted : good)
    }) as typeof fetch
    const downloader = new AsrModelDownloader({ modelDir, files: filesWithMirror, fetchImpl: fetchCorrupt })
    const result = await downloader.download()
    expect(result.ok).toBe(true)
    expect(inspectModel(modelDir, filesWithMirror).state).toBe('ready')
  })
})
