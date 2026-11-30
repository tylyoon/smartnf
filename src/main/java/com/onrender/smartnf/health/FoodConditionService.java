package com.onrender.smartnf.health;

import com.onrender.smartnf.privacy.PrivatePayloadCodec;
import org.springframework.beans.factory.annotation.Autowired;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/** Explicitly saved conditions, isolated by member and guarded by an optimistic revision. */
@Service
@Transactional
public class FoodConditionService {
    public record Allergy(String mode, List<String> allergens, boolean other) {}
    public record Conditions(Allergy allergy, List<String> excluded, boolean lowerSodium, boolean fiber,
                             BigDecimal energy, BigDecimal sodium) {}
    public record State(long revision, Conditions conditions) {}
    public record Save(Long expectedRevision, boolean confirmed, Conditions conditions) {}
    public record Delete(Long expectedRevision) {}
    public static final Map<String,List<String>> ALLERGEN_NAMES = Map.ofEntries(
        Map.entry("egg",List.of("달걀","계란","메추리알","오리알")),
        Map.entry("milk",List.of("우유","유제품","치즈","버터","크림")),
        Map.entry("buckwheat",List.of("메밀")),Map.entry("peanut",List.of("땅콩")),
        Map.entry("soy",List.of("대두","콩","두부","간장","된장")),
        Map.entry("wheat",List.of("밀","밀가루","빵","면")),
        Map.entry("mackerel",List.of("고등어")),Map.entry("crab",List.of("게","꽃게","대게","게살","게장","게맛살")),
        Map.entry("shrimp",List.of("새우")),Map.entry("pork",List.of("돼지고기","삼겹살","돈육")),
        Map.entry("peach",List.of("복숭아")),Map.entry("tomato",List.of("토마토","케첩")),
        Map.entry("sulfite",List.of("아황산류")),Map.entry("walnut",List.of("호두")),
        Map.entry("chicken",List.of("닭고기","닭")),Map.entry("beef",List.of("쇠고기","소고기","우육")),
        Map.entry("squid",List.of("오징어")),Map.entry("shellfish",List.of("조개","굴","굴소스","전복","홍합","바지락")),
        Map.entry("pinenut",List.of("잣")));
    private final JdbcTemplate jdbc;
    private final HealthRepository members;
    private final JsonMapper json = JsonMapper.builder().build();

    private final PrivatePayloadCodec protection;

    public FoodConditionService(JdbcTemplate jdbc, HealthRepository members) {
        this(jdbc,members,new PrivatePayloadCodec("",""));
    }

    @Autowired
    public FoodConditionService(JdbcTemplate jdbc, HealthRepository members, PrivatePayloadCodec protection) {
        this.jdbc = jdbc;
        this.members = members;
        this.protection = protection;
    }

    private String identity(long member,long revision){return "food-conditions:"+member+":"+revision;}

    public State read(long member) {
        members.lockMember(member);
        return jdbc.query("SELECT revision,payload FROM member_food_conditions WHERE member_id=?",
            (row,index) -> new State(row.getLong(1), row.getString(2) == null ? null :
                json.readValue(protection.open(row.getString(2),identity(member,row.getLong(1))), Conditions.class)), member)
            .stream().findFirst().orElse(new State(0, null));
    }

    public State save(long member, Save request) {
        State old = read(member);
        if (request == null || !request.confirmed() || request.expectedRevision() == null) throw HealthException.invalid();
        Conditions value = validate(request.conditions());
        if (request.expectedRevision() != old.revision()) throw HealthException.conflict();
        String payload = protection.protect(json.writeValueAsString(value),identity(member,old.revision()+1));
        if (old.revision() == 0) {
            jdbc.update("INSERT INTO member_food_conditions(member_id,revision,payload) VALUES (?,1,?)",member,payload);
        } else {
            jdbc.update("UPDATE member_food_conditions SET revision=revision+1,payload=?,updated_at=CURRENT_TIMESTAMP WHERE member_id=?",payload,member);
        }
        return read(member);
    }

    public State delete(long member, Delete request) {
        members.lockMember(member);
        long revision = jdbc.queryForList("SELECT revision FROM member_food_conditions WHERE member_id=?",
            Long.class,member).stream().findFirst().orElse(0L);
        if (request == null || request.expectedRevision() == null || request.expectedRevision() != revision)
            throw HealthException.conflict();
        // Retain a value-free revision so stale tabs cannot recreate erased conditions.
        if (revision == 0)
            jdbc.update("INSERT INTO member_food_conditions(member_id,revision,payload) VALUES (?,1,NULL)",member);
        else erase(jdbc,member);
        return new State(revision+1,null);
    }

    static void erase(JdbcTemplate jdbc, long member) {
        jdbc.update("UPDATE member_food_conditions SET payload=NULL,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE member_id=?",member);
    }

    public static Conditions validate(Conditions input) {
        if (input == null || input.allergy() == null || input.excluded() == null) throw HealthException.invalid();
        Allergy allergy = input.allergy();
        if (!Set.of("unset","none","has","review").contains(Objects.toString(allergy.mode(),"")) ||
            allergy.allergens() == null || allergy.allergens().size() > 19 ||
            allergy.allergens().stream().anyMatch(code -> code == null || !ALLERGEN_NAMES.containsKey(code))) throw HealthException.invalid();
        if ((allergy.mode().equals("none") || allergy.mode().equals("unset")) &&
            (!allergy.allergens().isEmpty() || allergy.other())) throw HealthException.invalid();
        if (allergy.mode().equals("has") && allergy.allergens().isEmpty() && !allergy.other()) throw HealthException.invalid();
        if (input.excluded().size()>30) throw HealthException.invalid();
        var excluded = new LinkedHashSet<String>();
        for (String item : input.excluded()) {
            if (item == null || item.isBlank() || item.length()>40 || item.chars().anyMatch(Character::isISOControl)) throw HealthException.invalid();
            excluded.add(item.strip());
        }
        bound(input.energy(),500,6000);
        bound(input.sodium(),100,10000);
        return new Conditions(new Allergy(allergy.mode(),allergy.allergens().stream().distinct().sorted().toList(),allergy.other()),
            List.copyOf(excluded),input.lowerSodium(),input.fiber(),input.energy(),input.sodium());
    }

    private static void bound(BigDecimal value, int min, int max) {
        if (value != null && (value.scale()>3 || value.compareTo(BigDecimal.valueOf(min))<0 ||
            value.compareTo(BigDecimal.valueOf(max))>0)) throw HealthException.invalid();
    }

    public static List<String> exclusions(Conditions input) {
        var excluded = new LinkedHashSet<>(input.excluded());
        for (String code : input.allergy().allergens()) excluded.addAll(ALLERGEN_NAMES.get(code));
        return List.copyOf(excluded);
    }
}
