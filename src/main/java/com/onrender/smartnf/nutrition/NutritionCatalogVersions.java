package com.onrender.smartnf.nutrition;

import static com.onrender.smartnf.nutrition.NutritionCatalogPackage.*;

import com.onrender.smartnf.health.MealCatalog;
import com.onrender.smartnf.health.MealCatalog.Food;
import java.io.IOException;
import java.io.InputStream;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.zip.ZipException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
public final class NutritionCatalogVersions {
    public static final String ROOT = "static/js/data/food-nutrition/";
    public static final long UPLOAD_LIMIT = 32L * 1024 * 1024;
    private static final String BUILT_IN = "bundled";
    private static final String SEMANTIC = "semantic-lsa.json";
    private static final Logger LOG = LoggerFactory.getLogger(NutritionCatalogVersions.class);
    private final JsonMapper json = JsonMapper.builder().build();
    private final Path root;
    private final String bundledVersion;
    private volatile Current current;

    public record Review(String version, String folder, Map<String, Integer> counts, String manifestDigest,
                         String registeredBy, String registeredAt, boolean published) {}
    public record Event(String time, String actor, String action, String version, String detail) {}
    public record Registry(String selected, List<Review> reviews, List<Event> history) {}
    private record Current(Registry registry, Contents catalog) {}
    public record View(Registry registry, JsonNode manifest) {}

    @Autowired
    public NutritionCatalogVersions(@Value("${SMARTNF_NUTRITION_CATALOG_DIR:${SMARTNF_RUNTIME_ROOT:./data}/health-reference}") String directory)
            throws IOException {
        this(Path.of(directory));
    }

    NutritionCatalogVersions(Path directory) throws IOException {
        root = directory.toAbsolutePath().normalize();
        JsonNode manifest = manifest(new ClassPathResource(ROOT + MANIFEST));
        bundledVersion = manifest == null ? "" : manifest.path("version").asText("");
        Registry registry = readRegistry();
        Contents loaded = BUILT_IN.equals(registry.selected()) ? null
                : verify(find(registry, registry.selected()));
        current = new Current(registry, loaded);
    }

    public JsonNode activeManifest() { return view().manifest(); }

    public View view() {
        var registry = current.registry();
        try {
            return new View(registry, manifest(resource(registry, null, MANIFEST)));
        } catch (IOException e) {
            LOG.warn("Cannot read active nutrition catalog manifest", e);
            return new View(registry, null);
        }
    }

    public String bundledVersion() { return bundledVersion; }
    public Registry registry() { return current.registry(); }

    public Map<String, Food> foods() {
        var active = current.catalog();
        return active == null ? MealCatalog.bundled() : active.foods();
    }

    public Resource goalResource() { return resource(null, GOALS); }

    public Resource resource(String version, String name) {
        return resource(current.registry(), version, name);
    }

    private Resource resource(Registry registry, String version, String name) {
        if (version == null) {
            if ("guide-manifest.json".equals(name)) return new ClassPathResource(ROOT + MANIFEST);
            if (!Set.of(MANIFEST, MEALS, GOALS, SEMANTIC).contains(name)) return null;
            if (BUILT_IN.equals(registry.selected())) return new ClassPathResource(ROOT + name);
            if (SEMANTIC.equals(name)) return null; // A deployed model belongs to the bundled catalogue.
            return new FileSystemResource(folder(find(registry, registry.selected())).resolve(name));
        }
        if (!VERSION.matcher(version).matches() || !(ASSET.matcher(name).matches() || "version.json".equals(name)))
            return null;
        if (bundledVersion.equals(version)) return new ClassPathResource(ROOT + version + "/" + name);
        return registry.reviews().stream().filter(review -> review.published() && review.version().equals(version))
                .findFirst().<Resource>map(review -> new FileSystemResource(folder(review).resolve(version).resolve(name)))
                .orElse(null);
    }

    public synchronized Review register(InputStream stream, long size, String actor) throws IOException {
        Registry registry = current.registry();
        Files.createDirectories(root);
        Path work = Files.createTempDirectory(root, "upload-");
        Path target = null;
        String version = "—";
        try {
            if (size <= 0 || size > UPLOAD_LIMIT) throw new Invalid("32 MiB 이하의 카탈로그 ZIP을 선택하세요.");
            Path archive = work.resolve("upload.zip");
            try (var output = Files.newOutputStream(archive)) {
                if (stream.transferTo(new BoundedUpload(output)) != size) throw new Invalid("업로드 파일 크기 불일치");
            }
            Path unpacked = Files.createDirectory(work.resolve("catalog"));
            extract(archive, unpacked);
            var candidate = inspect(unpacked, goalIds());
            version = candidate.version();
            if (version.equals(bundledVersion) || registry.reviews().stream().anyMatch(r -> r.version().equals(candidate.version())))
                throw new Invalid("이미 배포되었거나 등록한 버전입니다.");
            Files.write(unpacked.resolve(MEALS), candidate.meals());
            Files.write(unpacked.resolve(GOALS), candidate.goals());
            String id = UUID.randomUUID().toString();
            target = root.resolve(id);
            Files.move(unpacked, target, StandardCopyOption.ATOMIC_MOVE);
            String time = Instant.now().toString();
            var review = new Review(version, id, candidate.counts(), candidate.manifestDigest(), actor, time, false);
            var reviews = new ArrayList<>(registry.reviews());
            reviews.addFirst(review);
            commit(new Registry(registry.selected(), List.copyOf(reviews),
                    history(registry, actor, "VALIDATED", version, "파일 무결성·출처별 건수·식품 중복·영양 단위 검증 완료")),
                    current.catalog());
            target = null;
            return review;
        } catch (Invalid | ZipException e) {
            String reason = e instanceof Invalid ? e.getMessage() : "올바른 ZIP 파일인지 확인하세요.";
            commit(new Registry(registry.selected(), registry.reviews(),
                    history(registry, actor, "REJECTED", version, reason)), current.catalog());
            throw new Invalid(reason);
        } finally {
            clean(work);
            if (target != null) clean(target);
        }
    }

