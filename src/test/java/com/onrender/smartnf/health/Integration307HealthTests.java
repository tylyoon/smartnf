package com.onrender.smartnf.health;

import com.onrender.smartnf.member.MemberRepository;
import com.onrender.smartnf.web.AiNutritionService;
import com.onrender.smartnf.web.SimulatorMealCodec;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;

class Integration307HealthTests {
    private JdbcTemplate jdbc;
    private TransactionTemplate tx;
    private FoodPlanService plans;
    private HealthService health;
    private HealthDailyService daily;
    private MealService meals;
    private PeriodFeedbackService feedback;
    private SimulatorMealCodec codec;
    private long first, other;
    private final LocalDate date=LocalDate.of(2026,11,15);

    @BeforeEach void setup() {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:integration_"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new ClassPathResource("auth-test-schema.sql"),new ClassPathResource("health-test-schema.sql"),
            new ClassPathResource("db/migration/V26__simulator_plan_snapshots.sql"),
            new ClassPathResource("db/migration/V40__track_saved_plan_criteria_coverage.sql")).execute(ds);
        jdbc=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new JdbcTransactionManager(ds));
        var repo=new HealthRepository(jdbc);
        health=new HealthService(repo);
        daily=new HealthDailyService(jdbc,repo);
        meals=new MealService(jdbc,repo);
        codec=new SimulatorMealCodec(new AiNutritionService(jdbc,"","test"));
        plans=new FoodPlanService(jdbc,repo,codec);
        feedback=new PeriodFeedbackService(health,daily,meals,plans);
        var members=new MemberRepository(jdbc);
        first=members.insertMember("first",Instant.now());
        other=members.insertMember("other",Instant.now());
    }

    private long agreePlan(long id) {
        return tx.execute(t->plans.changeConsent(id,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,
            "AGREED",plans.consent(id).eventId()))).eventId();
    }

    private long agreeHealth(long id) {
        return tx.execute(t->health.changeConsent(id,new HealthModels.ConsentRequest(HealthService.DOCUMENT_VERSION,
            "AGREED",health.consent(id).eventId()))).eventId();
    }

    private static MealPlanCriteria criteria(String energy,String notice) {
        return new MealPlanCriteria(MealPlanCriteria.VERSION,notice,true,false,true,false,new BigDecimal(energy),
            BigDecimal.valueOf(1800),"personal",Map.of("protein",BigDecimal.valueOf(95)),List.of("땅콩","된장"),"30-49","female");
    }

    private FoodPlanModels.Input plan(MealPlanCriteria criteria) {
        var ingredient=new SimulatorPlanModels.IngredientInput("rda_10_4:J0030000009b",BigDecimal.valueOf(250));
        var simulation=new SimulatorPlanModels.Input("lunch",
            List.of(new SimulatorPlanModels.DishInput("달걀찜",new BigDecimal("2.5"),List.of(ingredient))),criteria);
        return new FoodPlanModels.Input("CHOICE","","","두 사람의 식단",List.of(),"GENERAL",List.of(),simulation);
    }

    @Test void storesCriteriaAndEvidenceKeepsOldSnapshotsAndRejectsChangedRetries() {
        long event=agreePlan(first);
        var criteria=criteria("2000",MealPlanCriteria.SAVE_NOTICE);
        var request=new FoodPlanModels.Save(UUID.randomUUID(),0L,event,date,List.of(plan(criteria)));
        var saved=tx.execute(t->plans.save(first,request));
        var snapshot=saved.plans().getFirst().simulation();
        assertEquals(0,new BigDecimal("2000").compareTo(snapshot.input().criteria().energy()));
        assertEquals(List.of("땅콩","된장"),snapshot.input().criteria().excluded());
        assertEquals(List.of("KDRI2025","KDCA-BP"),snapshot.criteriaEvidence().stream().map(MealPlanCriteria.Evidence::id).toList());
        assertFalse(health.consent(first).agreed());
        assertEquals(saved,tx.execute(t->plans.save(first,request)));
        var changed=new FoodPlanModels.Save(request.requestId(),0L,event,date,List.of(plan(criteria("1800",MealPlanCriteria.SAVE_NOTICE))));
        assertEquals(409,assertThrows(HealthException.class,()->tx.execute(t->plans.save(first,changed))).status());

        var later=new FoodPlanModels.Save(UUID.randomUUID(),0L,event,date.plusDays(1),
            List.of(plan(criteria("1800",MealPlanCriteria.SAVE_NOTICE))));
        tx.execute(t->plans.save(first,later));
        assertEquals(saved,tx.execute(t->plans.day(first,date)));
        assertEquals(2,feedback.summarize(first,date,date.plusDays(1)).plansWithCriteria());
        agreePlan(other);
        assertTrue(plans.day(other,date).plans().isEmpty());
        assertEquals(0,feedback.summarize(other,date,date.plusDays(1)).plansWithCriteria());

        tx.execute(t->plans.changeConsent(first,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,"WITHDRAWN",event)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM food_plan_simulations",Integer.class));
        agreePlan(first);
        assertTrue(plans.day(first,date).plans().isEmpty());
        assertEquals(409,assertThrows(HealthException.class,()->tx.execute(t->plans.save(first,request))).status());
    }

    @Test void legacyStoredJsonLacksCriteriaAndIsNotInferred() {
        long event=agreePlan(first);
        var save=new FoodPlanModels.Save(UUID.randomUUID(),0L,event,date,List.of(plan(null)));
        tx.execute(t->plans.save(first,save));
        String raw=jdbc.queryForObject("SELECT snapshot_data FROM food_plan_simulations",String.class)
            .replace(",\"criteria\":null","").replace(",\"criteriaEvidence\":null","");
        jdbc.update("UPDATE food_plan_simulations SET snapshot_data=?",raw);
        assertNull(plans.day(first,date).plans().getFirst().simulation().input().criteria());
        assertNull(codec.decode(raw).criteriaEvidence());
        var summary=feedback.summarize(first,date,date);
        assertEquals(1,summary.simulatedMeals());
        assertEquals(0,summary.plansWithCriteria());
        assertNull(summary.weight());
    }

    @Test void feedingEvidenceDoesNotAcceptArbitraryNoticeOrNumericGoal() {
        long event=agreePlan(first);
        for (var value : List.of(criteria("400","forged"),criteria("900000",MealPlanCriteria.SAVE_NOTICE))) {
            var save=new FoodPlanModels.Save(UUID.randomUUID(),0L,event,date,List.of(plan(value)));
            assertEquals(400,assertThrows(HealthException.class,()->tx.execute(t->plans.save(first,save))).status());
        }
        assertTrue(plans.day(first,date).plans().isEmpty());
    }

    @Test void periodCoverageSeparatesActualMealAndConsentsAndComparesOnlyTwoRecordedWeights() {
        long event=agreeHealth(first);
        tx.execute(t->meals.save(first,new MealModels.Save(UUID.randomUUID(),0L,event,date,
            List.of(new MealModels.Input("lunch","내가 실제 먹은 음식","","",List.of("rda_10_4:J0030000009b"),true)))));
        saveWeight(event,date,"72.5");
        assertNull(feedback.summarize(first,date,date.plusDays(3)).weight());
        saveWeight(event,date.plusDays(3),"71.0");

        var summary=feedback.summarize(first,date,date.plusDays(3));
        assertFalse(summary.planAgreed());
        assertEquals(2,summary.dailyDays());
        assertEquals(1,summary.mealDays());
        assertEquals(1,summary.referencedMeals());
        assertEquals(0,new BigDecimal("-1.5").compareTo(summary.weight().change()));
        var hidden=feedback.summarize(other,date,date.plusDays(3));
        assertFalse(hidden.healthAgreed());
        assertEquals(0,hidden.dailyDays());

        tx.execute(t->health.changeConsent(first,new HealthModels.ConsentRequest(HealthService.DOCUMENT_VERSION,"WITHDRAWN",event)));
        assertEquals(0,feedback.summarize(first,date,date.plusDays(3)).mealDays());
    }

    private void saveWeight(long event,LocalDate day,String amount) {
        tx.execute(t->daily.save(first,new HealthDailyModels.Save(UUID.randomUUID(),0L,event,day,
            new HealthDailyModels.Input(new BigDecimal(amount),null,null,"UNKNOWN","UNKNOWN","UNKNOWN","",List.of()))));
    }
}
