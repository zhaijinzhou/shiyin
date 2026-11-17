/**
 * G7 手工验收辅助：收集当前构建/制品的环境与证据，生成可填写的验收记录模板。
 *
 * 输出：`.tmp/manual-acceptance.md`（含环境、版本、制品 SHA256、门禁摘要、M-01～M-15 填写表）
 * 用法：pnpm manual:check（建议先 pnpm build / pnpm dist）
 */
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const electronPkg = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8'))
const outDir = join(root, '.tmp')
mkdirSync(outDir, { recursive: true })

function git(command) {
  try {
    return execSync(`git ${command}`, { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

const artifacts = []
const releaseDir = join(root, 'release')
if (existsSync(releaseDir)) {
  for (const name of readdirSync(releaseDir).sort()) {
    if (!/^ShiYin-.*\.(exe|blockmap)$/i.test(name)) continue
    const path = join(releaseDir, name)
    const size = statSync(path).size
    const hash = name.endsWith('.exe')
      ? createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
      : ''
    artifacts.push({ name, size, hash })
  }
}
const screenshots = existsSync(join(root, 'screenshots'))
  ? readdirSync(join(root, 'screenshots')).filter((name) => name.endsWith('.png')).length
  : 0

const lines = [
  `# G7 手工验收记录（${pkg.version}）`,
  '',
  `- 生成时间：${new Date().toISOString()}`,
  `- 应用版本：${pkg.version}`,
  `- Git 提交：${git('rev-parse --short HEAD')}（${git('rev-parse --abbrev-ref HEAD')}）`,
  `- Electron：${electronPkg.version} / Node：${process.versions.node}`,
  `- 系统：${os.type()} ${os.release()} ${os.arch()}（${os.hostname()}）`,
  `- 截图数量：${screenshots}`,
  '',
  '## 制品',
  ''
]
if (artifacts.length === 0) {
  lines.push('> 未发现 release/ 制品（先运行 `pnpm dist`）。', '')
} else {
  lines.push('| 制品 | 大小 | SHA256 |', '|---|---:|---|')
  for (const artifact of artifacts) {
    const size = `${(artifact.size / 1024 / 1024).toFixed(1)} MB`
    lines.push(`| ${artifact.name} | ${size} | ${artifact.hash ? '`' + artifact.hash + '`' : '—'} |`)
  }
  lines.push('')
}

lines.push(
  '## 门禁摘要（自动采集）',
  '',
  '- 运行验收前请自行执行并粘贴结果：`pnpm run ci`（Gate / 文档一致性 / 可访问性 / E2E / 迁移）。',
  '- 参考证据：`docs/09-测试计划与结果.md`、`docs/16-质量与门禁自查.md`。',
  '',
  '## 验收项填写表',
  '',
  '| 项 | 步骤摘要 | 结果（✅/⚠️/❌/⬜） | 实测备注（设备/时间/截图） |',
  '|---|---|---|---|',
  '| M-01 安装与首次启动 | 安装 → SmartScreen → 启动 → 引导页 |  |  |',
  '| M-02 核心闭环 | 订阅 → 播放 → 下载 → 重启恢复 |  |  |',
  '| M-03 升级路径 | 旧数据启动 → 数据/备份/二次启动 |  |  |',
  '| M-04 SMTC/媒体键 | 键盘/耳机键 + Windows 媒体浮层 |  |  |',
  '| M-05 托盘/通知 | 关闭到托盘、通知点击 |  |  |',
  '| M-06 高 DPI/多屏/窗口记忆 | 100/125/150% + 双屏 + 重启恢复 |  |  |',
  '| M-07 长音频/大库 | >3h 单集、100+ 节目 |  |  |',
  '| M-08 离线可用性 | 断网浏览/播放/导出 |  |  |',
  '| M-09 痕迹清理 | 勾选清理 + 复查占用 |  |  |',
  '| M-10 v0.2/v0.3 新功能 | 笔记/卡片/统计/迁移/存储明细 |  |  |',
  '| M-11 全文搜索 | 搜索节目/单集/笔记/字幕 → 跳转 |  |  |',
  '| M-12 下载限速 | 限速 512KB/s 下载 2 集 → 改不限 |  |  |',
  '| M-13 片段导出 | 逐字稿选句 → 导出 WAV → 播放 |  |  |',
  '| M-14 人名搜节目 | 联网输入人名 → 卡片 → 订阅 |  |  |',
  '| M-15 章节/语音增强 | 生成/重新生成章节；语音增强开关 |  |  |',
  '',
  '> 结论：G7 是否通过：________（需产品负责人签字/日期）',
  ''
)

const target = join(outDir, 'manual-acceptance.md')
writeFileSync(target, lines.join('\n'), 'utf8')
console.log(`[manual] 已生成验收记录模板：${target}`)
console.log(`[manual] 版本 ${pkg.version} / 制品 ${artifacts.length} 个 / 截图 ${screenshots} 张`)
