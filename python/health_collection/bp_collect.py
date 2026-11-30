#!/usr/bin/env python3
"""SmartNF 혈압 출처 확인기. Python 3.11+, 외부 패키지 불필요.

원문 본문·이미지·개인정보를 저장하거나 평가 규칙을 활성화하지 않습니다.
--validate: 참조 관계 검사 / --check-online: 공개 페이지 메타데이터 확인
"""
from __future__ import annotations
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
from urllib.parse import urlparse
from urllib.request import Request, HTTPRedirectHandler
from urllib.error import URLError, HTTPError
from urllib.robotparser import RobotFileParser
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
REFERENCE = ROOT / 'data' / 'reference'
USER_AGENT = 'SmartNF-MetadataCheck/0.1'
HOSTS = {'health.kdca.go.kr', 'health.amc.seoul.kr'}
MAX_BYTES = 2_000_000
KST = timezone(timedelta(hours=9))


def read_json(path: Path):
    return json.loads(path.read_text(encoding='utf-8'))


def safe_url(url: str) -> bool:
    p = urlparse(url)
    return p.scheme == 'https' and p.hostname in HOSTS and not p.username and not p.password and p.port in (None, 443)


class MetadataParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.title_parts = [], []
        self.skip = 0
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.skip += 1
        if tag == 'title':
            self.in_title = True

    def handle_endtag(self, tag):
        if tag in ('script', 'style'):
            self.skip = max(0, self.skip - 1)
        if tag == 'title':
            self.in_title = False

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)
            if self.in_title:
                self.title_parts.append(data)


def extract_metadata(body: bytes, expected_title: str, charset: str = 'utf-8') -> dict:
    # HTML은 메모리에서만 분석하고 파일에 쓰지 않습니다.
    parser = MetadataParser()
    parser.feed(body.decode(charset, errors='replace'))
    text = re.sub(r'\s+', ' ', ' '.join(parser.parts)).strip()
    title = re.sub(r'\s+', ' ', ' '.join(parser.title_parts)).strip()
    if not title or expected_title not in text:
        raise ValueError('예상 제목을 확인하지 못함: 로그인/오류/페이지 변경 여부 확인')
    def date_after(label):
        match = re.search(label + r'\s*:?\s*(\d{4}-\d{2}-\d{2})', text)
        return match.group(1) if match else None
    metadata = dict(page_title=title, expected_title_found=True,
                    published_at=date_after('등록일자'), updated_at=date_after('업데이트'),
                    rights_marker_seen='상업적이용금지' in text.replace(' ', '') and '변경금지' in text.replace(' ', ''))
    canonical = json.dumps(metadata, ensure_ascii=False, sort_keys=True).encode('utf-8')
    metadata['metadata_sha256'] = hashlib.sha256(canonical).hexdigest()
    return metadata


def validate_reference(registry=None, notes=None, mapping=None):
    registry = registry or read_json(REFERENCE / 'sources.json')
    notes = notes or read_json(REFERENCE / 'review_notes.json')
    mapping = mapping or read_json(REFERENCE / 'action_evidence_map.json')
    sources = registry['sources']
    ids = [row['source_id'] for row in sources]
    if len(set(ids)) != len(ids):
        raise ValueError('중복 source_id')
    for row in sources:
        if not safe_url(row['url']):
            raise ValueError('등록 출처 URL 확인 필요')
        if row.get('runtime_enabled') is not False or row.get('body_archive_allowed') is not False:
            raise ValueError('연구용 패키지에서는 서비스 활성화/본문 보관을 허용하지 않음')
    for row in notes['items'] + mapping['actions']:
        links = row.get('source_ids', row.get('sources', []))
        if not links or not set(links) <= set(ids):
            raise ValueError('연결되지 않은 근거 출처')
        if row.get('runtime_enabled') is not False:
            raise ValueError('검토 메모/행동 매핑은 서비스 활성화 불가')
    action_ids = [row['action_id'] for row in mapping['actions']]
    if len(set(action_ids)) != len(action_ids):
        raise ValueError('중복 action_id')
    return registry, notes, mapping


class SafeRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not safe_url(newurl):
            raise ValueError('허용된 공식 출처 밖으로 리다이렉트되어 중단')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url: str, timeout: float):
    if not safe_url(url):
        raise ValueError('허용되지 않은 URL')
    from urllib.request import build_opener
    opener = build_opener(SafeRedirectHandler())
    with opener.open(Request(url, headers={'User-Agent': USER_AGENT}), timeout=timeout) as response:
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError('응답 크기 제한 초과')
        return body, response.headers.get_content_charset() or 'utf-8', response.status


