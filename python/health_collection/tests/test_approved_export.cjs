'use strict';
const assert = require('node:assert/strict');
const {extract, merge, payload} = require('../../../docs/KDCA_APPROVED_EXPORT.js');

function fixture(rows) {
  const headers = ['ID', '콘텐츠', 'URL 정보', '신청 날짜', '상태', 'URL'];
  const table = {querySelectorAll(selector) {
    if (selector === 'th') return headers.map(textContent => ({textContent}));
    if (selector === 'tr') return rows.map(([id, title, status]) => ({querySelectorAll() {
      const forbidden = {get textContent() { throw new Error('URL_OR_TOKEN_READ'); }};
      return [{textContent: id}, {textContent: title}, forbidden, forbidden, {textContent: status}, forbidden];
    }}));
  }};
  return {querySelectorAll() { return [table]; }};
}

// URL/token columns are never read, including for rejected rows.
assert.deepEqual(extract(fixture([['6765', '고혈압', '승인'], ['1', '대기 자료', '대기']])),
                 [{content_id: '6765', title: '고혈압'}]);
assert.throws(() => extract(fixture([['6765', 'https://example.test/?TOKEN=fake', '승인']])), /UNEXPECTED_TITLE/);
assert.throws(() => extract({querySelectorAll() { return []; }}), /LIST_TABLE_NOT_FOUND/);
const records = new Map();
assert.equal(merge(records, [{content_id: '6765', title: '고혈압'}]), 1);
assert.equal(merge(records, [{content_id: '6765', title: '고혈압'}]), 0);
assert.throws(() => merge(records, [{content_id: '6765', title: '다른 제목'}]), /TITLE_CONFLICT/);
assert.throws(() => merge(new Map(), [{content_id: '1', title: 'a'}, {content_id: '1', title: 'a'}]), /DUPLICATE_ID_IN_PAGE/);
const data = payload(records, false, 1, 'REPEATED_PAGE');
assert.equal(data.complete, false);
assert.equal(data.observed_count, 1);
assert.deepEqual(Object.keys(data.records[0]), ['content_id', 'title']);
assert.equal(JSON.stringify(data).includes('TOKEN='), false);
console.log('승인 목록 추출기 오프라인 검증 통과: 승인 필터, URL 미접근, 중복·충돌, 부분 결과 구분');
