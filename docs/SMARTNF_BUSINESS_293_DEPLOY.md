# SmartNF 293 · 운영 배포 준비와 확인 범위

2026-11-23. 이 문서는 준비된 코드·설정의 사용 안내다. 이번 실행환경에서 실제 Docker 빌드나 운영 배포를 완료하지 않았다.

## 제공 파일

- `Dockerfile`: Java21/Python/Tesseract kor+eng/Poppler/Noto CJK와 기존 business 의존성을 준비하고 JAR을 빌드하는 구성.
- `.dockerignore`: 비밀 설정·운영DB·로그·개인 업로드·암호화백업 등 실행자료를 빌드 컨텍스트에서 제외.
- `application-business-prod.properties`: 명시적으로 선택하는 운영 프로필. 세션 쿠키Secure/HttpOnly/SameSite·오류정보 비노출을 적용.
- `tools/business/start_production.sh`: DB인증·영구저장 경로·백업키·JAR·Python의존성을 점검한 뒤 운영 프로필로 실행.
- `deploy/business.env.example`: 값이 없는 설정 예시. 실제 비밀번호·키를 채운 파일을 저장소나 이미지에 포함하지 않는다.

로컬 개발은 기존 `bash run_local.sh`를 유지한다. 운영 스크립트가 기존 `.env.local`을 자동으로 서버 환경에 반영하지 않는다. 배포 서비스의 환경변수 설정에서 준비한다.

## 운영 환경에서 준비할 것

1. 기존 회원/인증용 MySQL의 주소·계정·마이그레이션 상태. 원격DB는 제공자의 TLS 인증서/호스트 검증 설정을 확인한다.
2. `/data` 등 실제 영구 저장소를 연결하고 실행 사용자UID10001이 읽고 쓸 수 있게 한다. 기본 거래SQLite와 회원별 문서보관함이 여기에 저장된다. 거래 저장소를MySQL로 바꾸는 작업은 기존 이전 도구로 별도 검증한다.
3. 64자리16진수 암호화백업키를 생성해 서버와 분리해 보관한다. 키를 잃으면 해당백업을복호화할수없다.
4. HTTPS 앞단과 연결한다. Secure쿠키 프로필이므로 HTTP로 운영 로그인 시험을 완료했다고 간주하지 않는다. OAuth콜백·신뢰할프록시전달헤더·도메인설정은 해당배포환경에맞게확인한다.
5. 실제메일/ERP/결제는 기본꺼짐·테스트전용상태를유지하고, 해당계정·계약·코드변환·라이브모드정책과통신검증을완료한뒤연결한다.

## 빌드·실행 예

Java21 및 네트워크가 있는 환경에서:

```bash
bash ./gradlew test bootJar --no-daemon
```

Docker를 사용하는 환경에서:

```bash
docker build -t smartnf-business:293 .
```

환경변수를 배포서비스에 준비하고 영구디스크를 연결한 뒤 컨테이너 기본명령 또는 다음을 실행한다.

```bash
bash tools/business/start_production.sh
```

이 명령은 실제 애플리케이션 서버를 시작하므로 배포 환경의 인증·DB·HTTPS 준비 후 사용한다. 이번 작업에서 서버나 외부서비스에 배포하지 않았다. Render/EC2의 서비스·디스크·DB 선택이나 유료자원 생성도 수행하지 않았다.

## 검증 범위

실행스크립트문법, 인증누락·상대경로·백업키오류거절과비밀값비출력, 준비된값으로의의존성검사/운영프로필호출을가짜실행프로세스로검증했다. 실제JAR기동성공을뜻하지않는다. Java21주소스152개컴파일, 실제서버템플릿11개렌더링, 대상JUnit10건은별도로통과했다.

전체Gradle은 래퍼 배포파일 다운로드가 네트워크 제한으로 실패했다. 현재환경에는Docker엔진·시험MySQL서버가없고, Chromium은로컬소켓권한오류로실행되지않았다. 실제배포환경에서전체빌드·이미지빌드·DB/TLS·로그인·권한·문서저장·재시작후데이터유지·백업복원·장애알림을확인해야한다.

Docker기반구성참고: EclipseAdoptium공식컨테이너저장소 https://github.com/adoptium/containers 및 Java21UbuntuNoble디렉터리 https://github.com/adoptium/containers/tree/main/21/jdk/ubuntu/noble . 태그를사용한실제이미지다운로드/빌드성공은이번작업에서확인하지않았다.
