# Web Audio 可行性验证（REQ-04-001 跳过静音 / REQ-04-002 均衡器）

> 日期：2026-11-18 ｜ 探针：`pnpm probe:webaudio`（`scripts/webaudio-probe.cjs`） ｜ 结论：**远程流不可用，本地/自定义协议可用**；功能范围需产品确认。

## 1 问题

跳过静音与均衡器都需要把 `<audio>` 接入 Web Audio 图（`MediaElementAudioSourceNode` → `AnalyserNode/BiquadFilterNode` → 输出）。
Chromium 对「跨域且未声明 CORS」的媒体会 taint：分析器读到全 0、Web Audio 输出静音。若真实播客音频（多数源不发 CORS 头）属于此类，
直接接入会导致**播放无声**，是主流程风险，必须先验证。

## 2 探针方法与结果

真实 Electron（`BrowserWindow` + `executeJavaScript`）+ 本地 HTTP/自定义协议提供 16kHz 正弦波 WAV；每用例独立 AudioContext，读取 2048 点时域峰值（peak < 0.001 判为静音/tainted）。

| 用例 | 场景 | peak | 结论 |
|---|---|---:|---|
| A no-CORS | `http://` 音频，服务端无 `Access-Control-Allow-Origin` | 0 | **tainted（静音）** |
| B CORS + crossOrigin=anonymous | 服务端 `ACAO:*`，元素设置 `crossOrigin='anonymous'` | 0.300 | 可用 |
| C CORS 头但未设 crossOrigin | 服务端有 ACAO，元素默认（no-cors 模式） | 0 | **tainted** |
| E blob（CORS fetch 后） | `fetch` 成功 → `blob:` URL | 0.300 | 可用 |
| F 自定义协议 + crossOrigin=anonymous | `probe-media://`（标准/安全/corsEnabled，响应含 ACAO） | 0.300 | 可用 |
| G 自定义协议默认模式 | 同上，元素不设 crossOrigin | 0.300 | **可用** |
| D captureStream | 跨域音频 `captureStream()` | 抛错 | 不可用（`Cannot capture from element with cross-origin data`） |

> 自定义协议实验模拟本应用的 `shiyin-media://`（同样以 `standard/secure/supportFetchAPI/stream` 注册，并在响应加 ACAO）。

## 3 结论与影响

1. **远程流（http(s) 且源不发 CORS）不能接入 Web Audio**：会静音/分析失败；主要播客源通常不发 CORS，**不能对远程播放启用**这两项功能。
2. **已下载/本地导入音频（`shiyin-media://`）可以安全接入**：即使不设 crossOrigin 也非 tainted；我们可在协议响应中补 `Access-Control-Allow-Origin: *` 作为双保险。
3. `captureStream()` 跨域不可用，不能作为替代方案。
4. 因此可行范围是：**仅对本地/已下载音频启用跳过静音与均衡器**；远程流播放时功能置灰并说明「下载后可启用」。
   **产品负责人 2026-11-18 已确认采用该范围**（D-071）：不做远程代理/下载改道；远程流播放时不接入 Web Audio、功能入口置灰。

## 4 若批准的实现草案

- `shiyin-media` 协议响应增加 `Access-Control-Allow-Origin: *`；对 `shiyin-media://` 源设置 `audio.crossOrigin='anonymous'`（远程源保持默认，避免 CORS 加载失败）。
- 播放引擎按源类型懒加载音频图：本地源 → `MediaElementSource → 均衡器(BiquadFilter 链) → 输出`（可加 `Analyser` 做静音检测）；远程源 → 直接播放，不建图。
- 跳过静音：本地源 + Analyser 每 ~100ms 计算 RMS，静音超过设定时长则 `currentTime += step`（时间轴连续、不改语速）；阈值/最短静音可配置。
- 均衡器：预设（平直/人声增强/夜间/播客）+ 自定义频段，切换预设实时改 filter 参数，不重载音频、不重置进度。
- 关闭功能时断开/旁路音频图，恢复直接输出；需 E2E 验证本地源播放、切集、seek、暂停均不受影响。
- 风险：本地源经 MediaElementSource 后音量/静音由 Web Audio 控制，需同步 `volume/muted` 设置；音频图生命周期需跟随单集切换销毁重建。

## 6 双元素引擎落地（2026-11-18）

已按 D-071/ADR-042 完成基础：远程用普通 `<audio>`（不建图），本地/已下载音频用独立元素接入 `MediaElementSource → masterGain → destination`；`PlayerStatus.sourceKind/audioGraph` 可观测。
`shiyin-media://` 响应显式返回 `Content-Type/Content-Length/Accept-Ranges/Access-Control-Allow-Origin`（修复了包裹 Response 后本地音频 duration=Infinity/被误读为单集元数据时长的问题）。

E2E 双路径验证（`pnpm run ci` 内）：
- 远程：`pnpm test:e2e` → `sourceKind=remote`、无音频图、播放/seek/进度/媒体会话 PASS；
- 本地：`pnpm test:e2e:local` → 20s WAV 经 `shiyin-media://` + Web Audio，`sourceKind=local`、`audioGraph=true`、时长校验 15–25s、seek/进度/媒体会话 PASS。

**均衡器已实现（2026-11-18，REQ-04-002）**：5 段 peaking（60/230/910/3600/14000Hz）+ flat/voice/night/podcast/custom 预设与自定义滑杆，切换使用 setTargetAtTime 平滑生效；本地 E2E 验证播放中切换预设不中断、进度继续。**跳过静音已实现（2026-11-18，REQ-04-001）**：Analyser 每 100ms 计算 RMS(dBFS)，达到阈值/最短静音后向前快进（只改 currentTime、不改语速），持续静音连续压缩；阈值与最短静音可配；结尾/seek 有保护。本地 E2E 用含 5s 静音的 WAV 验证开启后位置快速越过静音、关闭后恢复正常（仅本地音频可用）。

## 5 未验证

- 真实播客 mp3/m4a（非合成 WAV）在 `shiyin-media://` 下的 taint 行为（预期一致，待集成时验证）；
- 蓝牙/独占音频设备、多声道设备的输出表现；
- 长时间播放的音频图内存/CPU 占用。
