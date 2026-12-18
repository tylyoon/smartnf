package com.onrender.smartnf.health;

import java.math.BigDecimal;
import java.util.List;

/** Conditions and reference ranges for food comparison. */
public final class DietClinicalPolicy {
    private DietClinicalPolicy() {}

    public enum Stage { G1, G2, G3A, G3B, G4, G5, UNKNOWN }
    public enum Condition { YES, NO, UNKNOWN }
    public record RenalExample(Stage stage, Condition dialysis, Condition clinicianReviewed,
                               Condition nutritionRisk, Condition sodiumWasting, BigDecimal weightKg) {}
    public record Criterion(String nutrient, String operator, BigDecimal value, String unit, String sourceSection) {}
    public record Review(List<Criterion> syntheticReferences, String status, boolean recommendationEnabled) {}
    public record Evidence(String id, String institution, String edition, String section, String url,
                           String scope, String caveat) {}

    public static Review renal(RenalExample data) {
        var criteria = references(data);
        return new Review(criteria, criteria.isEmpty() ? "REVIEW_REQUIRED" : "SYNTHETIC_ONLY", false);
    }

    static List<Criterion> references(RenalExample data) {
        if (data == null || data.stage() == null || data.stage() == Stage.UNKNOWN || data.dialysis() != Condition.NO
                || data.clinicianReviewed() != Condition.YES || data.nutritionRisk() != Condition.NO)
            return List.of();
        var output = new java.util.ArrayList<Criterion>();
        if (data.sodiumWasting() == Condition.NO)
            output.add(new Criterion("sodium", "<", BigDecimal.valueOf(2000), "mg/day", "KDIGO 2024 §3.3.2.1"));
        if (data.stage().ordinal() >= Stage.G3A.ordinal() && data.stage().ordinal() <= Stage.G5.ordinal()
                && data.weightKg() != null && data.weightKg().signum() > 0)
            output.add(new Criterion("protein", "reference", data.weightKg().multiply(new BigDecimal("0.8")),
                    "g/day", "KDIGO 2024 §3.3.1.1"));
        return List.copyOf(output);
    }

    public static List<Evidence> evidence() {
        return List.of(new Evidence("kdigo-ckd-2024", "KDIGO", "2024", "3.3 및 3.11.5.2",
                "https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf",
                "성인 만성 신장질환의 조건별 영양 관리", "투석·영양 상태·나트륨 소실·칼륨 검사와 복약 조건 확인"),
            new Evidence("kns-kdri-2025", "보건복지부·한국영양학회", "2025", "한국인 영양소 섭취기준",
                "https://www.kns.or.kr/fileroom/fileroom_view.asp?BoardID=Kdr&idx=168",
                "일반 인구 영양 참고", "기타 만성질환별 식품 적합성 규칙으로 사용하지 않습니다."));
    }
}