def robots_allowed(url, timeout, cache):
    parsed = urlparse(url)
    origin = f'{parsed.scheme}://{parsed.netloc}'
    if origin in cache and isinstance(cache[origin], str):
        raise ValueError(cache[origin])
    if origin not in cache:
        try:
            body, charset, _ = fetch(origin + '/robots.txt', timeout)
            robot = RobotFileParser()
            robots_text = body.decode(charset, errors='replace')
            if '<html' in robots_text.lower() or '<!doctype' in robots_text.lower():
                raise ValueError('ROBOTS_INVALID_RESPONSE')
            robot.parse(robots_text.splitlines())
            cache[origin] = robot
        except HTTPError as exc:
            if exc.code == 404:
                cache[origin] = None  # robots.txt 404는 별도 상태로 표시
            else:
                cache[origin] = 'ROBOTS_HTTP_ERROR'
                raise ValueError('ROBOTS_HTTP_ERROR') from exc
        except (URLError, OSError, ValueError) as exc:
            cache[origin] = 'ROBOTS_UNAVAILABLE'
            raise ValueError('ROBOTS_UNAVAILABLE') from exc
    robot = cache[origin]
    if robot is not None and not robot.can_fetch(USER_AGENT, url):
        raise ValueError('ROBOTS_DISALLOWED')
    return 'not_provided_404' if robot is None else 'allowed_by_robots'


def check_online(sources, timeout=10.0, previous=None):
    old = {row['source_id']: row for row in (previous or {}).get('results', []) if row.get('status') == 'metadata_checked'}
    results, cache = [], {}
    for index, source in enumerate(sources):
        row = dict(source_id=source['source_id'], url=source['url'], checked_at=datetime.now(KST).isoformat(),
                   rights_status='review_required', clinical_status='not_approved', runtime_enabled=False)
        try:
            row['robots_status'] = robots_allowed(source['url'], timeout, cache)
            body, charset, status = fetch(source['url'], timeout)
            row.update(extract_metadata(body, source['title'], charset))
            row.update(status='metadata_checked', http_status=status)
            before = old.get(source['source_id'])
            row['metadata_changed'] = None if before is None else row['metadata_sha256'] != before['metadata_sha256']
            del body
        except (URLError, OSError, ValueError, LookupError) as exc:
            # 실패 응답 본문은 저장하지 않고 오류 종류만 남깁니다.
            row.update(status='check_failed', error_type=type(exc).__name__)
            safe_codes = {'ROBOTS_HTTP_ERROR', 'ROBOTS_UNAVAILABLE', 'ROBOTS_DISALLOWED'}
            row['error_code'] = str(exc) if str(exc) in safe_codes else 'NETWORK_OR_PAGE_CHECK_FAILED'
            if isinstance(exc, HTTPError):
                row['http_status'] = exc.code
        results.append(row)
        print(source['source_id'] + ': ' + row['status'])
        if index + 1 < len(sources):
            time.sleep(0.5)
    return dict(schema_version='0.1', checked_at=datetime.now(KST).isoformat(),
                collection_scope='public_metadata_only', body_saved=False,
                warning='메타데이터 확인은 본문 수집/이용허락/임상 승인/변경 없음 보장이 아님', results=results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--validate', action='store_true', help='파일/근거 연결 검사. 네트워크 사용 없음')
    parser.add_argument('--check-online', action='store_true', help='공개 메타데이터 확인. 본문 저장 없음')
    parser.add_argument('--source', action='append', help='확인할 source_id. 여러 번 지정 가능')
    parser.add_argument('--timeout', type=float, default=10.0)
    parser.add_argument('--previous', type=Path, help='이전 metadata 보고서와 제목/날짜 등의 변경 비교')
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'data' / 'runs')
    args = parser.parse_args()
    if not 1 <= args.timeout <= 30:
        parser.error('--timeout은 1~30초')
    registry, notes, mapping = validate_reference()
    print(f"참조 검사 통과: 출처 {len(registry['sources'])} / 검토 {len(notes['items'])} / 행동 {len(mapping['actions'])}")
    if not args.check_online:
        return 0
    chosen = set(args.source or [row['source_id'] for row in registry['sources']])
    if not chosen <= {row['source_id'] for row in registry['sources']}:
        parser.error('등록되지 않은 source_id')
    previous = read_json(args.previous) if args.previous else None
    report = check_online([row for row in registry['sources'] if row['source_id'] in chosen], args.timeout, previous)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    filename = datetime.now(KST).strftime('%Y%m%d_%H%M%S') + '_' + uuid4().hex[:8] + '.json'
    dest = args.output_dir / filename
    dest.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('결과 파일: ' + str(dest))
    print('본문/이미지 저장·서비스 규칙 변경 없음. 실패 시 이전 결과 파일 유지.')
    return 1 if any(row['status'] != 'metadata_checked' for row in report['results']) else 0


if __name__ == '__main__':
    raise SystemExit(main())
