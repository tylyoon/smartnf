package com.onrender.smartnf.web;

import com.onrender.smartnf.health.*;
import com.onrender.smartnf.member.MemberRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.net.http.*;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

class FoodCondition305Tests {
    JdbcTemplate jdbc;
    FoodConditionService service;
    TransactionTemplate tx;
    long a,b;
    HealthRepository repository;

    @BeforeEach void setup(){
        var ds=new DriverManagerDataSource("jdbc:h2:mem:conditions_"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new ClassPathResource("auth-test-schema.sql"),new ClassPathResource("health-test-schema.sql")).execute(ds);
        jdbc=new JdbcTemplate(ds);
        repository=new HealthRepository(jdbc);
        service=new FoodConditionService(jdbc,repository);
        tx=new TransactionTemplate(new JdbcTransactionManager(ds));
        var members=new MemberRepository(jdbc);
        a=members.insertMember("A",Instant.now());b=members.insertMember("B",Instant.now());
    }

    FoodConditionService.Conditions conditions(String mode,List<String> allergens){
        return new FoodConditionService.Conditions(new FoodConditionService.Allergy(mode,allergens,false),
            List.of("땅콩"),true,true,new BigDecimal("2000"),new BigDecimal("1800"));
    }
    FoodConditionService.State save(long member,long revision,FoodConditionService.Conditions value){
        return tx.execute(s->service.save(member,new FoodConditionService.Save(revision,true,value)));
    }
    FoodConditionService.State read(long member){return tx.execute(s->service.read(member));}
    void status(int expected,Runnable run){assertEquals(expected,assertThrows(HealthException.class,run::run).status());}

    @Test void persistedConditionsAreScopedAndUnsetIsDistinctFromNone(){
        assertNull(read(a).conditions());
        var first=save(a,0,conditions("unset",List.of()));
        assertEquals("unset",first.conditions().allergy().mode());
        assertNull(read(b).conditions());
        save(a,1,conditions("none",List.of()));
        assertEquals("none",read(a).conditions().allergy().mode());
        assertEquals(new BigDecimal("2000"),read(a).conditions().energy());
        assertEquals(List.of("땅콩"),read(a).conditions().excluded());
    }

    @Test void validationAndExplicitSaveProtectExistingState(){
        status(400,()->save(a,0,conditions("has",List.of("unsupported"))));
        status(400,()->save(a,0,conditions("has",Arrays.asList((String)null))));
        status(400,()->save(a,0,conditions("none",List.of("egg"))));
        status(400,()->tx.execute(s->service.save(a,new FoodConditionService.Save(0L,false,conditions("none",List.of())))));
        assertNull(read(a).conditions());
        var good=save(a,0,conditions("has",List.of("egg")));
        status(409,()->save(a,0,conditions("none",List.of())));
        assertEquals(good,read(a));
    }

    @Test void controllerRequiresMemberAndReturnsOnlyOwnedStateWithoutCaching(){
        var controller=new FoodConditionController(new CurrentHealthMember(),service);
        status(401,()->controller.read(null));
        save(a,0,conditions("has",List.of("egg")));
        var response=tx.execute(s->controller.read(SmartRecipeAssistantTests.auth(b,"USER")));
        assertNull(response.getBody().conditions());
        assertEquals("no-store",response.getHeaders().getCacheControl());
    }

    @Test void deleteRetainsRevisionAndStaleTabCannotRestoreValues(){
        save(a,0,conditions("has",List.of("egg")));
        tx.execute(s->service.delete(a,new FoodConditionService.Delete(1L)));
        assertNull(read(a).conditions());
        assertEquals(2,read(a).revision());
        status(409,()->save(a,1,conditions("none",List.of())));
        assertNull(jdbc.queryForObject("SELECT payload FROM member_food_conditions WHERE member_id=?",String.class,a));
        save(a,2,conditions("none",List.of()));
        assertEquals(3,read(a).revision());
    }

