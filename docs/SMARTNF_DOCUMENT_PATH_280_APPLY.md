# SmartNF Windows 문서 도구 경로 수정 280

279 위에 적용하는 작은 수정본이다. 사용자 PC에서 Poppler 설치 성공 후에도 현재 셸의 PATH에는 Git의 pdftotext만 보였고, Tesseract 기본 경로도 존재하지 않았다. 이 결과만으로 Tesseract가 다른 위치에도 없다고 단정하지 않는다.

## 적용과 확인

ZIP을 프로젝트 루트에 덮어쓴 뒤 기존 Git Bash에서 아래 한 명령을 실행한다.

```bash
python tools/business/check_document_tools.py
```

다음만 출력한다.

- SmartNF가 선택하는 tesseract / pdfinfo / pdftotext / pdftoppm 실행 경로
- PDF 도구의 실제 실행 여부
- 선택한 OCR 언어와 실제 언어팩 목록·누락 목록
- 도구가 발견되지 않은 경우의 조치 안내

API 키를 출력하거나 설정을 변경하지 않는다. 프로그램 다운로드·자동 설치·API 통신도 수행하지 않는다. `.env.local`에서는 OCR·PDF 도구 경로 및 OCR 언어만 읽어 현재 실행기의 설정과 맞춘다.

확인 결과에 따라:

- Poppler 도구들이 발견되면 기존처럼 `bash run_local.sh`로 재시작하고 문서 화면의 **환경 다시 점검**을 누른다. 전체 주문·결제 흐름을 반복할 필요는 없다.
- Tesseract가 미탐색이면 설치 완료 여부를 확인한다. 기본 위치 외에 사용자 설치·등록 정보도 확인하므로 그 결과와 설치 로그로 판단한다.
- Tesseract는 발견되지만 `kor`가 누락되면 한국어 언어팩만 추가하면 된다.
- 명시한 경로 설정이 잘못된 경우 자동 탐색 후보를 출력한다. 실제 `.env.local`의 해당 경로 항목을 수정하거나 제거하면 자동 탐색을 이용한다. 키가 포함된 파일 전체를 채팅으로 보낼 필요는 없다.

## 변경 동작

Windows에서는 명시적 경로 설정을 먼저 따르고, 표준/사용자별 Tesseract 설치 위치·설치 등록 정보·WinGet 패키지 폴더를 확인한 뒤 기존 PATH를 사용한다. Poppler는 `pdfinfo.exe`, `pdftotext.exe`, `pdftoppm.exe`가 같은 폴더에 있는 완전한 패키지를 우선 선택해 Git의 단독 pdftotext와 섞이지 않게 한다.

기본 WinGet 사용자·시스템 패키지 폴더에서 해당 패키지 ID만 탐색한다. 전체 드라이브를 검색하지 않는다. WinGet의 사용자 지정 패키지 루트를 사용하거나 수동으로 다른 위치에 설치했다면 기존 `SMARTNF_POPPLER_DIR`, `SMARTNF_TESSERACT_CMD`로 지정할 수 있다. 잘못된 명시 설정을 임의로 무시하지 않는다.

공식 경로 기준: https://learn.microsoft.com/en-us/windows/package-manager/winget/settings#portablepackageuserroot-setting

실행 파일이 존재하지만 Windows DLL/실행 권한 등의 문제로 시작되지 않으면 `TOOL_START_FAILED`로 구분한다. 자동 설치나 보안 설정 해제는 수행하지 않는다.

## 검증

Windows 형태의 임시 디렉터리로 사용자/시스템 WinGet 설치, 중첩 Release 폴더, 사용자 Tesseract 설치, 등록 위치 후보, 불완전 패키지 제외, 유사 이름 제외, 새 패키지 우선, 명시 경로 우선, 진단 출력 비밀값 보호를 검증했다. 경로 관련 12건과 기존 문서 33건, 총45건을 통과했다. 한국어 OCR·PDF 실제 회귀 검증은 작업 환경에서 실행했으며 사용자 PC의 Windows 실행 결과는 위 진단 명령으로 확인해야 한다. 이번에는 Java 변경이 없다.
