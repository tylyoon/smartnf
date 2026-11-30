"""Add common healthcare UI assets without replacing existing page bodies."""
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]
ASSETS = [('link', '/css/healthcare-ui.css'), ('script', '/js/healthcare-ui.js')]

def install(path):
    original = path.read_bytes()
    text = original.decode('utf-8')
    if '</head>' not in text.lower() or '<main' not in text.lower():
        raise ValueError('TEMPLATE_NOT_RECOGNIZED')
    for kind, asset in ASSETS:
        text = re.sub(r'<link\b[^>]*href=["\']' + re.escape(asset) + r'(?:\?[^"\']*)?["\'][^>]*>', '', text) if kind == 'link' else re.sub(r'<script\b[^>]*src=["\']' + re.escape(asset) + r'(?:\?[^"\']*)?["\'][^>]*>\s*</script>', '', text)
    tags = '<link rel="stylesheet" href="/css/healthcare-ui.css?v=20261027-ui3"><script defer src="/js/healthcare-ui.js?v=20261027-ui3"></script>'
    pos = text.lower().index('</head>')
    text = text[:pos] + tags + text[pos:]
    if text.encode('utf-8') == original:
        return 'already_installed'
    backup = path.with_name(path.name + '.before_healthcare_ui.bak')
    if not backup.exists():
        shutil.copyfile(path, backup)
    temp = path.with_name(path.name + '.healthcare_ui.tmp')
    temp.write_bytes(text.encode('utf-8'))
    temp.replace(path)
    return 'installed'

def main():
    folder = ROOT / 'src/main/resources/templates/preview/health'
    paths = [folder / (name + '.html') for name in ('info','foods','recommendations','diet')]
    if any(not p.is_file() for p in paths):
        print('중단: 헬스케어 4개 원본 화면 파일을 먼저 확인하세요. 변경 없음.')
        raise SystemExit(1)
    for path in paths:
        print(path.name, install(path))
    print('공통 화면 연결 완료 / 기존 입력·추천·지도·저장 규칙 유지')

if __name__ == '__main__':
    main()
