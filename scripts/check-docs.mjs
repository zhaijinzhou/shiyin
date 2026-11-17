/**
 * 文档一致性检查（防止多轮迭代后文档计数/编号漂移）。
 *
 * 检查项：
 * 1. ADR 编号连续（docs/07）、决策 D 编号连续（docs/11）、已知问题 KI 编号连续（docs/12）；
 * 2. 每个 REL-* 标签都有对应 docs/14-发布说明-v<version>.md；
 * 3. 测试文件数（tests/*.test.ts）与 docs/09 声明一致；
 * 4. 截图数量（screenshots/ 文件数）与 README 声明一致；
 * 5. 需求条目数（docs/01 `### REQ-`）与追踪矩阵行数（docs/04 `| REQ-`）一致；
 * 6. README 的测试计数与 docs/09 的「通过」计数一致。
 *
 * 用法：pnpm check:docs（CI 中作为独立步骤）
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const errors = []
const ok = []

function read(relative) {
  return readFileSync(join(root, relative), 'utf8')
}

function expect(condition, message) {
  if (condition) ok.push(message)
  else errors.push(message)
}

/** 检查编号是否从 1 连续且无重复。 */
function checkSequence(numbers, label, file) {
  const unique = [...new Set(numbers)].sort((a, b) => a - b)
  const missing = []
  for (let index = 1; index <= unique[unique.length - 1]; index += 1) {
    if (!unique.includes(index)) missing.push(index)
  }
  expect(numbers.length === new Set(numbers).size, `${file}：${label} 无重复编号`)
  expect(missing.length === 0, `${file}：${label} 编号连续（缺 ${missing.slice(0, 10).join(', ') || '无'}）`)
}

const adrNumbers = [...read('docs/07-架构说明与ADR.md').matchAll(/^### ADR-(\d+) /gm)].map((m) => Number(m[1]))
checkSequence(adrNumbers, 'ADR', 'docs/07')
expect(adrNumbers.length > 0, 'docs/07：至少 1 条 ADR')

const decisionNumbers = [...read('docs/11-决策登记与问题答复.md').matchAll(/\| D-(\d+) \|/g)].map((m) => Number(m[1]))
checkSequence(decisionNumbers, '决策 D', 'docs/11')

const kiNumbers = [...read('docs/12-已知问题与限制.md').matchAll(/\*\*KI-(\d+)\*\*/g)].map((m) => Number(m[1]))
checkSequence(kiNumbers, '已知问题 KI', 'docs/12')

// KI 标题声明的条数需与实际编号数量一致（防多轮迭代后标题漂移）
const kiHeader = /本文共 (\d+) 条/.exec(read('docs/12-已知问题与限制.md'))?.[1]
expect(
  Number(kiHeader) === kiNumbers.length,
  "docs/12：标题声明 " + (kiHeader ?? "缺失") + " 条，实际 " + kiNumbers.length + " 条"
)

// REL 标签 ↔ 发布说明文件
const tags = execSync('git tag -l "REL-*"', { cwd: root, encoding: 'utf8' })
  .split('\n')
  .map((tag) => tag.trim())
  .filter(Boolean)
for (const tag of tags) {
  const version = tag.replace(/^REL-/, '')
  const file = `docs/14-发布说明-v${version}.md`
  expect(existsSync(join(root, file)), `标签 ${tag} 存在发布说明 ${file}`)
}
expect(tags.length >= 3, `REL 标签数量（当前 ${tags.length}）`)
expect(existsSync(join(root, 'docs/16-质量与门禁自查.md')), 'docs/16 门禁自查报告存在')

// 测试文件数
const testFiles = readdirSync(join(root, 'tests')).filter((name) => name.endsWith('.test.ts')).length
const testDoc = read('docs/09-测试计划与结果.md')
const docTestFiles = Number((/^\| 测试文件 \| (\d+) \|/m.exec(testDoc) ?? [])[1])
expect(docTestFiles === testFiles, `测试文件数一致：实际 ${testFiles}，docs/09 声明 ${docTestFiles ?? '缺失'}`)

// 截图数量
const shotFiles = readdirSync(join(root, 'screenshots')).filter((name) => name.endsWith('.png')).length
const readme = read('README.md')
const readmeShots = Number(/共 (\d+) 张，见 `screenshots\/`/.exec(readme)?.[1] ?? NaN)
expect(readmeShots === shotFiles, `截图数量一致：实际 ${shotFiles}，README 声明 ${Number.isNaN(readmeShots) ? '缺失' : readmeShots}`)

// 需求条目 vs 追踪矩阵
const requirementCount = [...read('docs/01-需求目录.md').matchAll(/^### REQ-[\d-]+/gm)].length
const matrixRows = [...read('docs/04-需求追踪矩阵.md').matchAll(/^\| REQ-[\d-]+/gm)].length
expect(matrixRows === requirementCount, `需求条目一致：docs/01 ${requirementCount} 条，docs/04 ${matrixRows} 行`)

// 测试计数：README vs docs/09 通过数
const docPassed = Number(/^\| 通过 \| (\d+)（常规）/m.exec(testDoc)?.[1] ?? NaN)
const readmeTests = Number(/typecheck \+ (\d+) 个自动化测试/.exec(readme)?.[1] ?? NaN)
expect(
  docPassed === readmeTests,
  `常规用例通过数一致：docs/09 ${Number.isNaN(docPassed) ? '缺失' : docPassed}，README ${Number.isNaN(readmeTests) ? '缺失' : readmeTests}`
)

if (errors.length > 0) {
  console.error(`[docs] 发现 ${errors.length} 处不一致：`)
  for (const error of errors) console.error(`  ✗ ${error}`)
  process.exit(1)
}
console.log(`[docs] 通过 ${ok.length} 项一致性检查（ADR ${adrNumbers.length} / D ${decisionNumbers.length} / KI ${kiNumbers.length} / REL ${tags.length} / 测试 ${testFiles} / 截图 ${shotFiles} / 需求 ${requirementCount}）`)
