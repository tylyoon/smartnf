# SmartNF 비즈니스 통합 업데이트 278

기준: GitHub `tylyoon/smartnf`, `main` 커밋 `c7ee9e6`.
기존 거래·상품·로트·PG 기록은 유지한다. 기존 서버를 종료하고 ZIP을 프로젝트 루트에 덮어쓴다.

## 적용

Git Bash의 `C:/yoonfolder/hpexam/smartnf`에서:

```bash
python -m pip install -r tools/business/requirements.txt && bash run_local.sh
```

이후 기동은 기존처럼 `bash run_local.sh`만 사용한다. `.env.local`을 별도로 `source`하지 않는다.
브라우저에서 Ctrl+Shift+R 후 **스마트 푸드 비즈니스 → 업체·결재·납품 관리**를 연다.
직접 주소: `http://localhost:8080/preview/business/operations`.
기본 거래 저장소는 기존 SQLite이며 MySQL로 자동 전환하지 않는다.

## 1–11 구현 범위와 확인 상태

| 번호 | 반영 내용 | 확인 / 추가 설정 |
|---|---|---|
| 1 | 미결제 준비 만료, PG 조회 후 복구·예약 해제, 보류 알림, 1분 주기 백그라운드 작업 | 준비 유지시간 기본 15분. PG 조회 실패 시 예약 유지. 네트워크 지연과 승인 복구 테스트 통과 |
| 2 | 내부 구매 요청·승인·반려·발주 연결, 자기 승인 차단, 고액 결재 직무, 가격·조건 변경 재승인 | 업체별 기본 꺼짐. 기존 주문 유지. 기존 역할에 APPROVER 추가 |
| 3 | 거래 카드 버튼의 폭·높이·간격과 작은 화면 배치, 금액 강조 유지, 새 관리 화면 | DOM 및 동작 검증. 실제 PC 브라우저 최종 시각 확인 필요 |
| 4 | 기존 업체 참여 신청·검토, 담당자 직무 변경·해제, 마지막 관리자 보호, 업체 정보 제출·사이트 관리자 검토 | 사업자번호 입력·검토 상태는 외부 사업자 진위조회와 구분. 별도 증빙 확인 필요 |
| 5 | MySQL 저장 어댑터, Flyway V34, 암호화 백업·빈 DB 복구·명시적 이전·행 및 값 대조, 거래 쓰기 잠금 | 기본 SQLite. 실제 MySQL 서버에서 V34·이전 및 동시성 검증은 미완료. 실서비스 전환 전 별도 테스트 DB 검증 필요 |
| 6 | 계약 비용의 주문 시점 보관, 변경 차수별 정산 명세·차액 원장, 테스트 지급대행 어댑터, 불명확 지급 보류·외부 번호 대조, 지급 후 반품 회수채권 | 별도 지급대행 서비스·테스트 셀러·API 개별 테스트 키·보안 키 필요. 실제 외부 지급대행 통신 미검증. live 키는 거부 |
| 7 | 일부 출고·추가 출고, 운송장·직접 배송 기록, 선택적 택배 조회, 사진/PDF 증빙, 상대 업체 합의, 정산 후 반품·재정산 | 외부 택배 API 키 필요. 자체 전달·수량 검수 가능. 배송완료는 자동 수량 검수가 아님 |
| 8 | PDF/이미지 OCR 경로, 실패 시 원문 보존·재추출, XLSX·정형 TSV/CSV 추출, 정확 일치 SKU 매핑 제안, 여러 품목 문서의 행별 발주 배분 | OCR에는 Tesseract+kor 언어팩, PDF에는 Poppler 필요. AI 추출은 선택. 전 행 수동 검수·승인은 유지 |
| 9 | 키보드형 스캐너 바코드 조회, Code128 상품·로트·창고 라벨, 소속 재고 및 로트 이동 추적 | 카메라 스캐너는 포함하지 않음. 라벨 프린터·브라우저 인쇄 설정은 현장 확인 필요 |
| 10 | 공동구매/산지 예약 마감 자동 처리, 목표 달성 발주 또는 내부 결재 생성, 100% 선결제 동의·실결제 수량 집계, 미달·참여 취소 환불 대기열 | 부분 계약금은 포함하지 않음. 기존 구매·판매 흐름으로 선결제·환불. 출고는 모집 확정 후 |
| 11 | 내 일반 식단의 재료 가져오기 동의, 업체 SKU·1인량 매핑, 식수×재료−사용일 유효 재고 계산, 부족 포장 수와 예상 금액, 내부 구매 요청 일괄 생성 | 건강관리 항목·건강 식단·개인 메모 제외. 단위 불일치 g↔mL 자동환산 금지. 소요량 계산 자체는 재고 예약 아님 |

