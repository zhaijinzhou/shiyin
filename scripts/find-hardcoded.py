import re
import pathlib

pat = re.compile('[\u4e00-\u9fff]')
base = pathlib.Path('src/renderer/src')
files = sorted(base.rglob('*.tsx')) + sorted(base.rglob('*.ts'))
for p in files:
    lines = p.read_text(encoding='utf-8').splitlines()
    hits = [(i + 1, l.strip()) for i, l in enumerate(lines) if pat.search(l)]
    if hits:
        print('--- %s (%d)' % (p, len(hits)))
        for n, l in hits:
            print('  %d: %s' % (n, l[:160]))