    @Test void twoConcurrentEditorsProduceOneSuccessfulUpdate() throws Exception {
        save(a,0,conditions("none",List.of()));
        var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            Callable<Integer> write=()->{gate.await();try{save(a,1,conditions("has",List.of("egg")));return 200;}catch(HealthException error){return error.status();}};
            var one=pool.submit(write);var two=pool.submit(write);gate.countDown();
            assertEquals(Set.of(200,409),Set.of(one.get(10,TimeUnit.SECONDS),two.get(10,TimeUnit.SECONDS)));
        }
        assertEquals(2,read(a).revision());
    }

    @Test void healthWithdrawalErasesOnlyThatMembersConditions(){
        var health=new HealthService(repository);
        save(a,0,conditions("has",List.of("egg")));
        save(b,0,conditions("has",List.of("milk")));
        var agreed=tx.execute(s->health.changeConsent(a,new HealthModels.ConsentRequest(HealthService.DOCUMENT_VERSION,"AGREED",null)));
        tx.execute(s->health.changeConsent(a,new HealthModels.ConsentRequest(HealthService.DOCUMENT_VERSION,"WITHDRAWN",agreed.eventId())));
        assertNull(read(a).conditions());
        assertNotNull(read(b).conditions());
        status(409,()->save(a,1,conditions("none",List.of())));
    }

    RecipeGenerationController generator(AtomicReference<String> sent){
        return generator(sent,()->{});
    }

    RecipeGenerationController generator(AtomicReference<String> sent,Runnable afterSend){
        var payload=JsonMapper.builder().build().writeValueAsString(Map.of("recipes",List.of(
            Map.of("name","계란찜","servings",1,"minutes",15,"ingredients",List.of("계란 100g"),"steps",List.of("부드럽게 찐다."),"availableIngredientIndexes",List.of(0)),
            Map.of("name","감자구이","servings",1,"minutes",20,"ingredients",List.of("감자 100g"),"steps",List.of("굽는다."),"availableIngredientIndexes",List.of(0)))));
        var outer=JsonMapper.builder().build().writeValueAsString(Map.of("candidates",List.of(Map.of("finishReason","STOP","content",Map.of("parts",List.of(Map.of("text",payload)))))));
        var preference=new RecipePreferenceService(new CurrentHealthMember(),jdbc);
        var controller=new RecipeGenerationController("test","gemini-test",preference,request->{
            var text=new StringBuilder();
            var done=new CompletableFuture<Void>();
            request.bodyPublisher().orElseThrow().subscribe(new Flow.Subscriber<java.nio.ByteBuffer>(){
                public void onSubscribe(Flow.Subscription subscription){subscription.request(Long.MAX_VALUE);}
                public void onNext(java.nio.ByteBuffer buffer){
                    byte[] bytes=new byte[buffer.remaining()];buffer.get(bytes);
                    text.append(new String(bytes,java.nio.charset.StandardCharsets.UTF_8));
                }
                public void onError(Throwable error){done.completeExceptionally(error);}
                public void onComplete(){done.complete(null);}
            });
            done.join();
            sent.set(text.toString());
            afterSend.run();
            return SmartRecipeAssistantTests.response(outer,request);
        });
        controller.configureFoodConditions(service,new CurrentHealthMember());
        return controller;
    }

    RecipeGenerationController.RecipeRequest request(boolean enabled,long revision){
        return new RecipeGenerationController.RecipeRequest("","감자",true,null,List.of(),"","",false,false,Map.of(),List.of(),enabled,revision);
    }

    @Test void externalOptInUsesServerValuesAndRejectsKnownExcludedCandidates(){
        var sent=new AtomicReference<String>();
        save(a,0,conditions("has",List.of("egg")));
        var controller=generator(sent);
        var result=controller.generate(SmartRecipeAssistantTests.auth(a,"USER"),request(true,1));
        assertEquals(List.of("감자구이"),result.getBody().stream().map(RecipeGenerationController.Recipe::name).toList());
        assertTrue(sent.get().contains("personalConditions"));
        assertTrue(sent.get().contains("2000"));
        assertFalse(sent.get().contains("member_id"));
    }

    @Test void deletionDuringGenerationPreventsReturningStaleConditions(){
        save(a,0,conditions("has",List.of("egg")));
        var controller=generator(new AtomicReference<>(),()->tx.execute(s->service.delete(a,new FoodConditionService.Delete(1L))));
        var error=assertThrows(org.springframework.web.server.ResponseStatusException.class,
            ()->controller.generate(SmartRecipeAssistantTests.auth(a,"USER"),request(true,1)));
        assertEquals(409,error.getStatusCode().value());
        assertNull(read(a).conditions());
    }

    @Test void singleSyllableFoodNameDoesNotRejectAnOrdinaryCookingEnding(){
        save(a,0,conditions("has",List.of("crab")));
        var result=generator(new AtomicReference<>()).generate(SmartRecipeAssistantTests.auth(a,"USER"),request(true,1));
        assertEquals(2,result.getBody().size());
    }

    @Test void disabledConditionsAreNotAttachedAndStaleConditionsBlockBeforeExternalCall(){
        save(a,0,conditions("has",List.of("egg")));
        var sent=new AtomicReference<String>();
        generator(sent).generate(SmartRecipeAssistantTests.auth(a,"USER"),request(false,1));
        assertFalse(sent.get().contains("personalConditions"));
        sent.set(null);
        var controller=generator(sent);
        var error=assertThrows(org.springframework.web.server.ResponseStatusException.class,
            ()->controller.generate(SmartRecipeAssistantTests.auth(a,"USER"),request(true,0)));
        assertEquals(409,error.getStatusCode().value());
        assertNull(sent.get());
    }
}