## 중요한 사용 순서

- **내부 결재**: 설정 → 내부 구매 요청 → 다른 담당자 승인 → 내부 승인된 요청 발주 → 판매자 승인 → 결제. 자기 요청 승인은 기본 금지다. 혼자 테스트할 때만 정책에서 허용할 수 있다.
- **부분 출고**: 기존 거래 화면 출고의 `이번 출고 수량`을 입력한다. 비워두면 남은 예약량을 출고한다. 실제 도착 건만 검수한다. 잔여 미납 합의는 부족분 요청에서 처리한다.
- **정산 후 반품**: 반품 요청 → 판매자 수령 확인·합의 → 남은 검수량 명세서 재대조 → PG 차액 환불 → 재정산. 기존 정산 명세는 보존한다. 이미 공급자에게 지급된 금액은 회수 협의 대상으로 기록하고 자동 역이체하지 않는다.
- **증빙·합의**: 두 거래 당사자만 증빙을 읽을 수 있다. 열린 분쟁은 다음 거래 처리를 보류한다. 상대 업체의 합의 동의 후 실제 반품·환불 업무를 별도로 수행한다.
- **공동구매**: 판매자가 예약 참여 전 선결제/취소 조건을 정한다. 구매자는 선결제 조건 동의란에 `1`을 입력한다. 예약 금액은 기존 주문의 승인·PG 결제로 처리한다. 목표 미달은 취소 대기열에 들어가며 PG 확인 실패 시 보류·재시도한다. 배송·입고 이후 건을 자동 취소하지 않는다.
- **문서 매핑**: 관리 화면의 `문서 품목 매핑 제안`은 후보만 반환한다. 원문을 확인해 문서 접수·검수에서 수정·저장·승인한다. 문서 품목 순번을 쉼표로 지정해 발주별 배분할 수 있다. 같은 버전의 같은 행을 두 주문에 중복 배분할 수 없다.

## 선택 환경 설정

아래 항목은 사용할 연동만 `.env.local`에 추가한다. 실제 키 값은 GitHub·채팅·화면 캡처에 포함하지 않는다.

```dotenv
SMARTNF_BUSINESS_JOBS_ENABLED=true
SMARTNF_PAYMENT_PREPARE_TTL_SECONDS=900
# SQLite 유지가 기본
SMARTNF_BUSINESS_STORAGE=sqlite
# 선택: 별도 지급대행 API 개별 테스트 키(test_sk_)와 64자리 16진수 보안 키
# SMARTNF_TOSS_PAYOUT_SECRET_KEY=...
# SMARTNF_TOSS_PAYOUT_SECURITY_KEY=...
# 선택: 택배 조회 API
# SMARTNF_SWEETTRACKER_KEY=...
# 선택: OCR / AI 원문 추출
SMARTNF_OCR_LANG=kor+eng
# GEMINI_DOCUMENT_MODEL=사용할_모델명
```

자동 택배 조회는 운송장당 6시간 간격 이하로 제한하며 배송 완료 후 중단한다. API 키는 POST 본문으로 전송한다. 수신자·기사 연락처는 저장하지 않는다. 선별된 처리 건은 매 주기 3개씩 진행한다. 백그라운드 작업은 앱이 실행 중일 때 동작하며 중단 중 놓친 마감은 다음 기동에 처리한다.

지급대행 API 호출 결과가 불명확하면 `결과 확인 필요`로 남기고 자동 재요청하지 않는다. 토스에서 외부 지급번호를 확인한 사이트 관리자만 `보류 지급대행 결과 대조`를 요청할 수 있다. 조회 결과의 요청 ID·셀러·금액·통화를 검증한다.

## 백업과 MySQL 이전

