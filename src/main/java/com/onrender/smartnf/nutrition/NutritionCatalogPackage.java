package com.onrender.smartnf.nutrition;

import com.onrender.smartnf.health.MealCatalog;
import com.onrender.smartnf.health.MealCatalog.Food;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.regex.Pattern;
import java.util.zip.ZipFile;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

final class NutritionCatalogPackage {
    static final String MANIFEST = "manifest.json";
    static final String MEALS = "meal-references.tsv";
    static final String GOALS = "recipe-goal-references.tsv";
    static final Pattern VERSION = Pattern.compile("v-[0-9a-f]{20}");
    static final Pattern ASSET = Pattern.compile("(rda_10_4|mfds_dishes)-(index|[0-9]{3})\\.json");
    private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{64}");
    private static final List<String> SOURCES = List.of("rda_10_4", "mfds_dishes");
    private static final Set<String> ROOT_FILES = Set.of(MANIFEST);
    private static final long ENTRY_LIMIT = 12L * 1024 * 1024;
    private static final long EXPANDED_LIMIT = 160L * 1024 * 1024;
    private static final int RECORD_LIMIT = 100_000;
    private static final Set<String> UNAVAILABLE = Set.of("blank", "trace", "unmeasured");
    private static final Map<String,String> UNITS = Map.ofEntries(
            Map.entry("energy", "kcal"), Map.entry("protein", "g"), Map.entry("fat", "g"),
            Map.entry("carbohydrate", "g"), Map.entry("sugars", "g"), Map.entry("fiber", "g"),
            Map.entry("sodium", "mg"), Map.entry("potassium", "mg"), Map.entry("phosphorus", "mg"),
            Map.entry("saturated_fat", "g"), Map.entry("trans_fat", "g"), Map.entry("cholesterol", "mg"),
            Map.entry("calcium", "mg"), Map.entry("iron", "mg"), Map.entry("vitamin_c", "mg"),
            Map.entry("vitamin_d", "μg"), Map.entry("vitamin_b12", "μg"));
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

    record Contents(String version, Map<String, Integer> counts, Map<String, Food> foods,
                    byte[] meals, byte[] goals, String manifestDigest) {}

    static final class Invalid extends IllegalArgumentException {
        Invalid(String message) { super(message); }
    }

