# SmartNF 289 통합 판독 검증

가상 문서6건: 처음 평가한 새 양식4건, 기존 회귀2건. 실제 거래 문서 평가가 아닙니다.

| 문서 | 로컬 품목 필드 일치 288→289 | 집계4필드 일치 288→289 | 시간(초) 288→289 | 실제 원본AI |
|---|---:|---:|---:|---|
| new-grid.png | 0/21 → 0/21 | 2/4 → 2/4 | 0.533 → 0.663 | NOT_RUN_NO_KEY |
| new-receipt.jpg | 0/21 → 0/21 | 3/4 → 3/4 | 0.988 → 1.109 | NOT_RUN_NO_KEY |
| new-faint.png | 0/21 → 0/21 | 1/4 → 3/4 | 0.469 → 0.941 | NOT_RUN_NO_KEY |
| new-multipage.pdf | 0/42 → 0/42 | 2/4 → 3/4 | 2.24 → 3.621 | NOT_RUN_NO_KEY |
| virtual.png | 0/14 → 10/14 | 3/4 → 4/4 | 2.26 → 2.545 | NOT_RUN_NO_KEY |
| virtual.pdf | 0/14 → 12/14 | 3/4 → 3/4 | 2.589 → 3.001 | NOT_RUN_NO_KEY |

실제 Gemini 요청 0회. 실제 Gemini 원본 판독 성능은 미측정입니다. 키가 없는 환경의 모의 응답 테스트를 정확도 실측으로 표현하지 않습니다.

로컬 품목 필드 일치율은 실제 OCR/정형표/좌표기반 표 추출 결과를 정답7필드와 비교한 값입니다. 누락 행은 오답입니다. 집계 일치율은 OCR문자에서 명시적 공급가액·세금·배송비·청구액이 정확히 읽힌 수입니다. ROI 재판독의 전후 기록은 추출 메타데이터에 있습니다. 처음 평가한 양식 결과로 코드를 튜닝하지 않았습니다.

두 페이지 PDF는 별개 청구서 두 장을 묶은 검증용 반례입니다. 품목 전체와 한 청구서의 집계가 다르므로 합쳐서 자동 승인해서는 안 됩니다. 로컬 OCR로 누락된 품목을 Gemini 판독 성공으로 간주하지 않습니다.

원본AI 평가: `python tools/business/benchmark_document289.py --live --consent-original --output review/benchmark289-live`
새 양식 재생성은 `--generate-fixtures` 옵션이며 한국어 글꼴은 SMARTNF_BENCHMARK_FONT로 지정할 수 있습니다.

검증 구분: 원본 미디어 바이트·MIME 전송, 최종JSON 스키마/페이지/좌표, 부분응답 거절, 동의 없는 원본 미전송, OCR 실패 후 원본 판독 경로, API 실패 시 유료 재요청 없이 로컬 결과 유지, 원본AI·OCR 차이 표시, 집계 불일치 승인 차단, 판독 불명확성 보존, 직접 확인값의 CAS 자동저장·승인 이력·Excel 재조회 등을 모의 응답/임시DB로 검증했습니다. 이 검증을 실제 Gemini 정확도로 환산하지 않습니다.

전체 회귀: Python214건·Node58건 통과, 건너뜀0. Java 소스는288과 동일하며 이번에 Java/전체Gradle을 재실행하지 않았습니다. Windows 실제 브라우저 시각 확인·실제 거래 문서·실제 외부 ERP/결제/정산은 이번 검증에 포함하지 않았습니다.

새 PDF2페이지를 렌더링해 표·글자·집계 금액이 잘리지 않는 것을 확인했습니다. 이 PDF는 두 개의 별도 명세서를 묶은 반례이며 하나의 청구서처럼 합산 승인해서는 안 됩니다.

공식 API 참고:
- [Gemini GenerateContent API](https://ai.google.dev/api/generate-content)
- [Gemini 이미지 이해](https://ai.google.dev/gemini-api/docs/image-understanding)
- [Gemini 구조화 출력](https://ai.google.dev/gemini-api/docs/structured-output)