먼저 일반 기동으로 Flyway를 적용한 뒤 서버를 종료한다. **MySQL 서버 실행 검증 전에는 아래 전환을 운영 데이터에 적용하지 않는다.** 대상 DB의 기존 회원 테이블에 현재 담당자 회원 ID가 있어야 한다. 이전은 비어 있는 `b2b_` 테이블에만 가능하다. 건강·회원 테이블은 이전 대상이 아니다. 개인 문서는 별도 `data/business-documents`에 남으며 이번 거래 DB 이전에 포함되지 않는다.

```bash
# 새 암호화 백업과 키 설정(.env.local에 한 번 저장, 값은 출력하지 않음)
python tools/business/storage_admin.py backup --file data/business/manual-278.snfbak
```

백업 키를 별도로 안전하게 보관해야 복구할 수 있다. 같은 파일명으로 덮어쓰지 않는다.

테스트 DB의 Flyway V34가 정상 적용된 뒤 아래 선택 설정을 추가한다. DB 주소·사용자·암호는 현재 Spring DB 설정을 기본 사용한다. 별도 주소가 필요한 경우:

```dotenv
SMARTNF_BUSINESS_MYSQL_URL=mysql://127.0.0.1:3306/smartnf
SMARTNF_BUSINESS_MYSQL_USER=smartnf_app
SMARTNF_BUSINESS_MYSQL_PASSWORD=별도설정
```

이전 DB 사용자에게 `b2b_` 테이블의 SELECT/INSERT/UPDATE/DELETE 권한이 필요하다. DDL은 기존 Flyway 전용 계정이 수행한다. 외부 MySQL은 `SMARTNF_BUSINESS_MYSQL_CA` 인증서가 필요하다.

```bash
# 서버 종료 및 테스트 DB 확인 후 수행. 원본 SQLite를 수정하지 않음.
python tools/business/storage_admin.py migrate-mysql --file data/business/before-mysql-278.snfbak
```

성공 시에만 `.env.local`에서 `SMARTNF_BUSINESS_STORAGE=mysql`로 바꾸고 재시작한다. 이전 후 변경이 생긴 두 DB를 번갈아 사용하면 자료가 갈라진다. 복구도 비어 있는 대상 저장소에서만 수행한다:

```bash
python tools/business/storage_admin.py restore --file data/business/before-mysql-278.snfbak
```

## 검증

```bash
PYTHONPATH=tests python -m unittest test_business_trade.TradeFlow test_business_updates.UpdateTests test_business_payments.PaymentTests test_business_workflows.WorkflowTests test_business_workflows.ExpirationTests
node --test tests/business-dom.test.mjs tests/business-workflows-dom.test.mjs
bash ./gradlew test --no-daemon
```

이 환경에서는 Python 핵심·새 기능 46건, DOM 16건을 검증했다. 프로젝트 Boot 4.1.1 BOM 버전의 실제 의존 JAR을 사용한 Java 21 전체 주 소스 컴파일이 통과했다. Gradle의 Java 네트워크 연결 제약으로 `gradlew test` 전체 실행은 완료하지 못했다. 실제 MySQL, 외부 지급대행, 외부 택배, 한국어 OCR 품질 및 실제 브라우저 시각 검증은 별도 확인 항목이다. 가짜 공급자 응답을 사용하는 단위 테스트 통과가 외부 서비스 연동 완료를 뜻하지 않는다.

오늘 사용자가 확인한 실제 PG **테스트 환경**의 양송이 1kg ×3, 27,000원 승인 완료 및 전액 취소 완료는 별도로 확인된 기존 결제 흐름이다. 공급자 지급대행은 별도다.

## GitHub 반영

ZIP 적용·기동 확인 후:

```bash
git add .gitignore run_local.sh src tools tests docs/SmartNF_IMPROVEMENTS.md docs/SMARTNF_BUSINESS_278_APPLY.md &&
git --no-pager diff --cached --stat &&
git commit -m "Add business approvals fulfillment and settlement workflows" &&
git push origin main
```

이 명령은 위 경로에 존재하는 다른 변경도 함께 올린다. 스테이징 목록을 확인한다. `.env.local`, 운영 DB, 원문·증빙, 로그, 모델 가중치, 실행 전 백업은 올리지 않는다. 기존 `?? frontend/`, `python/`, `rpa/`, `llm/`의 포함 여부는 이름만으로 판단하지 말고 실제 소스·의존성을 검토한 뒤 추가한다.
