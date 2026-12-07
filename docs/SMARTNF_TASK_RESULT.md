# SmartNF 작업 결과

- 작업번호 SNF-20261207-01
- 기준 작업 커밋 `ec78cfa4`
- 검증일 2026-12-07
- 사용자 PC 재검수 대기

## A. 오늘의 상담 — 부분 완료

상담 화면의 버튼을 오늘의 상담에 저장으로 바꾸었다. 현재 페이지와 대화는 유지하고 레시피 이동과 자동 적용을 제거했다. Asia/Seoul 날짜, 서버가 확인한 일반 문제·목표, 확정 개선 항목과 불변 버전을 저장한다. 원문 대화는 저장하지 않는다. 요청 키 재시도와 기존 단일 대상 이력을 유지한다. MyPage의 식단 계획 화면에서 오늘의 상담을 열거나 상담 화면의 링크로 접근할 수 있다. 날짜별 목록과 버전을 조회하고 이전 상담을 열어 다음 버전으로 저장할 수 있다. 레시피·식단의 입력 출처 패널에는 날짜 조회와 버전 선택을 추가했다. 대상별 실제 생성 입력은 사용자가 적용 버튼을 누른 뒤 설정된다.

격리 Spring Boot/H2와 인증 Edge에서 저장 후 화면 유지, MyPage 조회, 같은 날짜 복수 상담, 재시도 및 버전 분리, 양쪽 명시적 불러오기와 기존 무료 Gemini 실생성을 확인했다. 실제 생성 결과의 자동 추적은 추가하지 않았다. 기존 MyPage의 수동 연결·조회 경로는 유지한다.

## B. 신장질환 — 부분 완료

실제 루프백 개발 MySQL의 Flyway 이력에서 V43 성공과 조건 테이블 존재를 확인했다. 개발 실행 파일에 암호화 설정 전달이 없었고, 로컬 설정과 현재 점검 프로세스에서 필수 암호화 설정이 감지되지 않았다. 보호 코드가 키 없이 저장을 거부하는 경로를 확인했다. 실행 파일에서 기존 암호화 설정을 읽도록 하고 값이 없을 때 API가 입력 유지와 정확한 사유를 알리도록 바꾸었다. 건강정보 활용 안내를 접고 관리 조건 제목 옆에 불러오기 버튼을 배치했다. 분량과 상한을 적용하는 UI 및 격리 DB의 저장·재조회·철회 경로를 확인했다.

실제 개발 MySQL에 V44를 적용했다. 루프백 개발 스키마에서 V43이 현재 버전이고 대기 마이그레이션이 V44 하나임을 확인했다. 변경 대상 테이블 및 Flyway 이력을 EFS 암호화 폴더에 백업하고 SHA-256을 계산했다. Flyway 적용 후 현재 버전 V44를 재조회했다. 백업 경로는 `build/SNF-20261207-01/db-backup`이다. 실제 사용자 신장질환 기록은 사용하지 않았다. 공유 암호화 키 설치/확인, 해당 런타임에서의 신장질환 조건 저장과 재조회, 신장질환 전용 건강 선택 저장은 남았다. 기존 공유 키를 임의 교체하지 않았다.

## C. 기타 만성질환 — 부분 완료

통풍의 기존 연구 비교 결과를 공통 식품 카드 스타일로 표시하고 원본 영양정보 및 일반 선택 경로를 유지했다. 표 3의 고구마 생것 연구 시료 1건을 추가해 총 7개를 비교한다. 출처와 시료 기준을 보존했고 국내 원본의 자체 실측값으로 표시하지 않는다. Edge에서 자동 비교, 50g·상한 반영, 최대 5개와 추가 후보, 음식 0건 분기를 확인했다. 사용자 알레르기 조건 및 원본 ID를 유지한다. 동일 조리법의 퓨린 자료 및 실제 국내 식품의 개인 적합 평가 근거가 부족하여 질환 목적 직접 저장은 열지 않았다. [퓨린 연구 시료 표 3](https://www.jstage.jst.go.jp/article/bpb/37/5/37_b13-00967/_html/-char/en)

## 테스트와 변경 파일

- 오프라인 Gradle assemble 및 관련 회귀 26건, Node 회귀 9건을 통과했다. 인증 브라우저의 실제 Gemini 연결 테스트 1건을 별도 실행해 통과했다.
- Edge 1366·1024·390·360·320px에서 기존 공통 카드 및 상담 화면을 확인했다. 로컬 캡처는 `build/SNF-20261207-01/screens`에 보관했다.
- 상담 서버와 마이그레이션은 `DietRequirementController.java`, `DietRequirementService.java`, `DietRequirements.java`, `DietDialogue.java`, `V44__date_diet_consultations.sql`을 변경했다.
- 화면과 실행 경로는 `diet-solution.mjs`, `diet-consultations.mjs`, `diet-inputs.mjs`, `fragments/diet-solution.html`, `fragments/diet-consultations.html`, `fragments/diet-inputs.html`, `diet.html`, `personal-mypage.html`, `recommendations.html`, `clinical-guide.mjs`, `clinical-purines-v1.json`, `RenalFoodPreferences.java`, `run_local.sh`를 변경했다.
- 회귀 검증은 `HealthFoodScreensHttpTests.java`, `health-food-browser-check.cjs`를 갱신했다.
