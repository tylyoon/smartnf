package com.onrender.smartnf.web;

import com.onrender.smartnf.health.*;
import com.onrender.smartnf.member.*;
import java.net.http.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class SmartRecipeAssistantTests {
    final CurrentHealthMember current=new CurrentHealthMember();
    static Authentication auth(long id,String role) {
        var roles=List.of(new SimpleGrantedAuthority("ROLE_"+role));
        return new UsernamePasswordAuthenticationToken(new MemberPrincipal(new MemberRepository.LoginMember(id,"a@example.test","hash","name","ACTIVE"),roles),null,roles);
    }
    final Authentication user=auth(1,"USER");
    RecipeGenerationController.Recipe dish(int servings) {return new RecipeGenerationController.Recipe("소고기 버섯볶음",servings,20,List.of("소고기 200g","버섯 100g","간장 10g"),List.of("재료를 썰고 볶는다."),List.of("소고기 200g","버섯 100g"),List.of("간장 10g"));}
    SmartRecipeAssistant service() {return new SmartRecipeAssistant(current,(a,i,n,m,e)->List.of(dish(n)));}
    @Test void ingredientRequestReturnsCardsEvenOnAdminPageWithoutAdminLinks() {
        var client=new SmartAssistantClient("","gemini-test",r->{throw new AssertionError();});
        var controller=new SmartAssistantController(new SmartNavigation(),client,service());
        var response=controller.reply(auth(1,"ADMIN"),new SmartAssistantController.Message("소고기 버섯으로 레시피를 추천해줘","/admin/audit",true),new MockHttpSession());
        assertEquals("RECIPES",response.getBody().action());assertTrue(response.getBody().pages().isEmpty());
        assertEquals(1,response.getBody().recipes().size());assertTrue(response.getHeaders().getCacheControl().contains("no-store"));
    }
    @Test void optInRequiredAndNavigationStillUsesGuide() {
        var assistant=new SmartRecipeAssistant(current,(a,i,n,m,e)->{throw new AssertionError();});
        assertTrue(assistant.reply(user,"소고기로 레시피 추천해줘",false,new MockHttpSession()).recipes().isEmpty());
        assertNull(assistant.reply(user,"AI 레시피 추천 화면 열어줘",true,new MockHttpSession()));
        assertNull(assistant.reply(user,"내 레시피 열어줘",true,new MockHttpSession()));
    }
    @Test void followupsCarryOnlyBoundedCookingConditionsAndNewIngredientsReset() {
        var captured=new ArrayList<SmartRecipeAssistant.Conditions>();
        var assistant=new SmartRecipeAssistant(current,(a,i,n,m,e)->{captured.add(new SmartRecipeAssistant.Conditions(i,n,m,e));return List.of(dish(n));});
        var session=new MockHttpSession();
        assistant.reply(user,"소고기 버섯으로 레시피 추천해줘",true,session);
        assistant.reply(user,"4인분으로 바꿔줘",true,session);
        assistant.reply(user,"매운맛 빼줘",true,session);
        // Separate rate window to exercise the next conditions without bypassing production policy.
        session.removeAttribute(SmartRecipeAssistant.KEY+".rate");
        assistant.reply(user,"양파는 빼줘",true,session);
        assertEquals("소고기 버섯",captured.get(0).ingredients());assertEquals(4,captured.get(1).servings());
        assertTrue(captured.get(2).mild());assertEquals(List.of("양파"),captured.get(3).excluded());
        assistant.reply(user,"두부로 레시피 추천해줘",true,session);
        var latest=captured.getLast();assertEquals("두부",latest.ingredients());assertEquals(2,latest.servings());assertFalse(latest.mild());assertTrue(latest.excluded().isEmpty());
    }
    @Test void expiredOrAnotherMemberContextIsNeverUsed() {
        var session=new MockHttpSession();service().reply(user,"소고기로 레시피 추천해줘",true,session);
        var noCall=new SmartRecipeAssistant(current,(a,i,n,m,e)->{throw new AssertionError();});
        assertTrue(noCall.reply(auth(2,"USER"),"2인분으로 바꿔줘",true,session).text().contains("재료부터"));
        assertNull(session.getAttribute(SmartRecipeAssistant.KEY));
        session.setAttribute(SmartRecipeAssistant.KEY,new SmartRecipeAssistant.Context(1,0,new SmartRecipeAssistant.Conditions("소고기",2,false,List.of())));
        assertTrue(noCall.reply(user,"매운맛 빼줘",true,session).text().contains("15분"));
    }
    @Test void staleTabMarkerRejectedBeforeGeneration() {
        var request=new MockHttpServletRequest();request.addHeader("X-SmartNF-Account","member:2");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try {assertEquals(409,assertThrows(ResponseStatusException.class,()->service().reply(user,"소고기로 레시피 추천해줘",true,new MockHttpSession())).getStatusCode().value());}
        finally {RequestContextHolder.resetRequestAttributes();}
    }
    @Test void invalidServingsAndTooLongIngredientsRejected() {
        assertThrows(ResponseStatusException.class,()->SmartRecipeAssistant.parse("25인분",null));
        assertThrows(ResponseStatusException.class,()->SmartRecipeAssistant.parse("소".repeat(201),null));
    }
    @Test void failureDoesNotReplaceLastSuccessfulContextAndBusyIsReleased() {
        var session=new MockHttpSession();service().reply(user,"소고기로 레시피 추천해줘",true,session);
        var old=session.getAttribute(SmartRecipeAssistant.KEY);
        var failing=new SmartRecipeAssistant(current,(a,i,n,m,e)->{throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);});
        assertTrue(failing.reply(user,"버섯으로 레시피 추천해줘",true,session).text().contains("완료하지 못"));
        assertSame(old,session.getAttribute(SmartRecipeAssistant.KEY));assertNull(session.getAttribute(SmartRecipeAssistant.KEY+".busy"));
    }
    @Test void emptyOrConstraintViolatingOutputIsNotOffered() {
        var bad=new SmartRecipeAssistant(current,(a,i,n,m,e)->List.of(dish(3)));
        assertTrue(bad.reply(user,"소고기로 레시피 추천해줘",true,new MockHttpSession()).recipes().isEmpty());
        assertFalse(RecipeGenerationController.chatMatches(new RecipeGenerationController.Recipe("볶음",2,10,List.of("고추장 10g"),List.of("볶는다"),List.of(),List.of()),new RecipeGenerationController.ChatConditions(2,true,List.of())));
        assertFalse(RecipeGenerationController.chatMatches(dish(2),new RecipeGenerationController.ChatConditions(2,false,List.of("간장"))));
    }
    @Test void sessionRateAndInFlightDuplicateRequestsAreBounded() throws Exception {
        var assistant=service();var session=new MockHttpSession();for(int i=0;i<3;i++)assistant.reply(user,"소고기로 레시피 추천해줘",true,session);
        assertEquals(HttpStatus.TOO_MANY_REQUESTS,assertThrows(ResponseStatusException.class,()->assistant.reply(user,"소고기로 레시피 추천해줘",true,session)).getStatusCode());
        var started=new CountDownLatch(1);var release=new CountDownLatch(1);
        var blocking=new SmartRecipeAssistant(current,(a,i,n,m,e)->{started.countDown();try{release.await(5,TimeUnit.SECONDS);}catch(InterruptedException ex){throw new RuntimeException(ex);}return List.of(dish(n));});
        var other=new MockHttpSession();var pool=Executors.newSingleThreadExecutor();
        try {var future=pool.submit(()->blocking.reply(user,"소고기로 레시피 추천해줘",true,other));assertTrue(started.await(2,TimeUnit.SECONDS));assertTrue(blocking.reply(user,"소고기로 레시피 추천해줘",true,other).text().contains("이전 추천"));release.countDown();assertEquals("RECIPES",future.get(3,TimeUnit.SECONDS).action());}
        finally {release.countDown();pool.shutdownNow();}
    }
    @Test void actualGeneratorUsesValidatedExistingParserOneCallAndStructuredConditions() throws Exception {
        var json=JsonMapper.builder().build();var sent=new ArrayList<HttpRequest>();
        String payload=json.writeValueAsString(Map.of("recipes",List.of(Map.of("name","소고기 버섯볶음","servings",2,"minutes",20,"ingredients",List.of("소고기 200g","버섯 100g","간장 10g"),"steps",List.of("썰고 볶는다"),"availableIngredientIndexes",List.of(0,1)))));
        String body=json.writeValueAsString(Map.of("candidates",List.of(Map.of("finishReason","STOP","content",Map.of("parts",List.of(Map.of("text",payload)))))));
        var engine=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),request->{sent.add(request);return response(body,request);});
        var result=engine.generateChat(user,"소고기 버섯",2,true,List.of("양파"));assertEquals(1,result.size());assertEquals(1,sent.size());
        assertEquals(List.of("간장 10g"),result.getFirst().additionalIngredients());
        var text=new StringBuilder();var done=new CompletableFuture<Void>();sent.getFirst().bodyPublisher().orElseThrow().subscribe(new Flow.Subscriber<java.nio.ByteBuffer>(){
            public void onSubscribe(Flow.Subscription s){s.request(Long.MAX_VALUE);}public void onNext(java.nio.ByteBuffer b){byte[] v=new byte[b.remaining()];b.get(v);text.append(new String(v,java.nio.charset.StandardCharsets.UTF_8));}public void onError(Throwable t){done.completeExceptionally(t);}public void onComplete(){done.complete(null);}
        });done.get();assertTrue(text.toString().contains("excludedIngredients"));assertTrue(text.toString().contains("양파"));assertFalse(text.toString().contains("/admin"));assertFalse(text.toString().contains("memberId"));
    }
    @Test void serializedHttpReplyContainsCardsAndStaleTabGetsConflict() throws Exception {
        var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(
            new SmartAssistantController(new SmartNavigation(),new SmartAssistantClient("","gemini-test"),service())).build();
        String body="{\"message\":\"소고기 버섯으로 레시피 추천해줘\",\"current\":\"/admin/audit\",\"useAi\":true}";
        var response=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/me/assistant")
            .principal(user).header("X-SmartNF-Account","member:1").contentType("application/json").content(body)).andReturn().getResponse();
        assertEquals(200,response.getStatus());
        String output=System.getProperty("smartnf.verify300.output");
        if(output!=null) {var file=java.nio.file.Path.of(output,"reply.json");java.nio.file.Files.createDirectories(file.getParent());java.nio.file.Files.writeString(file,response.getContentAsString());}
        var json=JsonMapper.builder().build().readTree(response.getContentAsString());
        assertEquals("RECIPES",json.path("action").asText());assertEquals(1,json.path("recipes").size());assertEquals(0,json.path("pages").size());
        var stale=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/me/assistant")
            .principal(user).header("X-SmartNF-Account","member:2").contentType("application/json").content(body)).andReturn().getResponse();assertEquals(409,stale.getStatus());
    }
    @Test void selectedCardSaveUsesRealTransactionalServiceIdempotencyAndMemberOwnership() {
        // Minimal current-schema fixture; this test does not claim to run historical migrations.
        var ds=new org.springframework.jdbc.datasource.DriverManagerDataSource("jdbc:h2:mem:chat300_"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        var jdbc=new org.springframework.jdbc.core.JdbcTemplate(ds);
        for(String ddl:List.of(
            "CREATE TABLE members(id BIGINT PRIMARY KEY)",
            "CREATE TABLE my_recipe_sequences(member_id BIGINT PRIMARY KEY,last_number BIGINT)",
            "CREATE TABLE recipe_library(recipe_id CHAR(64) PRIMARY KEY,recipe_data LONGTEXT NOT NULL)",
            "CREATE TABLE my_recipes(member_id BIGINT,recipe_number BIGINT,save_key VARCHAR(36),recipe_id CHAR(64),recipe_overrides LONGTEXT,content_revision BIGINT DEFAULT 1,PRIMARY KEY(member_id,recipe_number))",
            "CREATE TABLE my_recipe_save_requests(member_id BIGINT,request_key VARCHAR(36),recipe_number BIGINT,request_hash CHAR(64),PRIMARY KEY(member_id,request_key))",
            "INSERT INTO members(id) VALUES(1),(2)"))jdbc.execute(ddl);
        var proxy=new org.springframework.aop.framework.ProxyFactory(new MyRecipeService(jdbc));proxy.setProxyTargetClass(true);
        proxy.addAdvice(new org.springframework.transaction.interceptor.TransactionInterceptor(new org.springframework.jdbc.datasource.DataSourceTransactionManager(ds),new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource()));
        var recipes=(MyRecipeService)proxy.getProxy();var controller=new MyRecipeController(current,recipes,null);
        var selected=dish(2);var snapshot=new MyRecipeService.Snapshot(selected.name(),selected.servings(),selected.minutes(),selected.ingredients(),selected.steps());
        var request=new MyRecipeController.Save(UUID.randomUUID(),snapshot);
        assertEquals(controller.save(user,request).getBody(),controller.save(user,request).getBody());
        assertEquals(1,recipes.list(1).size());assertEquals(snapshot,recipes.list(1).getFirst().recipe());assertTrue(recipes.list(2).isEmpty());
        var conflict=new MyRecipeController.Save(request.key(),new MyRecipeService.Snapshot("바뀐 요리",2,20,selected.ingredients(),selected.steps()));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->controller.save(user,conflict)).getStatusCode().value());
        controller.save(auth(2,"USER"),request);assertEquals(1,recipes.list(2).size());
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM recipe_library",Integer.class));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM my_recipe_save_requests",Integer.class));
    }
    @Test void naturalCookingExpressionsUseRecipeEngineAndStripRequestWords() {
        var calls=new ArrayList<String>();
        var assistant=new SmartRecipeAssistant(current,(a,i,n,m,e)->{calls.add(i);return List.of(dish(n));});
        var controller=new SmartAssistantController(new SmartNavigation(),new SmartAssistantClient("","gemini-test",r->{throw new AssertionError("Must use recipe engine");}),assistant);
        for(String text:List.of("돼지고기로 레시피 만들어줘","돼지고기로 레시피 만들어 줘","돼지고기로 레시피 만들어 주세요","돼지고기 요리 알려줘","돼지고기로 레시피를 추천해 주세요","돼지고기로 레시피 추천 해줘")) {
            var reply=controller.reply(user,new SmartAssistantController.Message(text,"/admin/audit",true),new MockHttpSession()).getBody();
            assertEquals("RECIPES",reply.action(),text);assertEquals("돼지고기",calls.getLast(),text);assertTrue(reply.pages().isEmpty());
        }
    }
    @Test void navigationMutationsAndNonCookingRequestsNeverStartRecipeGeneration() {
        var assistant=new SmartRecipeAssistant(current,(a,i,n,m,e)->{throw new AssertionError("No recipe call");});
        for(String text:List.of("AI 레시피 추천 화면 열어줘","레시피 저장해줘","이 레시피를 삭제해줘","엑셀로 만들어줘","레시피 4인분 저장해줘"))
            assertNull(assistant.reply(user,text,true,new MockHttpSession()),text);
    }
    @Test void cookingFollowupWithRecipeWordKeepsPriorIngredients() {
        var captured=new ArrayList<String>();var assistant=new SmartRecipeAssistant(current,(a,i,n,m,e)->{captured.add(i);return List.of(dish(n));});
        var session=new MockHttpSession();assistant.reply(user,"소고기 버섯 레시피 만들어줘",true,session);
        var reply=assistant.reply(user,"이 레시피 4인분으로 만들어줘",true,session);
        assertEquals("RECIPES",reply.action());assertEquals(4,reply.recipes().getFirst().servings());assertEquals(List.of("소고기 버섯","소고기 버섯"),captured);
    }
    static String generationBody(List<Integer> indexes) {
        var json=JsonMapper.builder().build();String payload=json.writeValueAsString(Map.of("recipes",List.of(Map.of("name","버섯 소고기 죽","servings",2,"minutes",25,
            "ingredients",List.of("밥 300g","소고기 100g","버섯 100g","참기름 15g"),"steps",List.of("썰어 끓인다"),"availableIngredientIndexes",indexes))));
        return json.writeValueAsString(Map.of("candidates",List.of(Map.of("finishReason","STOP","content",Map.of("parts",List.of(Map.of("text",payload)))))));
    }
    @Test void actualGeneratedCardReclassifiesWrongModelIndexesFromUserIngredients() {
        var engine=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),r->response(generationBody(List.of(0,1)),r));
        var assistant=new SmartRecipeAssistant(current,engine);
        var reply=assistant.reply(user,"소고기 버섯으로 레시피 만들어줘",true,new MockHttpSession());
        var recipe=reply.recipes().getFirst();assertEquals(List.of("소고기 100g","버섯 100g"),recipe.availableIngredients());assertEquals(List.of("밥 300g","참기름 15g"),recipe.additionalIngredients());
    }
    @Test void chatCanUseValidRecipeWithEmptyModelIndexesWhileExistingEndpointStaysStrict() {
        var engine=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),r->response(generationBody(List.of()),r));
        assertEquals(1,engine.generateChat(user,"소고기 버섯",2,false,List.of()).size());
        assertEquals(422,assertThrows(ResponseStatusException.class,()->engine.generateOne(user,new RecipeGenerationController.RecipeRequest("","소고기 버섯",true,null,List.of(),"",""))).getStatusCode().value());
    }
    @Test void ingredientNamesAreConservativeAndSupportCommonAliasesWithoutInventingRice() {
        var recipe=new RecipeGenerationController.Recipe("요리",2,10,List.of("소고기 100g","양송이버섯 100g","돼지고기 100g","밥 100g","사과 100g"),List.of("조리"),List.of(),List.of());
        assertEquals(List.of("소고기 100g","양송이버섯 100g","사과 100g"),ChatRecipeIngredients.classify(recipe,"쇠고기 200g, 버섯 100g, 사과 1개").availableIngredients());
        assertEquals(List.of(),ChatRecipeIngredients.classify(recipe,"표고 버섯").availableIngredients());
    }
    @Test void providerFailuresAreDistinguishedAndNeverExposeProviderBodyOrKey() {
        for(int status:List.of(400,401,403,404,429,500,503)) {
            var engine=new RecipeGenerationController("synthetic-secret","gemini-test",new RecipePreferenceService(null,null),r->response(status,"private-provider-error synthetic-secret",r));
            var session=new MockHttpSession();var reply=new SmartRecipeAssistant(current,engine).reply(user,"소고기 레시피 만들어줘",true,session);
            assertTrue(reply.recipes().isEmpty());assertFalse(reply.text().contains("private-provider-error"));assertFalse(reply.text().contains("synthetic-secret"));
            assertTrue(reply.text().contains(status==429?"한도":status>=500?"일시적":"허용하지"),reply.text());assertNull(session.getAttribute(SmartRecipeAssistant.KEY+".busy"));
        }
    }
    @Test void timeoutNetworkAndInvalidOutputProduceDifferentActionableMessages() {
        for(String kind:List.of("timeout","network","invalid")) {
            var engine=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),r->{
                if(kind.equals("timeout"))throw new HttpTimeoutException("private timeout");if(kind.equals("network"))throw new java.io.IOException("private network");return response("invalid json",r);
            });
            var reply=new SmartRecipeAssistant(current,engine).reply(user,"소고기 레시피 만들어줘",true,new MockHttpSession());
            assertTrue(reply.text().contains(kind.equals("timeout")?"대기 시간":kind.equals("network")?"네트워크":"조리법 형식"),reply.text());assertFalse(reply.text().contains("private"));
        }
    }
    @Test void malformedCandidatesExplainOutputValidationFailureAndConfigurationIsSeparate() {
        var malformed=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),r->response("{\"candidates\":[{\"finishReason\":\"MAX_TOKENS\"}]}",r));
        assertTrue(new SmartRecipeAssistant(current,malformed).reply(user,"소고기 레시피 만들어줘",true,new MockHttpSession()).text().contains("조리법 형식"));
        var missing=new RecipeGenerationController("","gemini-test",new RecipePreferenceService(null,null),r->{throw new AssertionError();});
        assertTrue(new SmartRecipeAssistant(current,missing).reply(user,"소고기 레시피 만들어줘",true,new MockHttpSession()).text().contains("AI 설정"));
    }
    @Test void oneCharacterFoodsRequireExactNameAndUncertainFoodsAreNotClaimedSupplied() {
        var recipe=new RecipeGenerationController.Recipe("죽",2,10,List.of("밥 100g","쌀 100g","국물 100g","물 100g"),List.of("조리"),List.of(),List.of());
        assertEquals(List.of("밥 100g","물 100g"),ChatRecipeIngredients.classify(recipe,"밥 물").availableIngredients());
    }
    @Test void blankAndNullProviderJsonAreHandledAsInvalidResponsesInsteadOfServerErrors() {
        for(String body:List.of("", "null", "[]")) {
            var engine=new RecipeGenerationController("synthetic","gemini-test",new RecipePreferenceService(null,null),r->response(body,r));
            assertTrue(new SmartRecipeAssistant(current,engine).reply(user,"소고기 레시피 만들어줘",true,new MockHttpSession()).text().contains("조리법 형식"));
        }
    }
    static HttpResponse<String> response(String body,HttpRequest request) {return response(200,body,request);}
    static HttpResponse<String> response(int status,String body,HttpRequest request) {
        return new HttpResponse<>() {
            public int statusCode(){return status;}public HttpRequest request(){return request;}public Optional<HttpResponse<String>> previousResponse(){return Optional.empty();}
            public HttpHeaders headers(){return HttpHeaders.of(Map.of(),(k,v)->true);}public String body(){return body;}public Optional<javax.net.ssl.SSLSession> sslSession(){return Optional.empty();}
            public java.net.URI uri(){return request.uri();}public HttpClient.Version version(){return HttpClient.Version.HTTP_1_1;}
        };
    }
}
