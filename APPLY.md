# SmartNF 사진 출처 통합 업데이트

이 ZIP 하나만 적용하세요. 이전 PHOTO_MULTI_SOURCE_UPDATE.zip을 먼저 적용하지 않아도 됩니다.

1. Ctrl+C로 서버 종료.
2. src/, scripts/, run_local.sh를 프로젝트 루트에 폴더 구조 그대로 덮어쓰기.
3. docs/PHOTO_SETUP.md를 참고해 선택적으로 .env.local에 사진용 API 키 2개를 추가.
4. bash run_local.sh 실행 → 브라우저 Ctrl+Shift+R.
5. 관리자 사진 검토 화면의 출처 상태와 음식별 검색 기록 확인.

식품안전나라·포토코리아는 본인 키가 있어야 검색됩니다. 키 없이도 Wikimedia/Openverse는 요청합니다.
공유마당 API 직접 연동은 명세 확인 대기이며, 셀렉트스타·공유마당 사진은 선별한 파일을 등록하는 도구를 제공합니다. 실제 데이터셋·사진은 포함하지 않았습니다.
Flyway V19와 V20을 추가합니다. 이미 동일 번호의 다른 마이그레이션이 있다면 덮어쓰지 말고 확인하세요.
개선 MD 189절에 범위와 검증 한계를 기록했습니다.
