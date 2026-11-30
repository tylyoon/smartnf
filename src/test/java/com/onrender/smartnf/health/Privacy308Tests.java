package com.onrender.smartnf.health;

import com.onrender.smartnf.member.MemberRepository;
import com.onrender.smartnf.privacy.PrivatePayloadCodec;
import com.onrender.smartnf.web.AiNutritionService;
import com.onrender.smartnf.web.SimulatorMealCodec;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import com.onrender.smartnf.member.MemberPrincipal;
import static org.junit.jupiter.api.Assertions.*;

class Privacy308Tests {
    private static String testKey(int value) {
        byte[] bytes=new byte[32];Arrays.fill(bytes,(byte)value);
        return Base64.getEncoder().encodeToString(bytes);
    }
    private final PrivatePayloadCodec codec=new PrivatePayloadCodec("first","first="+testKey(1));
    private final PrivatePayloadCodec rotated=new PrivatePayloadCodec("next","first="+testKey(1)+",next="+testKey(2));
    private JdbcTemplate jdbc;
    private TransactionTemplate tx;
    private long a,b;
    private HealthService health;
    private HealthPrivacyActivity audit;

    @BeforeEach void setup() {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:privacy_"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new ClassPathResource("auth-test-schema.sql"),new ClassPathResource("health-test-schema.sql"),
            new ClassPathResource("db/migration/V26__simulator_plan_snapshots.sql"),
            new ClassPathResource("db/migration/V40__track_saved_plan_criteria_coverage.sql")).execute(ds);
        jdbc=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new JdbcTransactionManager(ds));
        var members=new MemberRepository(jdbc);
        a=members.insertMember("first",Instant.now());b=members.insertMember("other",Instant.now());
        var repository=new HealthRepository(jdbc,codec);
        health=new HealthService(repository);
        audit=new HealthPrivacyActivity(jdbc,repository);
    }

    @Test void cipherUsesFreshNonceAndRejectsWrongRowsTamperingAndMissingKeys() {
        String value=codec.protect("나의 기록","health:1");
        assertNotEquals(value,codec.protect("나의 기록","health:1"));
        assertEquals("나의 기록",rotated.open(value,"health:1"));
        assertTrue(rotated.protect("other","health:1").startsWith("enc:v1:next:"));
        assertEquals(503,assertThrows(HealthException.class,()->rotated.open(value,"health:2")).status());
        int index=value.lastIndexOf(':')+1;
        String changed=value.substring(0,index)+(value.charAt(index)=='A'?"B":"A")+value.substring(index+1);
        assertEquals(503,assertThrows(HealthException.class,()->codec.open(changed,"health:1")).status());
        assertEquals(503,assertThrows(HealthException.class,()->new PrivatePayloadCodec("","").open(value,"health:1")).status());
        assertThrows(IllegalStateException.class,()->new PrivatePayloadCodec("","",true));
        assertThrows(IllegalStateException.class,()->new PrivatePayloadCodec("first","first=invalid"));
    }

    private long agree(HealthService service,long member) {
        return tx.execute(t->service.changeConsent(member,new HealthModels.ConsentRequest(
            HealthService.DOCUMENT_VERSION,"AGREED",service.consent(member).eventId()))).eventId();
    }
    private HealthModels.ProfileRequest request(Long prior,long event,String weight){
        return new HealthModels.ProfileRequest(UUID.randomUUID(),prior,event,false,true,
            Map.of("weight",List.of(weight),"conditions",List.of("고혈압"),"diagnosed_1",List.of("2020-05")));
    }
    private void identity(long member) {
        var subject=new MemberPrincipal(new MemberRepository.LoginMember(member,"test@example.test",
            "{noop}unused","test","ACTIVE",0),List.of(new SimpleGrantedAuthority("ROLE_USER")));
        var auth=new UsernamePasswordAuthenticationToken(subject,null,subject.getAuthorities());
        var model=new ExtendedModelMap();
        var response=new MockHttpServletResponse();
        var controller=new HealthPrivacyActivityController(new CurrentHealthMember(),audit);
        assertEquals("health/privacy-activity",tx.execute(t->controller.page(auth,model,response)));
        assertEquals("no-store",response.getHeader("Cache-Control"));
        assertEquals(tx.execute(t->audit.recent(member)),model.get("privacyEvents"));
    }

    @Test void readsLegacyProfileAndEncryptsNewRecordWithoutDuplicatePlaintext() {
        var legacy=new HealthService(new HealthRepository(jdbc));
        long event=agree(legacy,a);
        var old=tx.execute(t->legacy.save(a,request(null,event,"70")));
        var input=request(old.id(),event,"71");
        var updated=tx.execute(t->health.save(a,input));
        assertEquals(updated,tx.execute(t->health.save(a,input)));
        assertEquals(old,tx.execute(t->health.profile(a,old.id())));
        assertEquals(updated,tx.execute(t->new HealthService(new HealthRepository(jdbc,rotated)).latestProfile(a)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM health_measurements WHERE profile_id=?",Integer.class,updated.id()));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM health_profile_conditions WHERE profile_id=?",Integer.class,updated.id()));
        assertTrue(jdbc.queryForObject("SELECT protected_fields FROM health_profile_versions WHERE id=?",String.class,updated.id()).startsWith("enc:v1:first:"));
        assertEquals(List.of("71"),updated.fields().get("weight"));
        assertEquals(503,assertThrows(HealthException.class,()->tx.execute(t->legacy.latestProfile(a))).status());
    }

    @Test void auditIsOwnerOnlyAndWithdrawalAndAccountErasureHaveDistinctEffects() {
        long event=agree(health,a);agree(health,b);
        var created=tx.execute(t->health.save(a,request(null,event,"71")));
        tx.execute(t->health.profile(a,created.id()));
        assertEquals(404,assertThrows(HealthException.class,()->tx.execute(t->health.profile(b,created.id()))).status());
        assertEquals(List.of("건강정보 조회","건강정보 저장","건강정보 저장 동의"),
            tx.execute(t->audit.recent(a)).stream().map(HealthPrivacyActivity.Event::label).toList());
        assertEquals(List.of("건강정보 저장 동의"),tx.execute(t->audit.recent(b)).stream().map(HealthPrivacyActivity.Event::label).toList());
        identity(a);identity(b);
        tx.execute(t->health.changeConsent(a,new HealthModels.ConsentRequest(HealthService.DOCUMENT_VERSION,"WITHDRAWN",event)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM health_profile_versions WHERE member_id=?",Integer.class,a));
        assertEquals("건강정보 저장 동의 철회",tx.execute(t->audit.recent(a)).getFirst().label());
        tx.executeWithoutResult(t->health.eraseForAccountWithdrawal(a));
        assertTrue(tx.execute(t->audit.recent(a)).isEmpty());
        assertEquals(1,tx.execute(t->audit.recent(b)).size());
    }

    @Test void encryptedConditionsAndPlansCanStillBeDeletedWithoutTheKey() {
        var repository=new HealthRepository(jdbc,codec);
        var conditions=new FoodConditionService(jdbc,repository,codec);
        var preference=new FoodConditionService.Conditions(new FoodConditionService.Allergy("has",List.of("egg"),false),
            List.of("땅콩"),false,false,BigDecimal.valueOf(2000),null);
        tx.execute(t->conditions.save(a,new FoodConditionService.Save(0L,true,preference)));
        assertEquals(preference,tx.execute(t->conditions.read(a)).conditions());
        assertTrue(jdbc.queryForObject("SELECT payload FROM member_food_conditions WHERE member_id=?",String.class,a).startsWith("enc:v1:first:"));
        var withoutKey=new FoodConditionService(jdbc,repository);
        assertEquals(503,assertThrows(HealthException.class,()->tx.execute(t->withoutKey.read(a))).status());
        assertNull(tx.execute(t->withoutKey.delete(a,new FoodConditionService.Delete(1L))).conditions());

        var mealCodec=new SimulatorMealCodec(new AiNutritionService(jdbc,"","test"));
        var plans=new FoodPlanService(jdbc,repository,mealCodec,codec);
        long event=tx.execute(t->plans.changeConsent(a,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,
            "AGREED",plans.consent(a).eventId()))).eventId();
        var day=LocalDate.of(2026,11,25);
        var dish=new SimulatorPlanModels.DishInput("보호 확인 요리",BigDecimal.ONE,
            List.of(new SimulatorPlanModels.IngredientInput("rda_10_4:J0030000009b",BigDecimal.valueOf(100))));
        var plan=new FoodPlanModels.Input("CHOICE","","","",List.of(),"GENERAL",List.of(),
            new SimulatorPlanModels.Input("lunch",List.of(dish)));
        var saved=tx.execute(t->plans.save(a,new FoodPlanModels.Save(UUID.randomUUID(),0L,event,day,List.of(plan))));
        assertEquals(saved,tx.execute(t->plans.day(a,day)));
        assertTrue(jdbc.queryForObject("SELECT snapshot_data FROM food_plan_simulations",String.class).startsWith("enc:v1:first:"));
        var planWithoutKey=new FoodPlanService(jdbc,repository,mealCodec);
        assertEquals(503,assertThrows(HealthException.class,()->tx.execute(t->planWithoutKey.day(a,day))).status());
        assertTrue(tx.execute(t->planWithoutKey.delete(a,new FoodPlanModels.Delete(UUID.randomUUID(),1L,event,day))).plans().isEmpty());
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM food_plan_simulations",Integer.class));
    }
}
