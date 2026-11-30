#!/usr/bin/env python3
"""Inspect 11 uncollected KDCA response structures; print no bodies or secrets."""
import json
import re
import time
import xml.etree.ElementTree as ET
import kdca_bulk as b

IDS = ['6783', '6785', '6787', '6786', '6758', '6781', '6587', '6777', '6757', '6782', '6784']


def inspect(raw, requested_id):
    text = raw.decode('utf-8-sig')
    if '\x00' in text or '<!DOCTYPE' in text.upper() or '<!ENTITY' in text.upper():
        raise b.CollectionError('UNSAFE_XML')
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        text = re.sub(r'^\s*<\?xml[^?]*\?>', '', text, count=1)
        root = ET.fromstring('<response>' + text + '</response>')
    nodes = list(root.iter())
    sections = [node for node in nodes if b.tag(node) == 'CNTNTSCL']
    fields = [node for node in nodes if b.tag(node) == 'CNTNTSCLCN']
    containers = [node for node in nodes if b.tag(node) == 'CNTNTSCLLIST']
    direct = sum(bool((node.text or '').strip()) for node in fields)
    nested = sum(bool(''.join(node.itertext()).strip()) for node in fields)
    id_match = b.first(root, 'CNTNTSSN') == requested_id
    success = b.first(root, 'CODE') in ('S001', '0')
    title_present = bool(b.first(root, 'CNTNTSSJ'))
    if not success:
        status = 'API_NOT_SUCCESS'
    elif not id_match:
        status = 'IDENTITY_NOT_CONFIRMED'
    elif not title_present:
        status = 'TITLE_MISSING'
    elif not sections:
        status = 'NO_SECTION_NODES'
    elif not fields:
        status = 'NO_BODY_FIELDS'
    elif not nested:
        status = 'EMPTY_BODY_FIELDS'
    elif not direct:
        status = 'NESTED_BODY_STRUCTURE'
    else:
        try:
            b.parse_payload(raw, requested_id)
            status = 'NOW_VALID'
        except ValueError:
            status = 'PARSE_REVIEW_REQUIRED'
    # Values are fixed labels, booleans and counts only. Never response text.
    return {'content_id': requested_id, 'status': status, 'api_success': success,
            'id_matches': id_match, 'title_present': title_present,
            'section_containers': len(containers), 'section_nodes': len(sections),
            'body_fields': len(fields), 'direct_nonempty_fields': direct,
            'alltext_nonempty_fields': nested,
            'body_child_elements': sum(len(node) for node in fields),
            'container_child_elements': sum(len(node) for node in containers)}


def main():
    token = b.read_token()
    tracked = b.git_ok('ls-files', '--', 'python/health_collection/data/api')
    if tracked.returncode or tracked.stdout.strip():
        print('출력 폴더 Git 등록 상태를 확인하세요.')
        return 1
    b.OUTPUT.mkdir(parents=True, exist_ok=True)
    (b.OUTPUT / '.gitignore').write_text('*\n!.gitignore\n', encoding='utf-8')
    results = []
    for index, cid in enumerate(IDS):
        if index:
            time.sleep(1)
        try:
            raw = b.fetch_raw(cid, token, 30, 'curl')
            result = inspect(raw, cid)
        except Exception as error:
            result = {'content_id': cid, 'status': 'DIAG_FAILED_' + type(error).__name__}
        results.append(result)
        print(json.dumps(result, ensure_ascii=False))
        b.atomic_write(b.OUTPUT / 'diagnostics_11.json',
                       json.dumps({'requested_count': len(IDS), 'results': results,
                                   'body_saved': False}, ensure_ascii=False, indent=2).encode('utf-8'))
        if result['status'] in ('API_NOT_SUCCESS', 'IDENTITY_NOT_CONFIRMED', 'TITLE_MISSING') or result['status'].startswith('DIAG_FAILED_'):
            print('응답·연결 확인이 필요하여 추가 진단 호출을 중단합니다.')
            break
    print(f'진단 완료: {len(results)}/{len(IDS)}건. 본문·TOKEN 출력 및 성공 원본 변경 없음.')
    return 0 if len(results) == len(IDS) else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        print('설정 확인 필요: ' + type(error).__name__)
        raise SystemExit(1)
