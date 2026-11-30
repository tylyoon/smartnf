"""SmartNF adapters -> review candidates. Python 3.11+, stdlib; OCR/RPA optional.
No credentials or raw HTML/images are sent to SmartNF or any LLM.
"""
import argparse
from datetime import datetime, date, timedelta, timezone
from decimal import Decimal
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET

MAX_BYTES = 2_000_000
PROVIDERS = {'11ST': 'www.11st.co.kr', 'HOMEPLUS': 'm.my.homeplus.co.kr',
             'LOTTE': 'www.mlotte.net', 'EMART': 'emartapp.emart.com', 'TRADERS': 'store.traders.co.kr'}
UA = 'SmartNFProductCollector/1.0'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def fetch(url):
    with urllib.request.build_opener(NoRedirect).open(
            urllib.request.Request(url, headers={'User-Agent': UA}), timeout=15) as response:
        data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError('응답 크기 제한 초과')
        return data

def official(provider, url):
    u = urllib.parse.urlsplit(url)
    return (u.scheme == 'https' and u.hostname == PROVIDERS.get(provider)
            and not u.username and not u.password and u.port in (None, 443))

def permitted(job):
    # A page being public does not establish collection/reuse permission.
    if job.get('collectionPermitted') is not True:
        raise ValueError('자동 수집·재사용 허용 확인 후 collectionPermitted=true 설정 필요')
    if job['provider'] != 'HOMEPLUS' or not official(job['provider'], job['url']):
        raise ValueError('온라인 수집은 확인된 홈플러스 공식 호스트만 지원; 다른 전단은 허용된 로컬 파일로 검토')
    robots_url = 'https://m.my.homeplus.co.kr/robots.txt'
    raw = fetch(robots_url).decode('utf-8')
    if not re.search(r'(?im)^\s*user-agent\s*:', raw) or '<html' in raw.lower():
        raise ValueError('robots 정책 확인 불가: 온라인 수집 중단, 로컬 자료 사용')
    robots = urllib.robotparser.RobotFileParser()
    robots.parse(raw.splitlines())
    if not robots.can_fetch(UA, job['url']):
        raise ValueError('robots 정책이 수집을 허용하지 않음')

def render(job):
    permitted(job)
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise ValueError('RPA 선택 의존성 playwright 및 Chromium 설치 필요')
    host = PROVIDERS[job['provider']]
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            context = browser.new_context(user_agent=UA, service_workers='block')
            # No external domains, downloads, login or challenge solving.
            context.route('**/*', lambda route: route.continue_() if
                          urllib.parse.urlsplit(route.request.url).hostname == host and
                          urllib.parse.urlsplit(route.request.url).scheme == 'https'
                          else route.abort())
            page = context.new_page()
            response = page.goto(job['url'], wait_until='domcontentloaded', timeout=20000)
            if response is None or response.status != 200 or not official(job['provider'], page.url):
                raise ValueError('RPA 응답·리다이렉트 확인 실패')
            text = page.locator('body').inner_text(timeout=5000)
            if any(x in text.lower() for x in ['captcha', 'access denied', '접근이 제한']):
                raise ValueError('접근 제한 감지: 수집 중단')
            if len(text.encode()) > MAX_BYTES:
                raise ValueError('RPA 본문 크기 제한 초과')
            return text
        finally:
            browser.close()

class Text(HTMLParser):
    def __init__(self):
        super().__init__(); self.depth = 0; self.parts = []
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'noscript'): self.depth += 1
        if not self.depth:
            if tag in ('p', 'div', 'li', 'br'): self.parts.append('\n')
            if tag == 'img': self.parts.append(dict(attrs).get('alt', '') + '\n')
    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript') and self.depth: self.depth -= 1
    def handle_data(self, data):
        if not self.depth: self.parts.append(data)

def korean_number(token):
    digits = dict(zip('영일이삼사오육칠팔구', range(10)))
    units = {'십': 10, '백': 100, '천': 1000}
    total = section = num = 0
    if '점' in token:
        a, b = token.split('점', 1)
        return str(korean_number(a)) + '.' + ''.join(str(digits[c]) for c in b)
    for c in token:
        if c in digits: num = digits[c]
        elif c in units: section += (num or 1) * units[c]; num = 0
        elif c == '만': total += (section + num or 1) * 10000; section = num = 0
    return total + section + num

def normalize(text):
    text = re.sub(r'([영일이삼사오육칠팔구십백천만점]+)(?=\s*(?:킬로그램|그램|원|퍼센트))',
                  lambda m: str(korean_number(m[1])), text)
    return text.replace('킬로그램', 'kg').replace('그램', 'g')

def base(job, text, name, price=None, grams=None, source_id=None):
    at = datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
    return dict(sourceType=job['sourceType'], provider=job['provider'],
                sourceId=source_id or hashlib.sha256(text.encode()).hexdigest()[:32],
                name=name[:300], merchant=job.get('merchant', job['provider']),
                grams=grams, price=price, url=job['url'], checkedAt=at,
                validFrom=job.get('validFrom', ''), validTo=job.get('validTo', ''),
                priceKind=job.get('priceKind', 'FLYER'), conditions=job.get('conditions', ''),
                branch=job.get('branch', ''), evidence=text[:2000], confirmed=False)

