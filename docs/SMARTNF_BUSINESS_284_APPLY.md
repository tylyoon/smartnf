# SmartNF 통합 284 적용 안내

2026-11-20. `SmartNF_BUSINESS_INTEGRATED_284.zip`은 main c7ee9e6 이후 비즈니스 변경과 278~283 문서 개선을 포함한 누적 변경 파일 묶음입니다. 전체 프로젝트 ZIP은 아닙니다. 앞선 283 적용 상태에도 사용할 수 있습니다.

## 적용·실행

1. 실행 중인 SmartNF를 종료하고 현재 프로젝트를 별도 폴더에 복사해 보관합니다.
2. ZIP 안의 `src`, `tools`, `tests`, `docs`, `run_local.sh`, `.gitignore`를 **smartnf 프로젝트 루트**에 같은 구조로 덮어씁니다. 프로젝트 안에 smartnf 폴더를 한 번 더 만들지 않습니다.
3. 기존 `.env.local`과 `data`는 유지합니다. 이 ZIP에는 API 키·개인 문서·DB·로그가 없습니다.
4. 기존 가상환경을 활성화한 Git Bash에서 실행합니다.

```bash
bash run_local.sh
```

필요한 비즈니스 Python 패키지는 가상환경에서 버전 점검 후 준비합니다. 가상환경이 아니면 전역 환경을 변경하지 않고 안내합니다. Tesseract·Poppler 설치는 자동 실행하지 않습니다. 이미 정상인 PG·Gemini 설정은 그대로 사용합니다.

브라우저 Ctrl+Shift+R 후 다음 화면을 확인합니다.

- 문서 접수·검수: `/preview/business/documents`
- 새 메뉴 일괄 발주·연동 관리: `/preview/business/integrations`
- 업체·결재·납품 관리: `/preview/business/operations`

회원별 문서 DB는 필요할 때 테이블을 추가합니다. 기존 거래·회원 데이터를 지우지 않습니다. 서버 시작 시 기존 Flyway 설정에 따라 V34가 적용될 수 있으므로 해당 DB 백업을 보관하세요. 기본 비즈니스 저장소를 MySQL로 자동 변경하지 않습니다.

## 중요한 동작

- 등록 업체·SKU·현재 가격으로 검증용 TXT/PNG/스캔 PDF를 생성합니다. 실제 청구서로 사용하지 않습니다.
- 원문의 거래처명과 연결한 공급업체를 별도 보존합니다. 후보는 직접 선택하고 검수 후 승인합니다.
- 문서 모델 우선순위는 `GEMINI_DOCUMENT_MODEL` → `GEMINI_RECIPE_MODEL` → 코드 기본값 `gemini-3.5-flash-lite`입니다. 기존 명시 설정이 우선입니다.
- 여러 상품 발주는 최대 20개 SKU입니다. 상품별 배송비와 가격을 확인하고, 각 상품의 주문 또는 내부 결재 요청을 만듭니다. 통합 PG 결제는 제공하지 않습니다.
- 승인본 공유는 현재 업체 담당자에게 읽기 전용으로 허용합니다. 다른 업체 승인본은 공유하지 못합니다. 공유 해제 후 새 열람이 차단되며 이미 내려받은 자료는 회수되지 않습니다.
- SSE는 업무 변경 신호를 전달하며 기존 5초 조회가 보완합니다. 입력 중인 값을 자동 덮어쓰지 않습니다. 하나의 애플리케이션 인스턴스 기준입니다.
- 카메라는 지원 브라우저에서 명시적으로 시작할 때만 권한을 요청합니다. 관리번호를 채우고 카메라를 종료하며, 조회·재고 변경은 별도 확인합니다. `localhost` 또는 HTTPS와 브라우저 BarcodeDetector 지원이 필요합니다. 미지원이면 직접 입력·USB 스캐너를 사용합니다.

## 선택 외부 연결: 설정이 준비되기 전에는 꺼둡니다

`.env.local`에는 한 줄당 `변수=값` 형식만 사용합니다. 비밀값은 이 안내나 Git에 넣지 않습니다. 기본은 메일·ERP 모두 비활성입니다. 새 화면에는 API 키 입력란이 없습니다.

