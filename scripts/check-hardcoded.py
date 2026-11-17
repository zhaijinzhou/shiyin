"""扫描渲染层用户可见的硬编码中文（粗略启发式，供人工复核）。

只报告可能是界面文案的行：包含中文字符、且不是注释、不是 console 日志、
不是字符串常量用作 key 的情况。输出后人工判断是否需要接入 i18n。
"""
import re
import pathlib

CJK = re.compile('[\u4e00-\u9fff]')
COMMENT = re.compile(r'^\s*(//|/\*|\*|<!--)')
CONSOLE = re.compile(r'console\.(log|error|warn|info)')
ARIA_TITLE = re.compile(r'(aria-label|title|placeholder|alt)="[^"]*[\u4e00-\u9fff]')

base = pathlib.Path('src/renderer/src')
files = sorted(base.rglob('*.tsx')) + sorted(base.rglob('*.ts'))
findings = []
for path in files:
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), start=1):
        if not CJK.search(line):
            continue
        stripped = line.strip()
        if COMMENT.match(stripped) or CONSOLE.search(line):
            continue
        # 提取 JSX 文本或属性字符串中的中文
        texts = []
        for match in re.finditer(r'>([^<>{}\n]*[\u4e00-\u9fff][^<>{}\n]*)<', line):
            texts.append(match.group(1).strip())
        for match in ARIA_TITLE.finditer(line):
            texts.append(match.group(0))
        for match in re.finditer(r"(['\"])([^'\"]*[\u4e00-\u9fff][^'\"]*)\1", line):
            texts.append(match.group(2))
        for match in re.finditer(r'`([^`]*[\u4e00-\u9fff][^`]*)`', line):
            texts.append(match.group(1))
        if texts:
            findings.append((str(path), number, texts))

print('发现 %d 处可能硬编码的界面文案：' % len(findings))
for path, number, texts in findings:
    print('%s:%d  %s' % (path, number, ' | '.join(texts)))
