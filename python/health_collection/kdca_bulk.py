#!/usr/bin/env python3
"""KDCA approved API collector. Python 3.11+, standard library only."""
import argparse
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import unicodedata
from urllib.parse import urlencode, urlparse, unquote
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError
import xml.etree.ElementTree as ET

BASE = Path(__file__).resolve().parent
PROJECT = BASE.parents[1]
REFERENCE = BASE / 'data/reference'
OUTPUT = BASE / 'data/api'
CONFIG = PROJECT / '.env.kdca.local'
ENDPOINT = 'https://api.kdca.go.kr/api/provide/healthInfo'
LIMIT = 8_000_000


class CollectionError(ValueError):
    """Only fixed, locally defined codes; never provider text or URLs."""
    pass


def normalize(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value)).casefold()


def classify(title, rules):
    text = normalize(title)
    found = {}
    for group, words in rules.items():
        hits = [word for word in words if normalize(word) in text]
        if hits:
            found[group] = hits
    return found or {'미분류': []}


def load_catalog(path):
    records = json.loads(path.read_text(encoding='utf-8'))['records']
    seen = set()
    for row in records:
        cid = str(row['content_id'])
        if not re.fullmatch(r'[0-9]{1,10}', cid) or cid in seen:
            raise ValueError('INVALID_CATALOG_ID')
        seen.add(cid)
        row['content_id'] = cid
    return records


def git_ok(*args):
    return subprocess.run(['git', '-C', str(PROJECT), *args],
                          capture_output=True, check=False)


def protect_config(setup=False):
    if git_ok('rev-parse', '--show-toplevel').returncode:
        raise ValueError('프로젝트 Git 저장소에서 실행하세요.')
    tracked = git_ok('ls-files', '--', '.env.kdca.local')
    if tracked.returncode or tracked.stdout.strip():
        raise ValueError('.env.kdca.local의 Git 등록 상태를 확인하세요.')
    if git_ok('check-ignore', '-q', '--', '.env.kdca.local').returncode:
        if not setup:
            raise ValueError('먼저 --setup을 실행하세요. 비밀 설정 제외가 필요합니다.')
        with (PROJECT / '.gitignore').open('a', encoding='utf-8') as stream:
            stream.write('\n# KDCA local token\n/.env.kdca.local\n')
    if git_ok('check-ignore', '-q', '--', '.env.kdca.local').returncode:
        raise ValueError('비밀 설정 Git 제외 확인 실패')


def setup():
    protect_config(setup=True)
    if CONFIG.exists():
        raise ValueError('설정이 이미 있습니다. 기존 파일은 덮어쓰지 않습니다.')
    token = getpass.getpass('KDCA TOKEN (입력 내용 숨김): ').strip()
    confirm = getpass.getpass('TOKEN 다시 입력: ').strip()
    if not token or token != confirm or any(c in token for c in '\r\n'):
        raise ValueError('TOKEN이 비어 있거나 일치하지 않습니다.')
    # Accept a token value only, never a full URL.
    if '://' in token or '?' in token or '&' in token:
        raise ValueError('주소 전체가 아닌 TOKEN 값만 입력하세요.')
    fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as stream:
        stream.write('KDCA_TOKEN=' + token + '\n')
    print('TOKEN 저장 완료. 기존 DB 설정과 run_local.sh는 변경하지 않았습니다.')


def read_token():
    protect_config()
    lines = CONFIG.read_text(encoding='utf-8-sig').splitlines()
    values = [line.split('=', 1)[1] for line in lines if line.startswith('KDCA_TOKEN=')]
    if len(values) != 1 or not values[0].strip():
        raise ValueError('TOKEN 설정을 확인하세요.')
    return unquote(values[0].strip())


class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlparse(newurl)
        if (parsed.scheme != 'https' or parsed.hostname != 'api.kdca.go.kr'
                or parsed.port not in (None, 443) or parsed.username or parsed.password):
            raise ValueError('UNSAFE_REDIRECT')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def tag(element):
    return element.tag.rsplit('}', 1)[-1].replace('_', '').upper()


def first(root, *names):
    names = set(names)
    return next(((node.text or '').strip() for node in root.iter()
                 if tag(node) in names), '')