### 메일함

설정 키: `SMARTNF_BUSINESS_MAIL_ENABLED`, `SMARTNF_BUSINESS_MAIL_PROVIDER`, `SMARTNF_BUSINESS_MAIL_USER`, `SMARTNF_BUSINESS_MAIL_PASSWORD`, `SMARTNF_BUSINESS_MAIL_OAUTH_TOKEN`, `SMARTNF_BUSINESS_MAIL_MEMBER`, `SMARTNF_BUSINESS_MAIL_START_UID`.

- provider는 `gmail`, `naver`, `outlook`. 고정 IMAP 호스트의 TLS 연결만 사용합니다.
- Gmail/Naver는 서비스에서 허용한 앱 전용 인증을 사용합니다. Outlook은 OAuth2 토큰이 필요합니다. 토큰 자동 발급·갱신 기능은 포함하지 않습니다.
- 담당 회원의 **숫자 DB 회원 ID**와 접수를 시작할 양수 UID가 필요합니다. 로그인 계정의 회원 ID와 메일 계정은 별개입니다.
- 먼저 자동 수집을 끈 상태에서 사용자명·전용 인증·담당 회원·임시 시작 UID=1을 설정한 뒤 아래 명령으로 `UIDNEXT`를 확인합니다. 이 명령은 메일 본문을 내려받지 않습니다.

```bash
python tools/business/business_connections.py mail-info
```

반환된 UIDNEXT를 시작 UID로 설정하면 그 이후 새 메일부터 접수합니다. 과거 메일까지 포함하려면 범위를 먼저 결정합니다. 설정 후 ENABLED=true로 바꾸고 재시작합니다. 최초 이후에는 저장된 커서가 우선하며 START_UID를 바꿔 되돌리지 않습니다.

수집은 EML을 담당 회원 보관함에 접수할 뿐, **AI 전송에 자동 동의하지 않습니다**. 첨부·원문은 문서 화면에서 확인합니다. 한 회당 최대 3건·각 5MB이며 읽음·이동·삭제하지 않습니다. UIDVALIDITY가 바뀌면 중단합니다. 운영자가 새 메타정보를 확인한 뒤 다음과 같이 새 시작점을 지정할 수 있습니다. 같은 UIDVALIDITY로 되감기는 거절합니다.

```bash
python tools/business/business_connections.py mail-reset --validity 새UIDVALIDITY --start-uid 새시작UID
```

### ERP

설정 키: `SMARTNF_BUSINESS_ERP_ENABLED`, `SMARTNF_BUSINESS_ERP_URL`, `SMARTNF_BUSINESS_ERP_HOSTS`, `SMARTNF_BUSINESS_ERP_TOKEN`, `SMARTNF_BUSINESS_ERP_ORG`.

- URL은 허용 호스트의 HTTPS 기본 URL, HOSTS는 쉼표 구분 호스트 이름, ORG는 SmartNF 업체 ID입니다. URL 사용자정보·쿼리·리디렉션과 사설/로컬 목적지를 거절합니다.
- 현재 어댑터는 **SmartNF 승인문서 API 계약**입니다. 특정 ERP 제품이 바로 호환된다고 가정하지 않습니다. 외부 시스템이 아래 계약을 구현하거나 해당 ERP용 변환 어댑터가 필요합니다.
- 새 메뉴에서 공급업체·SKU·`pack` 단위를 ERP 코드와 연결합니다. 관리자·정산 담당자가 관리하며 같은 업체 담당자끼리 코드를 공유합니다.
- 최신 승인본·업체·전송 동의를 확인한 요청만 큐에 들어갑니다. 이전 승인본에 업체 정보가 없으면 현재 업체 자료임을 명시적으로 확인합니다.

API 계약:

| 요청 | 필수 동작 |
|---|---|
| POST `{기본URL}/records` | Bearer 인증, `Idempotency-Key` 중복 차단. 같은 키 재요청은 같은 레코드로 처리 |
| GET `{기본URL}/records/{idempotencyKey}` | 저장한 `idempotencyKey`, `payloadHash`, `sourceOrganizationId`, `fields`를 정확히 반환 |
| 미등록 GET | HTTP404 JSON에 `code=RECORD_NOT_FOUND`와 요청한 `idempotencyKey` 반환. 일반 404는 미등록 증거로 취급하지 않음 |

