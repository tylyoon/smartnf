#!/usr/bin/env python3
"""Offline, evidence-located keyword classification of collected KDCA files."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from uuid import uuid4
import kdca_bulk as b

SOURCE = b.BASE / 'data/api'
DESTINATION = b.BASE / 'data/classified'
REFERENCE = b.BASE / 'data/reference'
ROLE_RULES = {
    '건강 지식': [],
    '식생활 관련': ['영양', '식이', '식사', '식생활', '식습관', '식단', '저염', '식품', '섭취'],
    '운동 관련': ['운동', '신체활동', '걷기', '유산소', '근력', '활동량'],
    '주의사항 검토': ['주의', '금기', '제한', '피해야', '권장하지', '의료진', '주치의', '담당의사'],
}


class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.blocked = []

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'noscript', 'template'):
            self.blocked.append(tag)
        if not self.blocked:
            self.parts.append(' ')

    def handle_endtag(self, tag):
        if self.blocked:
            if tag == self.blocked[-1]:
                self.blocked.pop()
        else:
            self.parts.append(' ')

    def handle_data(self, data):
        if not self.blocked:
            self.parts.append(data)


def clean_text_with_audit(html):
    parser = VisibleText()
    parser.feed(html)
    parser.close()
    text = ' '.join(parser.parts)
    text = re.sub(r'https?://\S+', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    widget_markers = ('LanguageMenu', 'MtPopUpList', 'TRANSLATE with',
                      'COPY THE URL BELOW', 'EMBED THE SNIPPET BELOW IN YOUR SITE',
                      'Enable collaborative features and customize widget')
    widget = any(marker.casefold() in text.casefold() for marker in widget_markers)
    # Drop only identified widget fragments without Korean health text.
    # Mixed/unrecognized material remains reviewable rather than broadly erased.
    if widget and not re.search(r'[가-힣]', text):
        return '', ['translation_widget_only']
    cleaned = re.sub(r'\bTRANSLATE\s+with(?:\s+x\b)?', '', text, flags=re.I)
    reasons = ['translation_widget_label_removed'] if cleaned != text else []
    return re.sub(r'\s+', ' ', cleaned).strip(), reasons


def plain_text(html):
    return clean_text_with_audit(html)[0]


def matches(text, groups):
    normalized = b.normalize(text)
    return {name: [word for word in words if b.normalize(word) in normalized]
            for name, words in groups.items()
            if any(b.normalize(word) in normalized for word in words)}


def reference_section(title):
    name = b.normalize(title)
    return any(term in name for term in ('참고문헌', '참고자료', '출처', '관련정보'))


def classify_document(document, groups, approved_ids, assignments=None):
    cid = document['content_id']
    title_matches = matches(document['title'], groups)
    body_groups, evidence, roles = set(), [], set()
    excluded = 0
    cleanup = []
    for index, section in enumerate(document['sections']):
        heading = section['title']
        if reference_section(heading):
            excluded += 1
            continue
        text, reasons = clean_text_with_audit(section['html'])
        if reasons:
            cleanup.append({'section_index': index, 'section_id': section['section_id'], 'reasons': reasons})
        if 'translation_widget_only' in reasons:
            continue
        section_matches = matches(heading + ' ' + text, groups)
        body_groups.update(section_matches)
        role_matches = matches(heading + ' ' + text, ROLE_RULES)
        if any(term in b.normalize(heading) for term in ('개요', '원인', '증상', '진단', '검사', '예후', '역학', '통계')):
            role_matches['건강 지식'] = []
        roles.update(role_matches)
        if section_matches or role_matches:
            evidence.append({'section_index': index, 'section_id': section['section_id'],
                             'section_title': heading, 'topic_terms': section_matches,
                             'content_role_terms': role_matches})
    assignment = (assignments or {}).get(cid)
    editorial_groups = []
    editorial_status = 'not_assigned'
    if assignment:
        if (assignment['expected_title'].strip() == document['title'].strip()
                and assignment['source_sha256'] == document.get('sha256')):
            editorial_groups = assignment.get('topic_groups', [])
            roles.update(assignment.get('content_roles', []))
            editorial_status = 'matched_title_and_source_hash'
        else:
            editorial_status = 'not_applied_source_changed'
    topic_groups = sorted(set(title_matches) | body_groups | set(editorial_groups))
    return {'content_id': cid, 'title': document['title'],
            'source_xml': f'data/api/{cid}.xml',
            'source_json': f'data/api/{cid}.json',
            'title_groups': sorted(title_matches), 'title_terms': title_matches,
            'body_groups': sorted(body_groups), 'topic_groups': topic_groups or ['미분류'],
            'editorial_groups': editorial_groups, 'editorial_review_status': editorial_status,
            'editorial_review_basis': '분류명 검토: 제목·메타데이터만 검토, 임상 내용 검토 아님',
            'content_roles': sorted(roles) or ['분류 검토 필요'],
            'evidence': evidence, 'reference_sections_excluded': excluded,
            'text_cleanup': cleanup,
            'approval_observation': ('not_checked' if approved_ids is None else
                'observed_in_partial_approved_list' if cid in approved_ids else
                'not_observed_in_partial_approved_list'),
            'review_status': 'needs_review', 'runtime_enabled': False,
            'publication_gate': ('approval_confirmation_pending' if approved_ids is not None and cid not in approved_ids
                                 else 'content_review_pending'),
            'note': '단어 언급에 따른 탐색 후보이며, 질환 판정·개인 적합성·관리 권고가 아님'}


def load_verified(path):
    cid = path.stem
    if path.stat().st_size > b.LIMIT * 2:
        raise ValueError('JSON_TOO_LARGE')
    saved = json.loads(path.read_text(encoding='utf-8'))
    raw_path = path.with_suffix('.xml')
    if raw_path.stat().st_size > b.LIMIT:
        raise ValueError('XML_TOO_LARGE')
    raw = raw_path.read_bytes()
    if saved.get('content_id') != cid or hashlib.sha256(raw).hexdigest() != saved.get('sha256'):
        raise ValueError('SOURCE_HASH_OR_ID_MISMATCH')
    # Reparse authoritative XML; do not trust edited JSON section contents.
    document = b.parse_payload(raw, cid)
    document['sha256'] = saved['sha256']
    return document


def run(expected_count=None):
    if not SOURCE.is_dir():
        raise ValueError('SOURCE_FOLDER_NOT_FOUND')
    if b.git_ok('rev-parse', '--show-toplevel').returncode:
        raise ValueError('PROJECT_GIT_NOT_FOUND')
    tracked = b.git_ok('ls-files', '--', 'python/health_collection/data/classified')
    if tracked.returncode or tracked.stdout.strip():
        raise ValueError('OUTPUT_ALREADY_TRACKED')
    rules = json.loads((REFERENCE / 'health_keywords.json').read_text(encoding='utf-8'))
    groups = rules['groups']
    approval_path = REFERENCE / 'approved_health_catalog.partial.json'
    approved_ids = {row['content_id'] for row in b.load_catalog(approval_path)} if approval_path.exists() else None
    assignment_path = REFERENCE / 'classification_title_review.json'
    assignment_rows = json.loads(assignment_path.read_text(encoding='utf-8'))['records'] if assignment_path.exists() else []
    assignments = {str(row['content_id']): row for row in assignment_rows}
    if len(assignments) != len(assignment_rows):
        raise ValueError('DUPLICATE_REVIEW_ASSIGNMENT')
    paths = sorted((p for p in SOURCE.glob('*.json') if re.fullmatch(r'\d{1,10}', p.stem)), key=lambda p: int(p.stem))
    if not paths:
        raise ValueError('NO_COLLECTED_FILES')
    records, invalid = [], []
    for path in paths:
        try:
            document = load_verified(path)
            record = classify_document(document, groups, approved_ids, assignments)
            record['source_sha256'] = document['sha256']
            records.append(record)
        except Exception as error:
            invalid.append({'content_id': path.stem, 'status': 'source_review_required',
                            'error_type': type(error).__name__})
    topics, roles = Counter(), Counter()
    for record in records:
        topics.update(record['topic_groups'])
        roles.update(record['content_roles'])
    unmatched = [r['content_id'] for r in records if r['topic_groups'] == ['미분류']]
    approval_unobserved = [r['content_id'] for r in records
                          if r['approval_observation'] == 'not_observed_in_partial_approved_list']
    summary = {'schema_version': '0.1', 'input_count': len(paths), 'classified_count': len(records),
               'editorial_review_applied_count': sum(r['editorial_review_status'] == 'matched_title_and_source_hash' for r in records),
               'editorial_review_source_changed_ids': [r['content_id'] for r in records if r['editorial_review_status'] == 'not_applied_source_changed'],
               'source_review_count': len(invalid), 'source_review': invalid,
               'expected_count': expected_count,
               'expected_count_matches': expected_count is None or len(records) == expected_count,
               'topic_counts': dict(sorted(topics.items())), 'content_role_counts': dict(sorted(roles.items())),
               'unclassified_ids': unmatched, 'approval_list_used': approved_ids is not None,
               'not_observed_in_partial_approval_ids': approval_unobserved,
               'text_cleanup_document_count': sum(bool(r['text_cleanup']) for r in records),
               'text_cleanup_section_count': sum(len(r['text_cleanup']) for r in records),
               'network_used': False, 'token_read': False, 'runtime_enabled': False,
               'note': '복수 분류 합계는 전체 건수와 다를 수 있음. 실제 자료 검토 전 탐색용 후보.'}
    DESTINATION.mkdir(parents=True, exist_ok=True)
    (DESTINATION / '.gitignore').write_text('*\n!.gitignore\n', encoding='utf-8')
    run_name = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '_' + uuid4().hex[:8]
    out = DESTINATION / run_name
    out.mkdir()
    for name, value in (('summary.json', summary), ('index.json', {'schema_version': '0.1', 'records': records})):
        b.atomic_write(out / name, json.dumps(value, ensure_ascii=False, indent=2).encode('utf-8'))
    lines = ['# SmartNF 본문 분류 결과', '', f'- 입력: {len(paths)}건 / 분류: {len(records)}건 / 원본 확인 필요: {len(invalid)}건',
             '- 단어 언급 기반 복수 분류이며 임상 판정·사용자 권고가 아닙니다.',
             '- API 재호출·TOKEN 읽기·원본 변경 없음.', '', '| 주제 | 언급 자료 수 |', '|---|---:|']
    lines.extend(f'| {name} | {count} |' for name, count in sorted(topics.items()))
    lines.extend(['', '| 내용 용도 후보 | 자료 수 |', '|---|---:|'])
    lines.extend(f'| {name} | {count} |' for name, count in sorted(roles.items()))
    lines.extend(['', '미분류 ID: ' + (', '.join(unmatched) or '없음'),
                  '부분 승인 목록에서 확인되지 않은 ID: ' + (', '.join(approval_unobserved) or '없음/목록 미사용'),
                  '', '근거 위치·검색어는 index.json에 기록합니다. 본문 원문은 data/api에 유지합니다.'])
    b.atomic_write(out / 'report.md', ('\n'.join(lines) + '\n').encode('utf-8'))
    b.atomic_write(DESTINATION / 'latest.json', json.dumps({'run_directory': run_name}, indent=2).encode())
    print(f'본문 분류 완료: 입력 {len(paths)} / 분류 {len(records)} / 원본 확인 필요 {len(invalid)}')
    for name, count in sorted(topics.items()):
        print(f'{name}: {count}건')
    print('내용 용도 후보: ' + ' / '.join(f'{name}={count}' for name, count in sorted(roles.items())))
    print(f'승인 목록 미확인: {len(approval_unobserved)}건 (부분 목록 관찰 기준)')
    print(f"제목 분류 검토 반영: {summary['editorial_review_applied_count']}건 / 원본 변경으로 미반영: {len(summary['editorial_review_source_changed_ids'])}건")
    print(f"번역 위젯 정제: {summary['text_cleanup_document_count']}개 자료 / {summary['text_cleanup_section_count']}개 항목 (원본 유지)")
    print('결과 폴더: ' + str(out))
    print('원본 유지 / API 호출·TOKEN 읽기 없음 / 분류 결과는 검토 전 후보')
    if not summary['expected_count_matches']:
        print('기대 분류 건수와 다릅니다. 입력·원본 확인 필요 목록을 검토하세요.')
    return 1 if invalid or not summary['expected_count_matches'] or not paths else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--expected-count', type=int)
    args = parser.parse_args()
    return run(args.expected_count)


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        print('분류 준비 확인 필요: ' + type(error).__name__)
        raise SystemExit(1)
