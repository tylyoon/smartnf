package com.onrender.smartnf.health;

import static com.onrender.smartnf.health.DietRequirements.*;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DietRequirementService {
    private final JdbcTemplate jdbc;
    private final FoodPlanService plans;
    private final FoodConditionService foodConditions;

    public DietRequirementService(JdbcTemplate jdbc, FoodPlanService plans, FoodConditionService foodConditions) {
        this.jdbc = jdbc;
        this.plans = plans;
        this.foodConditions = foodConditions;
    }

    @Transactional(readOnly = true)
    public List<Preference> generationPreferences(long member, Reference reference, Target target, boolean applyExistingSafety) {
        if (reference.id() == null || reference.version() == null) throw HealthException.invalid();
        Version version = get(member, reference.id(), reference.version());
        if (!version.targets().contains(target)) throw HealthException.invalid();
        var state = foodConditions.read(member);
        if (state.conditions() != null && !applyExistingSafety)
            throw new HealthException(409, "저장된 식사 조건이 있습니다. 기존 개인조건 적용을 확인해 주세요.");
        return version.preferences();
    }

    @Transactional
    public Version confirm(long member, Confirm command) {
        if (command.requestKey() == null || (command.id() == null) != (command.expectedVersion() == null)
                || command.expectedVersion() != null && command.expectedVersion() < 1) throw HealthException.invalid();
        var preferences = checked(command.preferences());
        var targets = checked(command.targets());
        if (preferences.contains(Preference.lunch) && preferences.contains(Preference.dinner)) throw HealthException.invalid();
        lock(member);
        var receipt = jdbc.query("SELECT * FROM diet_requirement_versions WHERE member_id=? AND request_key=?",
                this::version, member, command.requestKey().toString()).stream().findFirst();
        if (receipt.isPresent()) {
            Version prior = receipt.get();
            int expected = command.expectedVersion() == null ? 1 : command.expectedVersion() + 1;
            if (prior.version() != expected || command.id() != null && !prior.id().equals(command.id())
                    || !prior.preferences().equals(preferences) || !prior.targets().equals(targets)) throw HealthException.conflict();
            return prior;
        }
        UUID id = command.id() == null ? UUID.randomUUID() : command.id();
        int next = 1;
        if (command.id() != null) {
            Version latest = jdbc.query("""
                    SELECT * FROM diet_requirement_versions WHERE member_id=? AND requirement_id=? ORDER BY version_no DESC LIMIT 1
                    """, this::version, member, id.toString()).stream().findFirst().orElseThrow(DietRequirementService::missing);
            if (latest.version() != command.expectedVersion()) throw HealthException.conflict();
            next = Math.incrementExact(latest.version());
        }
        jdbc.update("""
                INSERT INTO diet_requirement_versions
                    (member_id,requirement_id,version_no,request_key,preference_codes,target_codes)
                VALUES (?,?,?,?,?,?)
                """, member, id.toString(), next, command.requestKey().toString(), encode(preferences), encode(targets));
        return new Version(id, next, preferences, targets);
    }

    @Transactional
    public Consultation saveConsultation(long member, Confirm request) {
        if(request==null)throw HealthException.invalid();
        var saved=confirm(member,new Confirm(request.requestKey(),request.id(),request.expectedVersion(),
                request.preferences(),List.of(Target.recipe,Target.meal)));
        var date=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        var problems=com.onrender.smartnf.web.DietDialogue.consultationProblems(saved.preferences());
        var goals=com.onrender.smartnf.web.DietDialogue.consultationGoals(saved.preferences());
        jdbc.update("""
                UPDATE diet_requirement_versions SET consultation_date=?,consultation_problem=?,consultation_goal=?
                WHERE member_id=? AND requirement_id=? AND version_no=? AND consultation_date IS NULL
                """,date,String.join("\n",problems),String.join("\n",goals),member,saved.id().toString(),saved.version());
        return consultation(member,saved.id(),saved.version());
    }

    @Transactional(readOnly = true)
    public List<Consultation> consultations(long member, java.time.LocalDate date) {
        if(date==null)date=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        return jdbc.query("""
                SELECT * FROM diet_requirement_versions WHERE member_id=? AND consultation_date=?
                ORDER BY created_at DESC, requirement_id, version_no DESC
                """,this::consultationRow,member,date);
    }

    @Transactional(readOnly = true)
    public Consultation consultation(long member, UUID id, int number) {
        return jdbc.query("""
                SELECT * FROM diet_requirement_versions WHERE member_id=? AND requirement_id=? AND version_no=? AND consultation_date IS NOT NULL
                """,this::consultationRow,member,id.toString(),number).stream().findFirst().orElseThrow(DietRequirementService::missing);
    }

    @Transactional(readOnly = true)
    public List<ConsultationCount> consultationCounts(long member, java.time.LocalDate from, java.time.LocalDate to) {
        long span = java.time.temporal.ChronoUnit.DAYS.between(from, to);
        if (span < 0 || span > 41) throw HealthException.invalid();
        return jdbc.query("""
                SELECT consultation_date, COUNT(DISTINCT requirement_id)
                FROM diet_requirement_versions WHERE member_id=? AND consultation_date BETWEEN ? AND ?
                GROUP BY consultation_date ORDER BY consultation_date
                """, (row, index) -> new ConsultationCount(row.getDate(1).toLocalDate(), row.getLong(2)),
                member, from, to);
    }

    private Consultation consultationRow(ResultSet row,int index) throws SQLException {
        return new Consultation(version(row,index),row.getDate("consultation_date").toLocalDate(),
                row.getObject("created_at", java.time.LocalDateTime.class),
                row.getString("consultation_problem").lines().toList(),row.getString("consultation_goal").lines().toList());
    }

    @Transactional(readOnly = true)
    public List<Version> history(long member) {
        return jdbc.query("""
                SELECT * FROM diet_requirement_versions WHERE member_id=?
                ORDER BY created_at DESC, requirement_id, version_no DESC LIMIT 100
                """, this::version, member);
    }

    @Transactional(readOnly = true)
    public List<Available> available(long member, Source type) {
        if (type == Source.plan && !plans.consent(member).agreed()) return List.of();
        String sql = switch (type) {
            case recipe -> """
                    SELECT recipe_number,content_revision,recipe_number FROM my_recipes
                    WHERE member_id=? ORDER BY recipe_number DESC LIMIT 50
                    """;
            case plan -> """
                    SELECT d.id,d.revision,d.plan_date FROM food_plan_days d WHERE d.member_id=? AND d.deleted=FALSE
                    AND EXISTS (SELECT 1 FROM food_plan_simulations s WHERE s.day_id=d.id) ORDER BY d.plan_date DESC LIMIT 50
                    """;
            case shopping -> """
                    SELECT id,revision,shopping_date FROM shopping_lists
                    WHERE member_id=? AND deleted=FALSE ORDER BY shopping_date DESC LIMIT 50
                    """;
        };
        return jdbc.query(sql, (r, n) -> new Available(type, r.getString(1), r.getLong(2), r.getString(3)), member);
    }

    @Transactional(readOnly = true)
    public Track track(long member, UUID id, int version) {
        Version requirement = get(member, id, version);
        List<Link> links = jdbc.query("""
                SELECT source_type,source_id,source_revision FROM diet_requirement_links
                WHERE member_id=? AND requirement_id=? AND version_no=? ORDER BY source_type,source_id,source_revision
                """, (r, n) -> new Link(Source.valueOf(r.getString(1)), r.getString(2), r.getLong(3), ""), member, id.toString(), version);
        return new Track(requirement, links.stream().map(link -> {
            Long latest = revision(member, link.type(), link.id());
            return new Link(link.type(), link.id(), link.revision(),
                    latest == null ? "unavailable" : latest == link.revision() ? "current" : "changed");
        }).toList());
    }

    @Transactional
    public Track attach(long member, UUID id, int version, Attach command) {
        if (command.type() == null || command.revision() == null || command.revision() < 1) throw HealthException.invalid();
        lock(member);
        get(member, id, version);
        String source = normalized(command.type(), command.id());
        Long latest = revision(member, command.type(), source);
        if (latest == null) throw missing();
        if (!latest.equals(command.revision())) throw HealthException.conflict();
        if (jdbc.queryForObject("""
                SELECT COUNT(*) FROM diet_requirement_links WHERE member_id=? AND requirement_id=? AND version_no=?
                AND source_type=? AND source_id=? AND source_revision=?
                """, Integer.class, member, id.toString(), version, command.type().name(), source, latest) == 0) {
            jdbc.update("""
                    INSERT INTO diet_requirement_links (member_id,requirement_id,version_no,source_type,source_id,source_revision)
                    VALUES (?,?,?,?,?,?)
                    """, member, id.toString(), version, command.type().name(), source, latest);
        }
        return track(member, id, version);
    }

    @Transactional(readOnly = true)
    public Resolved resolve(long member, Resolve command) {
        if (command.target() == null || (command.requirementId() == null) != (command.version() == null)) throw HealthException.invalid();
        Version requirement = command.requirementId() == null ? null : get(member, command.requirementId(), command.version());
        if (requirement != null && !requirement.targets().contains(command.target())) throw HealthException.invalid();
        var selections = command.choices() == null ? List.<SavedChoice>of() : command.choices();
        var direct = command.directFoodIds() == null ? List.<String>of() : command.directFoodIds();
        if (selections.size() + direct.size() > 30 || requirement == null && selections.isEmpty() && direct.isEmpty()) throw HealthException.invalid();
        var inputs = new LinkedHashMap<String, InputFood>();
        var days = new LinkedHashMap<java.time.LocalDate, FoodPlanModels.Day>();
        for (SavedChoice selection : selections) {
            if (selection == null || selection.date() == null || selection.scope() == null || selection.revision() == null
                    || selection.originalVersion() == null) throw HealthException.invalid();
            FoodPlanModels.Day day = days.computeIfAbsent(selection.date(), date -> plans.day(member, date));
            if (day.revision() != selection.revision()) throw HealthException.conflict();
            var food = day.plans().stream().filter(plan -> "CHOICE".equals(plan.type()) && selection.scope().name().equals(plan.scope()))
                    .flatMap(plan -> plan.items().stream()).filter(item -> item.foodId().equals(selection.foodId()))
                    .findFirst().orElseThrow(DietRequirementService::missing);
            if (!selection.originalVersion().equals(food.version())) throw HealthException.conflict();
            add(inputs, new InputFood(food.foodId(), List.of(selection.scope().name()), food.name(), food.kind(),
                    food.basis(), food.source(), food.version()));
        }
        for (String id : direct) {
            if (id == null || !id.matches("(rda_10_4|mfds_dishes):[A-Za-z0-9_-]{1,80}")) throw HealthException.invalid();
            var food = FoodPlanCatalog.food(id);
            add(inputs, new InputFood(id, List.of("DIRECT"), food.name(), food.kind(), food.basis(), food.source(), food.version()));
        }
        return new Resolved(requirement, List.copyOf(inputs.values()), "PREVIEW_ONLY");
    }

    private void add(LinkedHashMap<String, InputFood> inputs, InputFood food) {
        InputFood existing = inputs.get(food.id());
        if (existing == null) { inputs.put(food.id(), food); return; }
        if (!existing.version().equals(food.version()) || !existing.basis().equals(food.basis())) throw HealthException.conflict();
        var scopes = new LinkedHashSet<>(existing.sources());
        scopes.addAll(food.sources());
        inputs.put(food.id(), new InputFood(food.id(), List.copyOf(scopes), food.name(), food.kind(),
                food.basis(), food.provenance(), food.version()));
    }

    private Long revision(long member, Source type, String source) {
        String sql = switch (type) {
            case recipe -> "SELECT content_revision FROM my_recipes WHERE member_id=? AND recipe_number=?";
            case plan -> """
                    SELECT d.revision FROM food_plan_days d WHERE d.member_id=? AND d.id=? AND d.deleted=FALSE
                      AND EXISTS (SELECT 1 FROM food_plan_simulations s WHERE s.day_id=d.id)
                    """;
            case shopping -> "SELECT revision FROM shopping_lists WHERE member_id=? AND id=? AND deleted=FALSE";
        };
        if (type == Source.plan && !plans.consent(member).agreed()) return null;
        Object identifier = type == Source.shopping ? source : Long.valueOf(source);
        return jdbc.query(sql, (r, n) -> r.getLong(1), member, identifier).stream().findFirst().orElse(null);
    }

    private String normalized(Source type, String id) {
        if (id == null) throw HealthException.invalid();
        try {
            if (type == Source.shopping) {
                String uuid = UUID.fromString(id).toString();
                if (!uuid.equalsIgnoreCase(id)) throw HealthException.invalid();
                return uuid;
            }
            long number = Long.parseLong(id);
            if (number < 1) throw HealthException.invalid();
            return Long.toString(number);
        } catch (IllegalArgumentException invalid) {
            throw HealthException.invalid();
        }
    }

    private Version get(long member, UUID id, int number) {
        if (id == null || number < 1) throw HealthException.invalid();
        return jdbc.query("SELECT * FROM diet_requirement_versions WHERE member_id=? AND requirement_id=? AND version_no=?",
                this::version, member, id.toString(), number).stream().findFirst().orElseThrow(DietRequirementService::missing);
    }

    private Version version(ResultSet row, int index) throws SQLException {
        return new Version(UUID.fromString(row.getString("requirement_id")), row.getInt("version_no"),
                decode(row.getString("preference_codes"), Preference.class), decode(row.getString("target_codes"), Target.class));
    }

    private void lock(long member) {
        if (jdbc.query("SELECT id FROM members WHERE id=? FOR UPDATE", (r, n) -> r.getLong(1), member).isEmpty()) throw missing();
    }

    private static HealthException missing() { return new HealthException(404, "연결할 저장 기록을 찾을 수 없습니다."); }

    private static <T extends Enum<T>> List<T> checked(List<T> values) {
        if (values == null || values.isEmpty() || values.stream().anyMatch(java.util.Objects::isNull) || values.size() > values.getFirst().getDeclaringClass().getEnumConstants().length
                || new LinkedHashSet<>(values).size() != values.size()) throw HealthException.invalid();
        return values.stream().sorted().toList();
    }

    private static String encode(List<? extends Enum<?>> values) {
        return values.stream().map(Enum::name).collect(Collectors.joining(","));
    }

    private static <T extends Enum<T>> List<T> decode(String value, Class<T> type) {
        return Arrays.stream(value.split(",")).map(name -> Enum.valueOf(type, name)).toList();
    }
}