`fields`는 `line`(정수), `sku`, `supplier`, `unit`(연결 코드 문자열), `qty`, `unitPrice`, `tax`, `total`(승인 금액·수량의 십진 문자열)을 포함합니다. 순서·값까지 일치해야 완료입니다. 공급자 키·원문·건강정보는 전송하지 않습니다. 요청 해시와 승인 데이터를 고정하고 설정 대상이 바뀌면 보류합니다.

처리는 서버 예약 작업에서 수행합니다. 최초 큐만 POST하며, 응답 유실·재시작·불일치는 재조회로 확인합니다. 확실히 미등록인 경우에만 담당자가 재전송에 동의해 같은 키로 다시 큐에 넣습니다. 잘못 저장된 외부 레코드를 자동 덮어쓰지 않습니다.

## 백업·MySQL 사전 점검

거래와 회원별 문서 DB·작업 큐·승인본 공유·ERP 코드까지 함께 백업하려면 서버를 종료한 상태에서 실행합니다.

```bash
python tools/business/storage_admin.py backup --file data/business/backup-284.snfbak --include-documents
```

첫 백업은 기존 `.env.local`에 별도 암호화 백업 키를 준비합니다. **동일한 키가 없으면 복구할 수 없습니다.** 키는 출력하지 않으며 안전하게 별도 보관합니다. 기존 파일은 덮어쓰지 않습니다. 회원·건강정보를 포함한 Spring 전체 DB 백업은 별도로 필요합니다.

복구 대상 거래 저장소는 비어 있어야 하고 문서 대상 폴더는 새 경로여야 합니다. 현재 운영 폴더에 바로 복구하지 않습니다. 예를 들어 SQLite 검증 복구는 다음과 같습니다.

```bash
python tools/business/storage_admin.py restore --storage sqlite --database data/recovery284/trade.sqlite --documents-root data/recovery284/documents --file data/business/backup-284.snfbak --include-documents
```

위 명령의 `--storage`, `--database`, `--documents-root`는 `.env.local`의 저장소 설정보다 우선하므로 기존 운영 경로를 바꾸지 않고 별도 복구를 검사할 수 있습니다. 복구 후 건수·문서·승인·큐를 대조한 다음에만 운영 경로 전환을 판단합니다.

MySQL 읽기 전용 점검은 다음과 같습니다. 실제 DDL·이전은 실행하지 않습니다.

```bash
python tools/business/check_business_env.py --mysql
```

MySQL로 전환할 때는 별도 빈 스키마·TLS·권한·Flyway 적용 상태·백업 및 실제 동시성 확인이 필요합니다. 이 통합본으로 자동 전환하지 않습니다.

## 자동 검증과 Git 게시

```bash
python tools/business/run_checks.py
# 전체 Spring 프로젝트 검사까지 실행하려면:
python tools/business/run_checks.py --gradle
```

Python 검증은 임시 자료와 가상 외부 응답을 사용하고 실제 외부 소켓을 막습니다. 외부 연결·DB 환경변수를 제거하며 Gradle에는 H2 테스트 DB를 지정합니다. OCR 언어팩이 없는 환경의 건너뜀은 실제 성공으로 간주하지 않습니다.

Git 게시 전 대상과 변경 통계를 확인합니다.

```bash
git add .gitignore run_local.sh src tools/business tests docs
python tools/business/check_release.py
git diff --cached --stat
```

검사는 지정 패턴의 키·개인 DB·로그·백업만 검사하며 과거 커밋과 모든 비밀 유형을 보장하지 않습니다. 확인 후 기존 방식으로 커밋·푸시합니다. `.env.local`, `data`, `logs`와 관계없는 미추적 파일은 추가하지 않습니다.

상세 완료·미확인 구분은 `docs/SMARTNF_BUSINESS_284_STATUS.md`를 기준으로 확인합니다.
