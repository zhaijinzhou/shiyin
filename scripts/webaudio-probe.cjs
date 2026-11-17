/**
 * Web Audio 可行性探针（REQ-04-001/04-002 前置验证）——逐用例隔离版本。
 * 输出每个用例的 rms/peak/error，避免共享状态干扰。
 */
const { app, BrowserWindow, protocol } = require('electron')
const { createServer } = require('node:http')

function makeWav(seconds = 2, frequency = 440) {
  const sampleRate = 16000
  const samples = sampleRate * seconds
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(Math.sin((2 * Math.PI * frequency * index) / sampleRate) * 0.3 * 32767)
    buffer.writeInt16LE(value, 44 + index * 2)
  }
  return buffer
}

const wav = makeWav()

// 模拟 shiyin-media 自定义协议：返回带 Access-Control-Allow-Origin 的音频
protocol.registerSchemesAsPrivileged([
  { scheme: 'probe-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
])
const server = createServer((req, res) => {
  const url = req.url ?? '/'
  if (!url.startsWith('/audio')) {
    res.statusCode = 404
    res.end('nope')
    return
  }
  if (url.startsWith('/audio/cors')) res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Content-Type', 'audio/wav')
  res.setHeader('Content-Length', String(wav.length))
  res.end(wav)
})

const pageScript = (base) => `
(async () => {
  const base = ${JSON.stringify(base)}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const results = {}

  async function measureElement(label, makeAudio) {
    try {
      const audio = makeAudio()
      const context = new AudioContext()
      const source = context.createMediaElementSource(audio)
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)
      // 静音输出：探针只做内部分析，不向扬声器/耳机播放声音
      const mute = context.createGain()
      mute.gain.value = 0
      analyser.connect(mute)
      mute.connect(context.destination)
      await audio.play()
      await sleep(700)
      const data = new Float32Array(analyser.fftSize)
      let peak = 0
      let sum = 0
      for (let index = 0; index < 12; index += 1) {
        analyser.getFloatTimeDomainData(data)
        for (const value of data) {
          peak = Math.max(peak, Math.abs(value))
          sum += value * value
        }
        await sleep(50)
      }
      results[label] = { rms: Number(Math.sqrt(sum / (12 * data.length)).toFixed(5)), peak: Number(peak.toFixed(5)), tainted: peak < 0.001 }
      audio.pause()
      await context.close().catch(() => {})
    } catch (error) {
      results[label] = { error: String(error && error.message ? error.message : error) }
    }
  }

  await measureElement('A_no_cors', () => new Audio(base + '/audio/no-cors.wav'))
  await measureElement('B_cors_anonymous', () => {
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.src = base + '/audio/cors.wav'
    return audio
  })
  await measureElement('C_cors_no_crossorigin', () => new Audio(base + '/audio/cors.wav'))
  await measureElement('E_blob_from_cors_fetch', () => {
    const audio = new Audio()
    fetch(base + '/audio/cors.wav')
      .then((response) => response.blob())
      .then((blob) => {
        audio.src = URL.createObjectURL(blob)
      })
    return audio
  })

  await measureElement('F_custom_protocol_anonymous', () => {
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.src = 'probe-media://audio/test.wav'
    return audio
  })
  await measureElement('G_custom_protocol_default', () => new Audio('probe-media://audio/test.wav'))

  // D: captureStream 需要先开始播放产生音轨
  try {
    const audio = new Audio(base + '/audio/no-cors.wav')
    await audio.play()
    await sleep(500)
    const stream = audio.captureStream()
    const tracks = stream.getAudioTracks()
    if (tracks.length === 0) {
      results.D_capture_stream = { error: 'captureStream 没有音轨' }
    } else {
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)
      const mute = context.createGain()
      mute.gain.value = 0
      analyser.connect(mute)
      mute.connect(context.destination)
      await sleep(700)
      const data = new Float32Array(analyser.fftSize)
      let peak = 0
      for (let index = 0; index < 10; index += 1) {
        analyser.getFloatTimeDomainData(data)
        for (const value of data) peak = Math.max(peak, Math.abs(value))
        await sleep(50)
      }
      results.D_capture_stream = { peak: Number(peak.toFixed(5)), tainted: peak < 0.001, tracks: tracks.length }
      audio.pause()
      await context.close().catch(() => {})
    }
  } catch (error) {
    results.D_capture_stream = { error: String(error && error.message ? error.message : error) }
  }
  return results
})()
`

app.whenReady().then(async () => {
  protocol.handle('probe-media', () =>
    new Response(wav, {
      headers: { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Content-Length': String(wav.length) }
    })
  )
  server.listen(0, '127.0.0.1', async () => {
    const address = server.address()
    const base = `http://127.0.0.1:${address.port}`
    const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } })
    await win.loadURL('data:text/html,<html><body>probe</body></html>')
    try {
      const result = await win.webContents.executeJavaScript(pageScript(base), true)
      console.log('[probe]', JSON.stringify(result, null, 2))
      const usable = Object.entries(result).filter(([, value]) => value && value.peak > 0.001)
      console.log('[probe] 可用（非静音）：', usable.map(([key]) => key).join(', ') || '无')
    } catch (error) {
      console.error('[probe] 失败', error)
      process.exitCode = 1
    } finally {
      server.close()
      app.quit()
    }
  })
})