def parse_payload(raw, content_id):
    text = raw.decode('utf-8-sig')
    if '\x00' in text:
        raise ValueError('UNSUPPORTED_XML_ENCODING')
    # Reject XML declarations that could expand external/local entities.
    if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('UNSAFE_XML')
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        # The supplied guide shows HEAD and svc as separate root fragments.
        text = re.sub(r'^\s*<\?xml[^?]*\?>', '', text, count=1)
        root = ET.fromstring('<response>' + text + '</response>')
    if first(root, 'CODE') not in ('S001', '0'):
        raise ValueError('API_NOT_SUCCESS')
    response_id = first(root, 'CNTNTSSN')
    if not response_id:
        raise CollectionError('RESPONSE_ID_MISSING')
    if response_id != content_id:
        raise CollectionError('RESPONSE_ID_MISMATCH')
    title = first(root, 'CNTNTSSJ')
    if not title:
        raise CollectionError('RESPONSE_TITLE_MISSING')
    sections = []
    for node in root.iter():
        if tag(node) == 'CNTNTSCL':
            sections.append({'section_id': first(node, 'CNTNTSCLSN'),
                             'title': first(node, 'CNTNTSCLNM'),
                             'html': first(node, 'CNTNTSCLCN')})
    if not title or not any(s['html'] for s in sections):
        raise CollectionError('EMPTY_CONTENT')
    return {'content_id': content_id, 'title': title, 'sections': sections,
            'runtime_enabled': False, 'clinical_status': 'not_approved'}


def curl_fetch(url, timeout):
    executable = shutil.which('curl.exe') or shutil.which('curl')
    if not executable:
        raise CollectionError('CURL_NOT_FOUND')
    # Credential-bearing URL goes through stdin, never process arguments/files.
    # Disable user curlrc; keep certificate verification; do not follow redirects.
    command = [executable, '--disable', '--config', '-', '--silent', '--show-error',
               '--proto', '=https', '--connect-timeout', '10', '--max-time', str(timeout),
               '--max-filesize', str(LIMIT), '--output', '-', '--write-out',
               '\nSMARTNF_HTTP_STATUS:%{http_code}']
    config = ('url = "' + url + '"\nheader = "Accept: application/xml"\n'
              'user-agent = "SmartNF-ApprovedAPI/0.2"\n').encode('ascii')
    try:
        result = subprocess.run(command, input=config, capture_output=True,
                                timeout=timeout + 5, check=False)
    except subprocess.TimeoutExpired:
        raise CollectionError('CURL_TIMEOUT') from None
    if result.returncode:
        code = {28: 'CURL_TIMEOUT', 35: 'CURL_TLS_FAILED', 60: 'CURL_CERTIFICATE_FAILED',
                63: 'RESPONSE_TOO_LARGE'}.get(result.returncode, 'CURL_TRANSFER_FAILED')
        raise CollectionError(code)
    raw, marker, status = result.stdout.rpartition(b'\nSMARTNF_HTTP_STATUS:')
    if not marker or not re.fullmatch(rb'2[0-9]{2}', status):
        if status in (b'401', b'403', b'429'):
            raise CollectionError('HTTP_' + status.decode('ascii'))
        raise CollectionError('CURL_HTTP_NOT_SUCCESS')
    return raw


def fetch_raw(content_id, token, timeout, transport='python'):
    url = ENDPOINT + '?' + urlencode({'TOKEN': token, 'cntntsSn': content_id})
    if transport == 'curl':
        raw = curl_fetch(url, timeout)
    else:
        request = Request(url, headers={'User-Agent': 'SmartNF-ApprovedAPI/0.1',
                                        'Accept': 'application/xml'})
        with build_opener(SafeRedirect()).open(request, timeout=timeout) as response:
            raw = response.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError('RESPONSE_TOO_LARGE')
    # Never store a response which echoes credentials, including URL encoding.
    encoded = urlencode({'TOKEN': token}).split('=', 1)[1]
    if any(secret.encode() in raw for secret in (token, encoded)):
        raise ValueError('SECRET_IN_RESPONSE')
    return raw


def fetch(content_id, token, timeout, transport='python'):
    raw = fetch_raw(content_id, token, timeout, transport)
    return raw, parse_payload(raw, content_id)


def cached(content_id):
    try:
        payload = json.loads((OUTPUT / (content_id + '.json')).read_text(encoding='utf-8'))
        raw = (OUTPUT / (content_id + '.xml')).read_bytes()
        return (hashlib.sha256(raw).hexdigest() == payload['sha256']
                and parse_payload(raw, content_id)['title'] == payload['title'])
    except (OSError, ValueError, KeyError, ET.ParseError, UnicodeError):
        return False


def atomic_write(path, data):
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_bytes(data)
    temporary.replace(path)