    static void extract(Path archive, Path destination) throws IOException {
        long remaining = EXPANDED_LIMIT;
        var seen = new HashSet<String>();
        try (var zip = new ZipFile(archive.toFile(), StandardCharsets.UTF_8)) {
            var entries = zip.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName();
                require(seen.add(name) && seen.size() <= 512, "ZIP 파일명 중복 또는 파일 수 초과");
                var parts = name.split("/", -1);
                boolean versionDir = parts.length == 2 && VERSION.matcher(parts[0]).matches();
                if (entry.isDirectory()) {
                    require(versionDir && parts[1].isEmpty(), "ZIP에는 카탈로그 버전 폴더만 넣으세요.");
                    continue;
                }
                require(ROOT_FILES.contains(name) || versionDir &&
                        (ASSET.matcher(parts[1]).matches() || "version.json".equals(parts[1])),
                        "허용되지 않은 ZIP 파일 경로");
                require(entry.getSize() >= 0 && entry.getSize() <= ENTRY_LIMIT, "ZIP 개별 파일 크기 초과");
                Path target = destination.resolve(name);
                Files.createDirectories(target.getParent());
                try (var input = zip.getInputStream(entry); var output = Files.newOutputStream(target)) {
                    byte[] buffer = new byte[8192];
                    long written = 0;
                    for (int size; (size = input.read(buffer)) != -1;) {
                        written += size;
                        remaining -= size;
                        require(written <= ENTRY_LIMIT && remaining >= 0, "ZIP 압축 해제 용량 초과");
                        output.write(buffer, 0, size);
                    }
                    require(written == entry.getSize(), "ZIP 파일 크기 불일치");
                }
            }
        }
    }

    static Contents inspect(Path folder, List<String> goalIds) throws IOException {
        byte[] manifestBytes = read(folder.resolve(MANIFEST));
        JsonNode manifest = parse(manifestBytes);
        String version = field(manifest, "version", 22);
        require(VERSION.matcher(version).matches() && "1".equals(manifest.path("schema_version").asText()),
                "지원하는 manifest 형식은 schema_version 1입니다.");
        var sourceHash = manifest.path("input_sha256");
        var sources = manifest.path("sources");
        require(sourceHash.isObject() && sourceHash.size() == SOURCES.size() &&
                sources.isObject() && sources.size() == SOURCES.size(), "출처별 manifest 항목 불일치");
        var dishHash = field(sourceHash, "mfds_dishes", 64);
        var ingredientHash = field(sourceHash, "rda_10_4", 64);
        require(DIGEST.matcher(dishHash).matches() && DIGEST.matcher(ingredientHash).matches() &&
                version.equals("v-" + hash(("{\"mfds_dishes\": \"" + dishHash +
                "\", \"rda_10_4\": \"" + ingredientHash + "\"}").getBytes(StandardCharsets.UTF_8)).substring(0, 20)),
                "manifest 입력 해시와 버전 불일치");

        Path assets = folder.resolve(version);
        require(manifest.equals(parse(read(assets.resolve("version.json")))), "manifest와 버전 정보 불일치");
        Set<String> topFiles = fileNames(folder);
        topFiles.removeAll(Set.of(MEALS, GOALS)); // Generated by SmartNF after validation.
        require(topFiles.equals(Set.of(MANIFEST, version)), "버전 폴더는 한 개만 넣으세요.");
        var hashes = manifest.path("files_sha256");
        require(hashes.isObject() && !hashes.isEmpty(), "버전 파일의 SHA-256 목록 필요");
        Set<String> names = fileNames(assets);
        names.remove("version.json");
        var listed = new HashSet<String>();
        hashes.properties().forEach(entry -> listed.add(entry.getKey()));
        require(names.equals(listed), "manifest와 버전 파일 목록 불일치");

        var counts = new LinkedHashMap<String, Integer>();
        var foods = new LinkedHashMap<String, Food>();
        var used = new HashSet<String>();
        for (String source : SOURCES) {
            var meta = sources.path(source);
            String publisher = field(meta, "publisher", 200);
            field(meta, "label", 80);
            String index = source + "-index.json";
            var count = meta.path("count");
            require(index.equals(meta.path("index").asText()) && count.isIntegralNumber() && count.canConvertToInt()
                    && count.asInt() > 0 && count.asInt() <= RECORD_LIMIT - foods.size(),
                    "출처별 인덱스 또는 건수 불일치");
            var rows = checked(assets, index, hashes, used);
            require(rows.isArray() && rows.size() == count.asInt(), "인덱스 건수 불일치");
            var chunks = new HashMap<String, Map<String, JsonNode>>();
            for (var row : rows) {
                String id = field(row, "id", 100);
                String chunk = field(row, "chunk", 70);
                require(chunk.startsWith(source + "-") && ASSET.matcher(chunk).matches() && !chunk.equals(index),
                        "상세 자료의 출처 또는 파일명 불일치");
                var records = chunks.get(chunk);
                if (records == null) {
                    var details = checked(assets, chunk, hashes, used);
                    require(details.isObject() && !details.isEmpty() && details.size() <= 256, "상세 파일 구조 불일치");
                    records = new HashMap<>();
                    for (var entry : details.properties()) records.put(entry.getKey(), entry.getValue());
                    chunks.put(chunk, records);
                }
                var record = records.remove(id);
                require(!foods.containsKey(id), "식품 ID 중복");
                require(record != null, "인덱스에 해당하는 상세 식품 누락");
                foods.put(id, food(row, record, source, publisher, version));
            }
            require(chunks.values().stream().allMatch(Map::isEmpty), "인덱스에 없는 상세 식품 발견");
            counts.put(source, rows.size());
        }
        require(used.equals(names), "인덱스에 연결되지 않은 파일 발견");
        var goals = new ArrayList<Food>();
        for (String id : goalIds) {
            var food = foods.get(id);
            require(food != null && food.basis().startsWith("100g") && food.nutrients().containsKey("energy"),
                    "레시피 목표 계산용 식품이 없거나 기준량을 확인할 수 없습니다.");
            goals.add(food);
        }
        return new Contents(version, Collections.unmodifiableMap(counts), Collections.unmodifiableMap(foods),
                tsv(foods.values()), tsv(goals), hash(manifestBytes));
    }

    private static Food food(JsonNode row, JsonNode record, String source, String publisher, String version) {
        String code = field(record, "source_code", 80);
        String id = source + ":" + code;
        require(code.matches("[a-zA-Z0-9_-]+") && id.equals(row.path("id").asText())
                && id.equals(record.path("id").asText()), "식품 ID와 원본 출처 코드 불일치");
        String name = field(row, "name", 120), group = field(row, "group", 120);
        String basis = field(row, "basis", 100);
        require(name.equals(record.path("name").asText()) && group.equals(record.path("group").asText("기타"))
                && basis.equals(record.path("basis_raw").asText()), "식품명·분류·기준량의 인덱스 불일치");
        require("rda_10_4".equals(source) ? basis.equals("100g edible portion")
                : Set.of("100g", "100ml").contains(basis), "식품의 기준량 단위 불일치");
        var items = record.path("nutrients");
        require(items.isObject() && items.size() == UNITS.size(), "영양성분 항목 누락 또는 추가");
        var amounts = new LinkedHashMap<String, BigDecimal>();
        UNITS.forEach((key, unit) -> {
            var item = items.path(key);
            require(unit.equals(item.path("unit").asText()), "영양 단위 불일치 · " + key);
            var status = item.path("status").asText();
            var value = item.path("value");
            if (UNAVAILABLE.contains(status)) {
                require(value.isNull(), "미측정 영양값에 수치가 포함되어 있습니다.");
            } else {
                require(("numeric".equals(status) || "quoted_or_calculated".equals(status)) && value.isNumber(),
                        "영양값 상태 또는 수치 형식 불일치");
                require(Double.isFinite(value.asDouble()) && value.asDouble() >= 0 && value.asDouble() < 999_999_999d,
                        "영양값 저장 범위 초과");
                if ("numeric".equals(status) && MealCatalog.KEYS.contains(key))
                    amounts.put(key, value.decimalValue().setScale(5, RoundingMode.HALF_UP).stripTrailingZeros());
            }
        });
        return new Food(id, name, version, publisher, Collections.unmodifiableMap(amounts), basis, group);
    }

    private static byte[] tsv(Collection<Food> foods) {
        var rows = new StringBuilder();
        for (var food : foods) {
            rows.append(String.join("\t", food.id(), food.name(), food.version(), food.source(), food.basis(), food.group()));
            for (String key : MealCatalog.KEYS) {
                rows.append('\t');
                var value = food.nutrients().get(key);
                if (value != null) rows.append(value.toPlainString());
            }
            rows.append('\n');
        }
        return rows.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static Set<String> fileNames(Path folder) throws IOException {
        require(Files.isDirectory(folder), "버전 폴더를 확인하세요.");
        try (var paths = Files.list(folder)) {
            return new HashSet<>(paths.map(path -> path.getFileName().toString()).toList());
        }
    }

    private static JsonNode checked(Path folder, String name, JsonNode hashes, Set<String> used) throws IOException {
        var bytes = read(folder.resolve(name));
        require(used.add(name) && hash(bytes).equals(hashes.path(name).asText()), "파일 SHA-256 불일치 · " + name);
        return parse(bytes);
    }

    private static byte[] read(Path file) throws IOException {
        require(Files.isRegularFile(file) && Files.size(file) <= ENTRY_LIMIT,
                "필수 파일 누락 또는 용량 초과 · " + file.getFileName());
        return Files.readAllBytes(file);
    }

    static String hash(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static JsonNode parse(InputStream stream) {
        return JSON.readTree(stream);
    }

    private static JsonNode parse(byte[] bytes) {
        try {
            var value = JSON.readTree(bytes);
            require(value != null && !value.isMissingNode(), "비어 있는 JSON 파일");
            return value;
        } catch (JacksonException e) {
            throw new Invalid("JSON 형식 또는 키 중복을 확인하세요.");
        }
    }

    private static String field(JsonNode node, String key, int max) {
        var value = node.path(key);
        String text = value.asText("");
        require(value.isTextual() && !text.isBlank() && text.length() <= max
                && text.chars().noneMatch(Character::isISOControl), "필수 문자 항목 오류 · " + key);
        return text;
    }

    private static void require(boolean valid, String message) {
        if (!valid) throw new Invalid(message);
    }
}
