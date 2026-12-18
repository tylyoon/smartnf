package com.onrender.smartnf.web;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

final class AdminReferenceSources {
    private static final String ROOT = "static/js/data/";
    private final JsonMapper json = JsonMapper.builder().build();

    public record Source(String label, String publisher, String version, String quantity, String state) {}

    JsonNode bundledNutrition() { return read("food-nutrition/manifest.json"); }

    public List<Source> sources(JsonNode nutrition) {
        List<Source> result = new ArrayList<>();
        if (nutrition == null || version(nutrition, "version").isEmpty()
                || !nutrition.path("sources").isObject() || nutrition.path("sources").isEmpty()) {
            result.add(new Source("식품 영양 카탈로그", "농촌진흥청·식품의약품안전처", "—", "—",
                    nutrition == null ? "자료 파일 확인 필요" : "자료 형식 확인 필요"));
        } else {
            var catalogVersion = version(nutrition, "version");
            for (var entry : nutrition.path("sources").properties()) {
                var source = entry.getValue();
                var count = source.path("count");
                result.add(new Source(source.path("label").asText(entry.getKey()),
                        source.path("publisher").asText("제공처 미확인"), catalogVersion,
                        count.isIntegralNumber() && count.asLong() >= 0 ? count.asText() + "건" : "수량 미확인",
                        "서비스 적용 버전"));
            }
        }
        var guide = read("recommendation-guide-v1.json");
        result.add(row("식품 선택 가이드", "가이드에 등록된 기관 자료", guide, "rule_version", "foods"));
        var peer = read("nhis-peer-reference-v1.json");
        result.add(row("건강검진 참고 통계", "국민건강보험공단", peer, "version", "records"));
        return List.copyOf(result);
    }

    private Source row(String label, String publisher, JsonNode data, String versionField, String entries) {
        if (data == null) return new Source(label, publisher, "—", "—", "자료 파일 확인 필요");
        String version = version(data, versionField);
        JsonNode values = data.path(entries);
        if (version.isEmpty() || !values.isArray()) {
            return new Source(label, publisher, "—", "—", "자료 형식 확인 필요");
        }
        return new Source(label, publisher, version, values.size() + "건", "배포 자료에 포함");
    }

    private String version(JsonNode node, String key) {
        return node.path(key).asText("").strip();
    }

    private JsonNode read(String path) {
        try (var stream = new ClassPathResource(ROOT + path).getInputStream()) {
            return json.readTree(stream);
        } catch (IOException | JacksonException e) {
            return null;
        }
    }
}
