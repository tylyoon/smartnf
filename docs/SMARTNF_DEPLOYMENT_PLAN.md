# SmartNF 배포 계획 — 2026-12-07 사용자 승인
목표: 개발 중 무료 외부 검증 환경을 구축하고 향후 사업화 가능한 구조로 발전.
구성: AWS EC2 (Java 21/Spring Boot, Python RPA, Nginx, systemd) + TiDB Cloud Starter MySQL 호환 + DuckDNS + Let's Encrypt/Certbot + 자동 재배포.
로컬 MySQL 유지. 클라우드 초기에는 테스트/공개 데이터만, 실제 건강/개인/기업 정보 및 운영 DB 이전 금지. 세미 Render 환경 유지.
비용: AWS 계정별 무료 자격/크레딧/기간 및 EC2/EBS/IPv4/트래픽 확인 후 생성. TiDB 무료 인스턴스, 유료 지출 한도 설정 금지. 무료 만료/한도 소진 알림 및 중단 계획. 유료 전환 별도 승인.
보안: SSH 제한, HTTP/HTTPS만 공개, 앱 포트 내부, TiDB TLS 서버 인증, 최소 권한, 비밀정보 저장소/서버 전용 설정, 공개 GitHub 소스 및 비밀 금지. 테스트 데이터 및 백업 비공개. 외부 Gemini 기존 무료 한도/민감정보 금지.
단계: 1 로컬 읽기 전용 상태/버전/DB 크기/검증된 배포 기준 확보; 2 AWS/TiDB 무료 자격 확인; 3 TiDB 테스트 인스턴스 및 스키마 호환성(Flyway, FK, 인덱스, 트랜잭션/재고/정산, RPA) 검증; 4 공개/합성 테스트 데이터 선별 이전; 5 Linux 배포 패키지/환경 설정 및 검증; 6 EC2 생성 및 배포; 7 DuckDNS 주소 등록/IP 갱신, Nginx 및 HTTPS 자동 갱신; 8 자동 재배포(검증 버전 명시적 승인, 비공개 소스 또는 로컬 빌드 패키지, 체크섬, 백업, 상태검사, 이전 앱 복원; DB 변경은 별도 호환성/복구 검증); 9 전체 기능 및 비용/보안/복구 검증.
Codex 사용량 중단 중인 SNF-20261207-01 로컬 변경 보존. 작업 중인 상태를 무단 배포하지 않음. 기준 버전 확인 전 소스 변경/빌드/DB 이전 금지. 자동 재배포 방식은 최초 검증 후 확정.
공식 자료: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html ; https://docs.pingcap.com/tidbcloud/serverless-limitations/ ; https://docs.pingcap.com/tidbcloud/mysql-compatibility/ ; https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/ ; https://www.duckdns.org/install.jsp ; https://certbot.eff.org/