def candidates(job, raw):
    # Conservative suggestion only; dates/branch/conditions are never inferred as facts.
    raw = re.sub(r'[가-힣0-9]+번째\s*상품입니다[.。]?', '\n', raw)
    result = []
    for line in raw.splitlines():
        line = line.strip()
        if not line: continue
        text = normalize(line)
        prices = re.findall(r'(?<![\d.])([\d,]+)\s*원', text)
        weights = re.findall(r'(?<![\d.])([\d]+(?:\.[\d]+)?)\s*(kg|g)(?![a-z])', text, re.I)
        if not prices and not weights: continue
        grams = None
        if len(weights) == 1 and not re.search(r'[×*+]|\d\s*[xX]|세트|증정|[0-9]\s*(?:개입|팩입)', text):
            grams = float(Decimal(weights[0][0]) * (1000 if weights[0][1].lower() == 'kg' else 1))
        # Multiple prices, per-100g quotes and 1+1 need a reviewer; do not pick a sale price silently.
        price = int(prices[0].replace(',', '')) if len(prices) == 1 else None
        if re.search(r'100\s*g|백그램|부터|최대|하나사면|1\s*\+\s*1', text): grams = None; price = None
        source_id = hashlib.sha256((job['url']+'|'+str(len(result))).encode()).hexdigest()[:32]
        result.append(base(job, line, text[:150], price, grams, source_id))
        if len(result) >= 100: break
    return result

def local(job, root):
    path = (root / job['input']).resolve()
    # Explicit manifest inputs only, no shell commands or recursive directory scanning.
    if not path.is_file() or path.stat().st_size > MAX_BYTES: raise ValueError('로컬 입력 파일 크기·경로 확인 필요')
    if job['sourceType'] == 'OCR':
        if path.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp'):
            raise ValueError('OCR은 로컬 이미지 지원. PDF는 먼저 페이지 이미지로 변환')
        proc = subprocess.run(['tesseract', str(path), 'stdout', '-l', 'kor+eng'],
                              capture_output=True, timeout=45, check=True)
        if len(proc.stdout) > MAX_BYTES: raise ValueError('OCR 출력 크기 제한 초과')
        return proc.stdout.decode('utf-8')
    raw = path.read_text(encoding='utf-8')
    if path.suffix.lower() in ('.html', '.htm'):
        parser = Text(); parser.feed(raw); return ''.join(parser.parts)
    return raw

def eleven(job):
    key = os.environ.get('SMARTNF_ELEVENST_API_KEY', '')
    if not re.fullmatch(r'[A-Za-z0-9]{32}', key): raise ValueError('11번가 API 키 미설정·형식 확인 필요')
    query = job.get('query', '').strip()
    if not query or len(query) > 100: raise ValueError('검색어 확인 필요')
    params = urllib.parse.urlencode(dict(key=key, apiCode='ProductSearch', keyword=query, pageSize=20, sortCd='CP'))
    data = fetch('https://openapi.11st.co.kr/openapi/OpenApiService.tmall?' + params)
    if b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper(): raise ValueError('XML DTD 금지')
    doc = ET.fromstring(data)
    if doc.tag != 'ProductSearchResponse' or doc.find('.//ErrorCode') is not None: raise ValueError('API 응답·이용 권한 확인 필요')
    result = []
    today = datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    job = dict(job, validFrom=today, validTo=today, priceKind='ONLINE')
    for item in doc.findall('.//Product')[:20]:
        ident = item.findtext('ProductCode', '')
        if not re.fullmatch(r'\d{1,30}', ident): continue
        name = item.findtext('ProductName', '')
        try: price = float(Decimal(item.findtext('ProductPrice', '').replace(',', '')))
        except Exception: continue
        offer = base(job, name, name, price, None, ident)
        offer.update(url='https://www.11st.co.kr/products/' + ident, merchant=item.findtext('Seller', '') or '11번가')
        result.append(offer)
    return result

def run(manifest, output):
    data = json.loads(manifest.read_text(encoding='utf-8'))
    jobs = data['jobs']
    if not isinstance(jobs, list) or len(jobs) > 20: raise ValueError('작업은 최대 20개')
    offers, runs = [], []
    for i, job in enumerate(jobs):
        try:
            if job['sourceType'] not in ('API', 'CRAWL', 'RPA', 'OCR') or not official(job['provider'], job['url']):
                raise ValueError('수집 유형·공식 출처 URL 확인 필요')
            if job['sourceType'] == 'API':
                if job['provider'] != '11ST': raise ValueError('현재 API 어댑터는 11ST만 구현됨')
                rows = eleven(job)
            else:
                if 'input' in job: text = local(job, manifest.parent)
                elif job['sourceType'] == 'RPA': text = render(job)
                elif job['sourceType'] == 'CRAWL':
                    permitted(job); parser = Text(); parser.feed(fetch(job['url']).decode('utf-8')); text = ''.join(parser.parts)
                else: raise ValueError('OCR 로컬 이미지 input 필요')
                rows = candidates(job, text)
            remaining = max(0, 100 - len(offers))
            truncated = len(rows) > remaining
            offers.extend(rows[:remaining])
            runs.append(dict(job=i, provider=job['provider'], sourceType=job['sourceType'],
                             status='TRUNCATED' if truncated else ('REVIEW_REQUIRED' if rows else 'EMPTY'), count=min(len(rows), remaining)))
        except Exception as exc:
            # Do not log exception repr/URLs: network exceptions may include a key in a URL.
            safe = str(exc) if isinstance(exc, ValueError) else '수집 실패: 연결·선택 의존성·입력 파일을 확인하고 재실행하세요.'
            runs.append(dict(job=i, provider=job.get('provider', ''), status='FAILED', message=safe, recoverable=True))
    payload = dict(schemaVersion=1, offers=offers, runs=runs)
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix(output.suffix + '.tmp')
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8'); temp.replace(output)
    print(json.dumps(dict(output=str(output), candidates=len(offers), failed=sum(x['status']=='FAILED' for x in runs)), ensure_ascii=False))
    return payload

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    run(args.manifest, args.output)
