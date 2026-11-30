(() => {
    const labels = Object.freeze({
        EXCLUDED: "검색 제외 · 승인 사진 없음",
        REVIEW: "후보 사진 검토 대기",
        READY: "참고 사진 검색 대기",
        SEARCHING: "참고 사진 검색 중",
        NO_RESULTS: "참고 사진 검색 결과 없음",
        NO_CC0: "사용 가능한 라이선스 후보 없음",
        INVALID_METADATA: "사진 출처 정보 확인 필요",
        DAILY_LIMIT: "사진 검색 한도 · 재시도 대기",
        NOT_CONFIGURED: "사진 출처 설정 필요",
        ERROR: "사진 출처 조회 실패 · 재시도 대기",
        NOT_REGISTERED: "승인된 참고 사진 없음"
    });
    window.SmartNFPhotoStatus = response => {
        const state = response.headers?.get?.("X-SmartNF-Photo-State");
        return Object.hasOwn(labels,state) ? labels[state] : labels.NOT_REGISTERED;
    };
})();
