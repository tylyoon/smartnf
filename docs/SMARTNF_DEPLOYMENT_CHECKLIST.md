# SmartNF 배포 점검표
2026-12-07 시작. 계획 승인됨, 실제 클라우드 자원 생성 전.
- [ ] STEP 1 로컬 Git 상태, 마지막 검증 버전, Java/Python, MySQL 버전/용량/테이블/Flyway 확인 (읽기 전용)
- [ ] STEP 2 AWS 계정 무료 조건/잔여 크레딧/만료 및 TiDB 무료 조건 확인
- [ ] STEP 3 TiDB 테스트 인스턴스 생성/TLS/호환성 검증
- [ ] STEP 4 공개/합성 데이터 이전 및 검증
- [ ] STEP 5 Linux 배포 패키지 및 설정 검증
- [ ] STEP 6 EC2 무료 범위 서버 구성 및 배포
- [ ] STEP 7 DuckDNS 및 HTTPS 자동 갱신
- [ ] STEP 8 자동 재배포/백업/롤백
- [ ] STEP 9 통합 기능·보안·비용·복구 검증
현재 차단: 로컬 Codex 중단 지점 및 실제 AWS/TiDB 계정 조건 미확인. 기존 로컬 변경 보호. 비밀/민감 데이터 공개 금지.
