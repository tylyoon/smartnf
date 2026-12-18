package com.onrender.smartnf.nutrition;

import static org.junit.jupiter.api.Assertions.*;

import com.onrender.smartnf.health.MealCatalog;
import com.onrender.smartnf.web.RecipeNutritionController;
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class NutritionCatalogOperationsTests {
    private static final String RICE = "rda_10_4:A013000A039a";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    @TempDir Path storage;

    private record Fixture(String version, byte[] bytes) {}

    @Test void registeredVersionsArePrivateUntilApprovalAndRestoreKeepsHistory() throws Exception {
        var catalogs = new NutritionCatalogVersions(storage);
        var candidate = fixture("normal");
        var review = register(catalogs, candidate);
        assertEquals(candidate.version(), review.version());
        assertFalse(review.published());
        assertEquals(catalogs.bundledVersion(), catalogs.activeManifest().path("version").asText());
        assertNull(catalogs.resource(candidate.version(), "rda_10_4-index.json"));
        assertEquals("VALIDATED", catalogs.registry().history().getFirst().action());
        assertEquals(catalogs.bundledVersion(), new NutritionCatalogVersions(storage).activeManifest().path("version").asText());

        var oldRice = MealCatalog.bundled().get(RICE).nutrients().get("energy");
        catalogs.publish(review.version(), "reviewer");
        assertTrue(catalogs.registry().reviews().getFirst().published());
        assertEquals(review.version(), catalogs.activeManifest().path("version").asText());
        assertEquals(review.version(), catalogs.foods().get(RICE).version());
        assertEquals(0, BigDecimal.valueOf(155).compareTo(catalogs.foods().get(RICE).nutrients().get("energy")));
        assertNotEquals(0, oldRice.compareTo(catalogs.foods().get(RICE).nutrients().get("energy")));
        var calculator = new RecipeNutritionController(null, null, catalogs);
        var meal = new RecipeNutritionController.Meal("검증", 1,
                List.of(new RecipeNutritionController.Ingredient(RICE, BigDecimal.valueOf(100))));
        var result = calculator.analyze(null, new RecipeNutritionController.Request(List.of(meal))).getBody();
        assertEquals(0, BigDecimal.valueOf(155).compareTo(result.getFirst().nutrients().get("energy")));
        assertTrue(catalogs.resource(review.version(), "rda_10_4-index.json").exists());
        assertNull(catalogs.resource(null, "semantic-lsa.json"));
        assertNull(catalogs.resource(review.version(), "../manifest.json"));
        assertTrue(catalogs.goalResource().getContentAsString(StandardCharsets.UTF_8).contains("\t155\t"));
        assertTrue(catalogs.resource(null, "meal-references.tsv").getContentAsString(StandardCharsets.UTF_8).contains(review.version()));
        assertTrue(catalogs.resource(null, "guide-manifest.json").getContentAsString(StandardCharsets.UTF_8).contains(catalogs.bundledVersion()));

        var restarted = new NutritionCatalogVersions(storage);
        assertEquals(review.version(), restarted.activeManifest().path("version").asText());
        assertEquals("reviewer", restarted.registry().history().getFirst().actor());
        restarted.restoreBundled("reviewer");
        assertEquals(restarted.bundledVersion(), restarted.activeManifest().path("version").asText());
        assertTrue(restarted.resource(review.version(), "rda_10_4-index.json").exists());
        assertEquals(List.of("RESTORED", "PUBLISHED", "VALIDATED"),
                restarted.registry().history().stream().map(NutritionCatalogVersions.Event::action).toList());
        restarted.publish(review.version(), "reviewer");
        assertEquals(review.version(), restarted.activeManifest().path("version").asText());
    }

    @Test void wrongUnitsDuplicatesAndChecksumsNeverActivate() throws Exception {
        var catalogs = new NutritionCatalogVersions(storage);
        for (var defect : List.of("unit", "duplicate", "checksum", "path")) {
            assertThrows(NutritionCatalogPackage.Invalid.class, () -> register(catalogs, fixture(defect)), defect);
            assertEquals("REJECTED", catalogs.registry().history().getFirst().action());
            assertTrue(catalogs.registry().reviews().isEmpty());
        }
        assertFalse(Files.exists(storage.resolve("escaped")));
        assertEquals(catalogs.bundledVersion(), catalogs.activeManifest().path("version").asText());
    }

    @Test void approvalFailureKeepsThePreviouslyPublishedVersion() throws Exception {
        var catalogs = new NutritionCatalogVersions(storage);
        var first = register(catalogs, fixture("normal"));
        catalogs.publish(first.version(), "reviewer");
        var second = register(catalogs, fixture("next"));
        Files.writeString(storage.resolve(second.folder()).resolve(second.version()).resolve("rda_10_4-000.json"), "{}");
        assertThrows(NutritionCatalogPackage.Invalid.class, () -> catalogs.publish(second.version(), "reviewer"));
        assertEquals("PUBLISH_FAILED", catalogs.registry().history().getFirst().action());
        assertEquals(first.version(), catalogs.activeManifest().path("version").asText());
        assertEquals(first.version(), new NutritionCatalogVersions(storage).foods().get(RICE).version());
        assertNull(catalogs.resource(second.version(), "rda_10_4-index.json"));
    }

    @Test void inspectedFullSizeExportCanBePublished() throws Exception {
        String whole = System.getenv("SMARTNF_VERIFY_NUTRITION_ZIP");
        org.junit.jupiter.api.Assumptions.assumeTrue(whole != null && !whole.isBlank());
        var catalogs = new NutritionCatalogVersions(storage);
        var archive = Path.of(whole);
        try (var stream = Files.newInputStream(archive)) {
            var review = catalogs.register(stream, Files.size(archive), "fixture");
            assertEquals(Map.of("rda_10_4", 3366, "mfds_dishes", 19617), review.counts());
            catalogs.publish(review.version(), "fixture");
        }
        assertEquals(22983, catalogs.foods().size());
        assertTrue(catalogs.foods().values().stream().anyMatch(food -> "100ml".equals(food.basis())));
    }

    private static NutritionCatalogVersions.Review register(NutritionCatalogVersions catalogs, Fixture fixture)
            throws IOException {
        return catalogs.register(new ByteArrayInputStream(fixture.bytes()), fixture.bytes().length, "uploader");
    }

    private static Fixture fixture(String defect) throws IOException {
        var assets = new LinkedHashMap<String, byte[]>();
        var manifest = JSON.createObjectNode().put("schema_version", "1");
        var hashes = manifest.putObject("input_sha256");
        String ingredients = digest(defect), dishes = digest("dish-" + defect);
        hashes.put("rda_10_4", ingredients).put("mfds_dishes", dishes);
        String version = "v-" + digest("{\"mfds_dishes\": \"" + dishes + "\", \"rda_10_4\": \"" + ingredients + "\"}").substring(0, 20);
        manifest.put("version", version);

        var metas = manifest.putObject("sources");
        try (var stream = new ClassPathResource(NutritionCatalogVersions.ROOT + "recipe-goal-references.tsv").getInputStream()) {
            var ids = new String(stream.readAllBytes(), StandardCharsets.UTF_8).lines().map(line -> line.split("\t", 2)[0]).toList();
            makeSource(assets, metas, "rda_10_4", ids, defect);
        }
        makeSource(assets, metas, "mfds_dishes", List.of("mfds_dishes:fixture"), defect);
        var listing = manifest.putObject("files_sha256");
        assets.forEach((key,value) -> listing.put(key, NutritionCatalogPackage.hash(value)));
        if ("checksum".equals(defect)) listing.put("rda_10_4-000.json", digest("different bytes"));

        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            var raw = JSON.writeValueAsBytes(manifest);
            entry(zip, "manifest.json", raw);
            entry(zip, version + "/version.json", raw);
            for (var item : assets.entrySet()) entry(zip, version + "/" + item.getKey(), item.getValue());
            if ("path".equals(defect)) entry(zip, "../escaped", new byte[]{ 1 });
        }
        return new Fixture(version, bytes.toByteArray());
    }

    private static void makeSource(Map<String, byte[]> assets, ObjectNode metas, String source, List<String> ids,
                                   String defect) {
        var rows = JSON.createArrayNode();
        var details = JSON.createObjectNode();
        var asset = source + "-000.json";
        String basis = source.equals("rda_10_4") ? "100g edible portion" : "100ml";
        for (var id : ids) {
            var known = MealCatalog.bundled().get(id);
            var name = known == null ? "검증용 음식" : known.name();
            rows.addObject().put("id", id).put("name", name).put("basis", basis).put("group", "기타").put("chunk", asset);
            var record = details.putObject(id).put("id", id).put("source_code", id.split(":")[1])
                    .put("name", name).put("group", "기타").put("basis_raw", basis);
            var nutrients = record.putObject("nutrients");
            nutrients.putObject("energy").put("unit", "unit".equals(defect) ? "mg" : "kcal").put("status", "numeric").put("value", 155);
            for (var nameOfNutrient : List.of("protein", "fat", "carbohydrate", "sugars", "fiber", "saturated_fat", "trans_fat"))
                nutrients.putObject(nameOfNutrient).put("unit", "g").put("status", "blank").putNull("value");
            for (var nameOfNutrient : List.of("sodium", "potassium", "phosphorus", "cholesterol", "calcium", "iron", "vitamin_c"))
                nutrients.putObject(nameOfNutrient).put("unit", "mg").put("status", "unmeasured").putNull("value");
            for (var nameOfNutrient : List.of("vitamin_d", "vitamin_b12"))
                nutrients.putObject(nameOfNutrient).put("unit", "μg").put("status", "trace").putNull("value");
        }
        if ("duplicate".equals(defect)) rows.add(rows.get(0));
        String index = source + "-index.json";
        metas.putObject(source).put("label", source).put("publisher", "검증 자료").put("count", rows.size()).put("index", index);
        assets.put(index, JSON.writeValueAsBytes(rows));
        assets.put(asset, JSON.writeValueAsBytes(details));
    }

    private static String digest(String value) {
        return NutritionCatalogPackage.hash(value.getBytes(StandardCharsets.UTF_8));
    }

    private static void entry(ZipOutputStream archive, String name, byte[] bytes) throws IOException {
        archive.putNextEntry(new ZipEntry(name));
        archive.write(bytes);
        archive.closeEntry();
    }
}