    public synchronized void publish(String version, String actor) throws IOException {
        Registry registry = current.registry();
        if (version.equals(registry.selected())) return;
        Review review = find(registry, version);
        Contents verified;
        try {
            verified = verify(review);
        } catch (Invalid | IOException e) {
            commit(new Registry(registry.selected(), registry.reviews(),
                    history(registry, actor, "PUBLISH_FAILED", version, "반영 전 파일 재검증 실패")), current.catalog());
            throw new Invalid("반영 전 파일 재검증에 실패했습니다. 현재 적용 버전을 유지합니다.");
        }
        var reviews = registry.reviews().stream().map(item -> item.equals(review)
                ? new Review(item.version(), item.folder(), item.counts(), item.manifestDigest(),
                item.registeredBy(), item.registeredAt(), true) : item).toList();
        commit(new Registry(version, reviews,
                history(registry, actor, "PUBLISHED", version, "관리자 승인 및 서비스 반영")), verified);
    }

    public synchronized void restoreBundled(String actor) throws IOException {
        Registry registry = current.registry();
        if (BUILT_IN.equals(registry.selected())) return;
        if (bundledVersion.isBlank() || !new ClassPathResource(ROOT + MEALS).exists()
                || !new ClassPathResource(ROOT + GOALS).exists()) throw new Invalid("배포본 자료를 확인할 수 없습니다.");
        commit(new Registry(BUILT_IN, registry.reviews(),
                history(registry, actor, "RESTORED", bundledVersion, "배포본 버전으로 복원")), null);
    }

    private Contents verify(Review review) throws IOException {
        Path folder = folder(review);
        Contents verified = inspect(folder, goalIds());
        if (!verified.version().equals(review.version()) || !verified.manifestDigest().equals(review.manifestDigest())
                || !Arrays.equals(verified.meals(), Files.readAllBytes(folder.resolve(MEALS)))
                || !Arrays.equals(verified.goals(), Files.readAllBytes(folder.resolve(GOALS))))
            throw new Invalid("검증 이후 패키지 내용이 달라졌습니다.");
        return verified;
    }

    private static Review find(Registry registry, String version) {
        return registry.reviews().stream().filter(review -> review.version().equals(version))
                .findFirst().orElseThrow(() -> new Invalid("검증한 버전을 선택하세요."));
    }

    private static List<String> goalIds() throws IOException {
        try (var input = new ClassPathResource(ROOT + GOALS).getInputStream()) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8).lines()
                    .map(line -> line.split("\t", 2)[0]).toList();
        }
    }

    private Path folder(Review review) { return root.resolve(UUID.fromString(review.folder()).toString()); }

    private JsonNode manifest(Resource resource) throws IOException {
        if (!resource.exists()) return null;
        try (var stream = resource.getInputStream()) {
            return parse(stream);
        }
    }

    private Registry readRegistry() throws IOException {
        Path state = root.resolve("state.json");
        if (!Files.exists(state)) return new Registry(BUILT_IN, List.of(), List.of());
        try (var stream = Files.newInputStream(state)) {
            return json.readValue(stream, Registry.class);
        }
    }

    private void commit(Registry updated, Contents catalog) throws IOException {
        Files.createDirectories(root);
        try (var channel = FileChannel.open(root.resolve("write.lock"),
                StandardOpenOption.CREATE, StandardOpenOption.WRITE); var lock = channel.lock()) {
            if (!current.registry().equals(readRegistry())) throw new IOException("Nutrition registry changed by another process");
            Path temp = Files.createTempFile(root, "state-", ".json");
            try {
                Files.write(temp, json.writeValueAsBytes(updated));
                Files.move(temp, root.resolve("state.json"), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                current = new Current(updated, catalog);
            } finally {
                Files.deleteIfExists(temp);
            }
        }
    }

    private static List<Event> history(Registry registry, String actor, String action, String version, String detail) {
        var events = new ArrayList<>(registry.history());
        events.addFirst(new Event(Instant.now().toString(), actor, action, version, detail));
        return List.copyOf(events);
    }

    private static void clean(Path path) {
        try (var paths = Files.walk(path)) {
            for (var entry : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(entry);
        } catch (IOException e) {
            LOG.warn("Cannot remove temporary nutrition catalog files", e);
        }
    }

    private static final class BoundedUpload extends java.io.FilterOutputStream {
        private long written;

        BoundedUpload(java.io.OutputStream output) { super(output); }

        @Override public void write(byte[] bytes, int offset, int count) throws IOException {
            written += count;
            if (written > UPLOAD_LIMIT) throw new Invalid("32 MiB 이하의 카탈로그 ZIP을 선택하세요.");
            out.write(bytes, offset, count);
        }

        @Override public void write(int value) throws IOException {
            if (++written > UPLOAD_LIMIT) throw new Invalid("32 MiB 이하의 카탈로그 ZIP을 선택하세요.");
            out.write(value);
        }
    }
}
