# SmartNF 290 · 문서 페이지 500 오류 수정

2026-11-20. **289 적용 후 사용하는 작은 수정 ZIP입니다.**

## 원인

289의 문서 화면 통화 선택 부분에 `<option value="KRW">` 대신 `</option value="KRW">`가 들어갔습니다. 속성이 있는 닫는 태그를 실제 Thymeleaf/Attoparser가 거절해 문서 페이지 생성이 중단됩니다. 전달 코드의 오류입니다.

수정 전 실제 서버 템플릿 엔진으로 다음 오류를 재현했습니다.

```text
TemplateInputException: template parsing
Line 6, Column 2618
Could not parse as a well-formed closing element "</option value="KRW">"
No attributes are allowed here
```

## 적용

1. 실행 중인 서버 터미널에서 `Ctrl+C`로 서버를 종료합니다.
2. `SmartNF_DOCUMENT_PAGE_FIX_290.zip`을 풀어 기존 프로젝트 루트의 동일 폴더에 덮어씁니다. 특히 아래 화면 파일이 교체되어야 합니다.
   `src/main/resources/templates/preview/business/documents.html`
3. 기존처럼 `bash run_local.sh`로 서버를 다시 시작합니다.
4. `http://localhost:8080/preview/business/documents`를 다시 엽니다. 필요하면 `Ctrl+Shift+R`을 누릅니다.

문서·승인·거래 DB, API키, OCR설정은 변경하지 않습니다. 새 문서 접수나 기존 승인 테스트를 반복하기 전에 문서 페이지가 정상적으로 열리는지만 확인하면 됩니다.

## 검증

- 실제 Thymeleaf3.1.5/SpringTemplateEngine으로 수정 전 파싱 실패 재현, 수정 후 문서 페이지와 공통 헤더·푸터 렌더링 성공.
- 일괄발주·연동 관리와 비즈니스 홈도 같은 엔진으로 렌더링 성공.
- 새 Java 템플릿 회귀 테스트2건 통과(실제 화면 렌더링, 잘못된 닫는 태그 거절).
- 새 Python 빠른 문법 회귀 테스트2건 통과. 기본 business 검증 실행기에 포함.
- 기존 문서 화면 동작 Node35건 통과. 이번 작은 수정에서는 전체 Python/Gradle/API 판독 평가를 반복하지 않았습니다.

이전 Python214/Node58 결과는 서버 템플릿 렌더링 통과를 의미하지 않았습니다. 실제 서버 템플릿 검증이 빠져 이 오류를 놓쳤고, 이번에 이를 추가했습니다.

터미널의 `PriceReferenceRefresh · 정기 수집 실패`는 가격 자동 수집 경고입니다. 이번 문서 화면 파싱 오류의 예외 로그가 아닙니다. `80% EXECUTING > :bootRun`은 서버 실행 중인 Gradle 표시입니다.
