package com.onrender.smartnf.health;

import com.onrender.smartnf.privacy.PrivatePayloadCodec;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.json.JsonMapper;

@RestController
@RequestMapping("/api/me/health/renal-food")
@Transactional
public class RenalFoodPreferences {
    static final String VERSION = "renal-food-20261204";
    public record Input(DietClinicalPolicy.Stage stage, DietClinicalPolicy.Condition dialysis,
                        DietClinicalPolicy.Condition clinicianReviewed, DietClinicalPolicy.Condition nutritionRisk,
                        DietClinicalPolicy.Condition sodiumWasting, BigDecimal weightKg) {}
    public record Save(Long revision, String consentVersion, boolean agreed, Input conditions) {
        @Override public String toString() { return "RenalFoodPreferences.Save"; }
    }
    public record Withdraw(Long revision) {}
    public record State(long revision, String version, Instant consentAt, Input conditions,
                        List<DietClinicalPolicy.Criterion> references) {
        @Override public String toString() { return "RenalFoodPreferences.State"; }
    }

    private final CurrentHealthMember current;
    private final HealthRepository accounts;
    private final JdbcTemplate jdbc;
    private final PrivatePayloadCodec codec;
    private final JsonMapper json = JsonMapper.builder().build();

    public RenalFoodPreferences(CurrentHealthMember current, HealthRepository accounts, JdbcTemplate jdbc, PrivatePayloadCodec codec) {
        this.current=current;
        this.accounts=accounts;
        this.jdbc=jdbc;
        this.codec=codec;
    }

    @GetMapping
    public ResponseEntity<State> get(Authentication auth) {
        long member=current.id(auth);
        accounts.lockMember(member);
        return response(read(member));
    }

    @PostMapping
    public ResponseEntity<State> save(Authentication auth, @RequestBody Save request) {
        long member=current.id(auth);
        accounts.lockMember(member);
        if (!accounts.consent(member).agreed()) throw new HealthException(403,"MyPage 건강정보 저장 동의가 필요합니다.");
        if (request == null || request.revision() == null || !request.agreed() || !VERSION.equals(request.consentVersion()))
            throw HealthException.invalid();
        Input input=request.conditions();
        if (input == null || input.stage() == null || input.dialysis() == null || input.clinicianReviewed() == null
                || input.nutritionRisk() == null || input.sodiumWasting() == null
                || input.weightKg() != null && (input.weightKg().compareTo(BigDecimal.ONE)<0
                || input.weightKg().compareTo(BigDecimal.valueOf(400))>0 || input.weightKg().scale()>2))
            throw HealthException.invalid();
        if (!codec.enabled()) throw new HealthException(503,"신장질환 조건 암호화 설정이 없어 저장할 수 없습니다. 입력은 유지됩니다.");
        long before=revision(member);
        if (before!=request.revision()) throw HealthException.conflict();
        String payload=codec.protect(json.writeValueAsString(input),identity(member,before+1));
        if (before==0)
            jdbc.update("INSERT INTO renal_food_preferences(member_id,revision,consent_version,consent_at,payload) VALUES (?,1,?,CURRENT_TIMESTAMP,?)",member,VERSION,payload);
        else
            jdbc.update("UPDATE renal_food_preferences SET revision=revision+1, consent_version=?, consent_at=CURRENT_TIMESTAMP, payload=? WHERE member_id=?",VERSION,payload,member);
        return response(read(member));
    }

    @PostMapping("/withdraw")
    public ResponseEntity<State> withdraw(Authentication auth, @RequestBody Withdraw request) {
        long member=current.id(auth);
        accounts.lockMember(member);
        long revision=revision(member);
        if (request == null || request.revision()==null || request.revision()!=revision) throw HealthException.conflict();
        if (revision!=0) erase(jdbc,member);
        return response(read(member));
    }

    static void erase(JdbcTemplate jdbc,long member) {
        jdbc.update("UPDATE renal_food_preferences SET payload=NULL, revision=revision+1 WHERE member_id=? AND payload IS NOT NULL",member);
    }

    private long revision(long member) {
        return jdbc.queryForList("SELECT revision FROM renal_food_preferences WHERE member_id=?",Long.class,member)
                .stream().findFirst().orElse(0L);
    }

    private State read(long member) {
        if (!accounts.consent(member).agreed()) return new State(revision(member),VERSION,null,null,List.of());
        return jdbc.query("SELECT revision,consent_version,consent_at,payload FROM renal_food_preferences WHERE member_id=?", (row,index)->{
            long revision=row.getLong(1);
            String payload=row.getString(4);
            if (payload==null || !VERSION.equals(row.getString(2))) return new State(revision,VERSION,null,null,List.of());
            if (!codec.isProtected(payload)) throw PrivatePayloadCodec.unavailable();
            Input value=json.readValue(codec.open(payload,identity(member,revision)),Input.class);
            var example=new DietClinicalPolicy.RenalExample(value.stage(),value.dialysis(),value.clinicianReviewed(),
                    value.nutritionRisk(),value.sodiumWasting(),value.weightKg());
            return new State(revision,VERSION,row.getTimestamp(3).toInstant(),value,DietClinicalPolicy.references(example));
        },member).stream().findFirst().orElse(new State(0,VERSION,null,null,List.of()));
    }

    private static String identity(long member,long revision) { return "renal-food:"+member+":"+revision; }

    private static ResponseEntity<State> response(State state) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(state);
    }
}