def download(records, token, delay, timeout, rules, transport='python'):
    tracked = git_ok('ls-files', '--', 'python/health_collection/data/api')
    if tracked.returncode or tracked.stdout.strip():
        raise ValueError('API 원본 출력 폴더가 Git에 등록되어 있습니다.')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    # Unconditional output ignore, separate from token config.
    (OUTPUT / '.gitignore').write_text('*\n!.gitignore\n', encoding='utf-8')
    results = []
    for index, row in enumerate(records):
        cid = row['content_id']
        if cached(cid):
            results.append({'content_id': cid, 'status': 'already_verified'})
            print(cid + ': already_verified')
            continue
        if index:
            time.sleep(delay)
        try:
            raw, parsed = fetch(cid, token, timeout, transport)
            parsed.update({'sha256': hashlib.sha256(raw).hexdigest(),
                           'collected_at': datetime.now(timezone.utc).isoformat(),
                           'keyword_matches': classify(parsed['title'], rules),
                           'classification_scope': 'title_only'})
            # Both payloads are fully validated before any previous file changes.
            encoded = json.dumps(parsed, ensure_ascii=False, indent=2).encode('utf-8')
            atomic_write(OUTPUT / (cid + '.xml'), raw)
            atomic_write(OUTPUT / (cid + '.json'), encoded)
            status = 'collected'
        except Exception as error:
            # Do not print exception text/URL/provider messages: may echo TOKEN.
            if isinstance(error, CollectionError):
                status = 'failed_' + str(error)
            else:
                status = 'http_' + str(error.code) if isinstance(error, HTTPError) else 'failed_' + type(error).__name__
        results.append({'content_id': cid, 'status': status})
        print(cid + ': ' + status)
        # Checkpoint after each item so interrupted runs can resume.
        atomic_write(OUTPUT / 'last_run.json', json.dumps(results, ensure_ascii=False, indent=2).encode())
        if (status in ('http_401', 'http_403', 'http_429', 'failed_ValueError')
                or status.startswith(('failed_RESPONSE_', 'failed_HTTP_', 'failed_CURL_'))):
            print('인증·응답·호출 제한 확인이 필요하여 추가 호출을 중단합니다. 성공 원본은 유지합니다.')
            break
    counts = {}
    for result in results:
        counts[result['status']] = counts.get(result['status'], 0) + 1
    print('이번 실행 결과: ' + ' / '.join(f'{key}={value}' for key, value in counts.items()))
    pending = [r['content_id'] for r in results if r['status'].startswith(('failed_', 'http_'))]
    if pending:
        print('확인 필요 ID: ' + ', '.join(pending))
    if len(results) < len(records):
        print(f'미처리: {len(records) - len(results)}건. 전체 처리가 완료되지 않았습니다.')
    atomic_write(OUTPUT / 'last_run.json', json.dumps(results, ensure_ascii=False, indent=2).encode())
    summary = {'expected_count': len(records), 'processed_count': len(results),
               'unprocessed_count': len(records) - len(results), 'counts': counts,
               'pending_ids': pending}
    atomic_write(OUTPUT / 'last_summary.json', json.dumps(summary, ensure_ascii=False, indent=2).encode())
    return 1 if pending else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--setup', action='store_true')
    parser.add_argument('--download', action='store_true')
    parser.add_argument('--id', action='append', default=[])
    parser.add_argument('--all-catalog', action='store_true')
    parser.add_argument('--catalog', type=Path, default=REFERENCE / 'health_catalog.json')
    parser.add_argument('--expected-count', type=int)
    parser.add_argument('--delay', type=float, default=1.0)
    parser.add_argument('--timeout', type=float, default=30.0)
    parser.add_argument('--transport', choices=('python', 'curl'), default='python')
    args = parser.parse_args()
    if args.setup:
        setup()
        return 0
    if args.delay < 1 or not 1 <= args.timeout <= 120:
        raise ValueError('delay는 1초 이상, timeout은 1~120초로 설정하세요.')
    catalog = load_catalog(args.catalog)
    rules = json.loads((REFERENCE / 'health_keywords.json').read_text(encoding='utf-8'))['groups']
    if args.expected_count is not None and len(catalog) != args.expected_count:
        raise ValueError(f'목록 {len(catalog)}건 / 기대 {args.expected_count}건: 개수 확인 필요')
    if args.id:
        if args.all_catalog or any(not re.fullmatch(r'[0-9]{1,10}', cid) for cid in args.id):
            raise ValueError('--id 값 또는 --all-catalog 조합을 확인하세요.')
        indexed = {r['content_id']: r for r in catalog}
        catalog = [indexed.get(cid, {'content_id': cid, 'title': '사용자 지정'})
                   for cid in dict.fromkeys(args.id)]
    print(f'대상 목록: {len(catalog)}건. 공개 기본 목록 669건은 신청 688건의 전체 목록과 다릅니다.')
    if args.download:
        if not args.id and not args.all_catalog:
            raise ValueError('먼저 --download --id 6765로 확인하세요.')
        return download(catalog, read_token(), args.delay, args.timeout, rules, args.transport)
    counts = {}
    for row in catalog:
        for group in classify(row['title'], rules):
            counts[group] = counts.get(group, 0) + 1
    for group, count in counts.items():
        print(f'{group}: {count}건')
    print('제목 기반 복수 분류입니다. 미분류도 수집 대상에 유지합니다. TOKEN/네트워크 사용 없음.')
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, OSError, KeyError) as error:
        # Configuration errors only; avoid file content and exception text leakage.
        print('설정/목록 확인 실패 (' + type(error).__name__ + '). 가이드를 확인하세요.')
        raise SystemExit(1)
