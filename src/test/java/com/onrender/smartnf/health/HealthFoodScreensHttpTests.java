package com.onrender.smartnf.health;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import com.onrender.smartnf.member.MemberRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
    "server.address=127.0.0.1",
    "spring.datasource.url=jdbc:h2:mem:smartnf-food-screens;MODE=MySQL;DB_CLOSE_DELAY=-1",
    "spring.datasource.username=sa", "spring.datasource.password=",
    "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.flyway.enabled=false", "spring.sql.init.mode=always",
    "spring.sql.init.schema-locations=classpath:auth-test-schema.sql,classpath:health-test-schema.sql,classpath:db/migration/V45__ai_service_consent_document.sql,"
        + "classpath:db/migration/V26__simulator_plan_snapshots.sql,classpath:db/migration/V40__track_saved_plan_criteria_coverage.sql,"
        + "classpath:db/migration/V27__create_shopping_lists.sql,classpath:db/migration/V29__shopping_product_choices.sql,"
        + "classpath:db/migration/V30__collected_product_offers.sql,classpath:db/migration/V31__shopping_product_url_length.sql,"
        + "classpath:db/migration/V32__shopping_product_quantities.sql,"
        + "classpath:db/migration/V33__shopping_multi_units.sql,classpath:db/migration/V42__add_diet_requirements.sql,"
        + "classpath:db/migration/V44__date_diet_consultations.sql,classpath:diet-recipe-test-schema.sql,classpath:db/migration/V24__ai_nutrition_estimates.sql,"
        + "classpath:db/migration/V28__create_gemini_period_requests.sql,classpath:admin-photo-screen-test-schema.sql",
    "spring.jpa.hibernate.ddl-auto=none", "GOOGLE_LOGIN_ENABLED=false",
    "KAKAO_LOGIN_ENABLED=false", "NAVER_LOGIN_ENABLED=false", "GEMINI_API_KEY="
})
class HealthFoodScreensHttpTests {
    @org.springframework.test.context.DynamicPropertySource
    static void privateStorage(org.springframework.test.context.DynamicPropertyRegistry registry) {
        byte[] key=new byte[32];
        new java.security.SecureRandom().nextBytes(key);
        String encoded=java.util.Base64.getEncoder().encodeToString(key);
        registry.add("SMARTNF_PRIVATE_ACTIVE_KEY", () -> "test");
        registry.add("SMARTNF_PRIVATE_KEYS", () -> "test="+encoded);
        if ("true".equals(System.getenv("SMARTNF_LIVE_GEMINI_TEST"))) {
            registry.add("GEMINI_API_KEY", () -> System.getenv("GEMINI_API_KEY"));
            registry.add("SMARTNF_GEMINI_FREE_VERIFIED", () -> "true");
        }
    }

    @LocalServerPort int port;
    @TempDir Path temp;
    @Autowired MemberRepository members;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired FoodPlanService plans;
    @Autowired com.onrender.smartnf.web.MyRecipeService recipes;
    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final HttpClient client=HttpClient.newHttpClient();

    @Test void actualAppServesBothPagesAndTheirDependenciesInOrder() throws Exception {
        var guide=text("/preview/health/recommendations");
        var foods=text("/preview/health/foods");
        for(String page:new String[]{guide,foods}){
            assertTrue(page.contains("/js/food-nutrient-guide.js"));
            assertTrue(page.contains("/js/food-catalog-ui.js"));
            int categories=page.indexOf("/js/food-categories.js");
            assertTrue(categories>=0&&categories<page.indexOf("/js/food-catalog-ui.js"));
            int library=page.indexOf("/js/food-photo-library.js");
            assertTrue(library>=0&&library<page.indexOf("/js/food-catalog-ui.js"));
        }
        assertTrue(guide.contains("건강별 식품 추천"));
        assertFalse(foods.contains("MyPage 오늘의 선택 보기"));
        assertFalse(foods.contains("fn-advanced"));
        assertTrue(foods.indexOf("/js/food-taxonomy.js") < foods.indexOf("/js/food-catalog-ui.js"));
        assertTrue(text("/js/food-categories.js").contains("SmartNFFoodCategories"));
    }

    @Test void actualAppServesGuideJsonAndPublicLicensedPhotos() throws Exception {
        var json=JsonMapper.builder().build();
        var guide=json.readTree(text("/js/data/recommendation-guide-v1.json"));
        var manifest=json.readTree(text("/js/data/food-nutrition/guide-manifest.json"));
        assertEquals(guide.path("nutrition_version").asText(),manifest.path("version").asText());
        assertTrue(guide.path("foods").valueStream().anyMatch(food->
            food.path("evidence").has("bp")&&food.path("evidence").has("diabetes")));
        for(String photo:new String[]{"apple","carrot","broccoli","brown-rice","kimchi-stew","bibimbap"}){
            var result=get("/images/food-catalog/"+photo+".jpg");
            assertEquals(200,result.statusCode());
            assertTrue(result.headers().firstValue("content-type").orElse("").startsWith("image/jpeg"));
            assertTrue(result.body().length>1000);
        }
    }

    @Test void actualAppServesPublicDietAndShoppingPages() throws Exception {
        var diet=text("/preview/health/diet");
        assertTrue(diet.contains("AI 맞춤 식생활 솔루션"));
        assertFalse(diet.contains("id=\"diet-legacy\""));
        assertFalse(diet.contains("얼마나, 어떻게 먹으면 좋을까요?"));
        var legacyDiet=text("/preview/health/diet?legacy=1");
        assertTrue(legacyDiet.contains("id=\"diet-legacy\""));
        assertTrue(legacyDiet.contains("data-mode=\"diet\""));
        var shopping=text("/preview/shopping");
        assertTrue(shopping.contains("aria-label=\"식재료 구매 메뉴\""));
        assertTrue(shopping.contains("href=\"/preview/shopping/groceries\""));
        assertTrue(shopping.contains("href=\"/preview/shopping/compare\""));
        assertTrue(shopping.contains("href=\"/preview/shopping/lists\""));
        assertTrue(text("/preview/shopping/compare").contains("id=\"purchase-compare\""));
        assertTrue(text("/preview/shopping/online").contains("data-shopping-source=\"online\""));
        assertTrue(text("/preview/shopping/compare").contains("id=\"product-search-panel\""));
        assertFalse(text("/preview/shopping/online").contains("id=\"product-search-panel\""));
        assertTrue(text("/preview/shopping/stores").contains("id=\"store-map\""));
        assertEquals(302,get("/preview/shopping/lists").statusCode());
        var legacy=get("/preview/recipes/offers?view=compare&listId=test-list&entryNo=3&listRevision=4");
        var destination=legacy.headers().firstValue("location").orElseThrow();
        assertEquals(302,legacy.statusCode());
        assertTrue(destination.contains("/preview/shopping/compare?")&&destination.contains("listId=test-list")
                &&destination.contains("entryNo=3")&&destination.contains("listRevision=4"));
        assertEquals(302,get("/admin/health/food-photos").statusCode());
        assertEquals(200,get("/demo/admin").statusCode());
        assertEquals(200,get("/api/demo/admin/summary").statusCode());
        assertTrue(text("/preview/mypage").contains(">Tutorial</a>"));
        assertTrue(!text("/preview/mypage").contains("compact-footer-admin"));
        assertEquals(302,get("/admin/recipe-photos").statusCode());
        assertTrue(text("/preview/recipes/recommend").contains("data-diet-target=\"recipe\""));
        assertTrue(text("/preview/recipes/simulator").contains("data-diet-target=\"meal\""));
    }

    @Test void browserRendersTheRunningAppAtAllApprovedWidths() throws Exception {
        runBrowser("PASS 20",java.util.Map.of());
    }

    @Test void signedInBrowserSavesBothTabsAndReadsMyPage() throws Exception {
        String login=UUID.randomUUID()+"@example.test";
        String other=UUID.randomUUID()+"@example.test";
        String password=UUID.randomUUID()+"Aa9!";
        long owner=createMember(login,password);
        long outsider=createMember(other,password);
        String adminLogin=UUID.randomUUID()+"@example.test";
        long admin=createMember(adminLogin,password);
        jdbc.update("INSERT INTO member_roles(member_id,role,granted_at) VALUES (?,'ADMIN',CURRENT_TIMESTAMP)",admin);
        jdbc.update("""
            INSERT INTO recipe_photo_candidates(dish_key,dish_name,checked_at,image_url,photo_title,search_status)
            VALUES ('fixture-food','격리 사진 후보',CURRENT_TIMESTAMP,?,'격리 사진','FOUND')
            ""","https://upload.wikimedia.org/fixture.jpg");
        var date=LocalDate.now(ZoneId.of("Asia/Seoul"));
        var consent=plans.changeConsent(owner,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,"AGREED",plans.consent(owner).eventId()));
        plans.changeConsent(outsider,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,"AGREED",plans.consent(outsider).eventId()));
        String existing="mfds_dishes:D404-197000000-0001";
        var initial=new FoodPlanModels.Input("CHOICE","","","fixture",java.util.List.of(new FoodPlanModels.Item(existing,"",java.util.List.of())));
        plans.save(owner,new FoodPlanModels.Save(UUID.randomUUID(),0L,consent.eventId(),date,java.util.List.of(initial)));
        String ingredient=FoodPlanCatalog.food("rda_10_4:H0500020000a").name();
        recipes.save(owner,UUID.randomUUID(),new com.onrender.smartnf.web.MyRecipeService.Snapshot(
            "격리 테스트 레시피",1,10,java.util.List.of(ingredient+" 35g","미확인 재료 한 줌"),java.util.List.of("재료를 준비한다.")));
        runBrowser("PASS AUTH",java.util.Map.of("SMARTNF_TEST_LOGIN",login,"SMARTNF_TEST_OTHER_LOGIN",other,
                "SMARTNF_TEST_ADMIN_LOGIN",adminLogin,"SMARTNF_TEST_PASSWORD",password));
        assertTrue(jdbc.queryForObject("SELECT approved FROM recipe_photo_candidates WHERE dish_key='fixture-food'",Boolean.class));
        var day=plans.day(owner,date);
        var ids=day.plans().stream().flatMap(p->p.items().stream()).map(FoodPlanModels.Food::foodId).toList();
        assertEquals(6,ids.size());
        assertTrue(day.plans().stream().filter(p->"GENERAL".equals(p.scope())).flatMap(p->p.items().stream())
                .anyMatch(food->"rda_10_4:F1320000000a".equals(food.foodId())));
        var healthKinds=day.plans().stream().filter(p->p.scope().equals("HEALTH")&&p.type().equals("CHOICE"))
            .flatMap(p->p.items().stream()).map(FoodPlanModels.Food::kind).collect(java.util.stream.Collectors.toSet());
        assertEquals(java.util.Set.of("ingredient","dish"),healthKinds);
        assertTrue(ids.contains(existing));
        assertTrue(day.plans().stream().flatMap(p->p.items().stream())
            .anyMatch(food->food.name().startsWith("국수,")&&food.name().contains("삶은것")&&food.kind().equals("ingredient")));
        assertTrue(day.plans().stream().anyMatch(p->p.note().equals("fixture")));
        assertTrue(plans.day(outsider,date).plans().isEmpty());
    }

    @Test void recipeSelectionReadsRealSourcesAndBuildsIndependentUnits() throws Exception {
        String login=UUID.randomUUID()+"@example.test", other=UUID.randomUUID()+"@example.test";
        String password=UUID.randomUUID()+"Aa9!";
        long owner=createMember(login,password), outsider=createMember(other,password);
        var date=LocalDate.now(ZoneId.of("Asia/Seoul"));
        members.changeAiConsent(owner,true,Instant.now());
        var consent=plans.changeConsent(owner,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,"AGREED",null));
        plans.changeConsent(outsider,new FoodPlanModels.ConsentChange(FoodPlanModels.DOCUMENT,"AGREED",null));
        var general=new FoodPlanModels.Input("CHOICE","","","",List.of(
            new FoodPlanModels.Item("rda_10_4:D0150000009a","",List.of()),
            new FoodPlanModels.Item("mfds_dishes:D301-005000000-0001","",List.of())));
        var health=new FoodPlanModels.Input("CHOICE","","","",List.of(
            new FoodPlanModels.Item("rda_10_4:F0920000000a","",List.of())),"HEALTH",List.of("bp","weight"));
        var special=new FoodPlanModels.Input("CHOICE","","","",List.of(
            new FoodPlanModels.Item("mfds_dishes:D606-275000000-0001","",List.of())),"HEALTH",List.of("lipid"));
        plans.save(owner,new FoodPlanModels.Save(UUID.randomUUID(),0L,consent.eventId(),date,List.of(general,health,special)));
        runBrowser("PASS RECIPE SELECTION",java.util.Map.of("SMARTNF_TEST_LOGIN",login,
                "SMARTNF_TEST_OTHER_LOGIN",other,"SMARTNF_TEST_PASSWORD",password,"SMARTNF_TEST_RECIPE_SELECTION","true"));
    }

    @Autowired ShoppingListService shoppingLists;

    @Test void recipeRefineConfirmsAndReloadsBothRecords() throws Exception {
        String login=UUID.randomUUID()+"@example.test", password=UUID.randomUUID()+"Aa9!";
        long member=createMember(login,password);
        recipes.save(member,UUID.randomUUID(),new com.onrender.smartnf.web.MyRecipeService.Snapshot(
                "테스트 두부 요리",2,20,List.of("두부 200g","양파 0.1kg","양파 50g","소금 약간"),
                List.of("두부와 양파를 익힌다.")));
        recipes.save(member,UUID.randomUUID(),new com.onrender.smartnf.web.MyRecipeService.Snapshot(
                "합산 확인 두부 요리",2,20,List.of("두부 200g","양파 0.1kg","양파 50g"),
                List.of("두부와 양파를 익힌다.")));
        recipes.save(member,UUID.randomUUID(),new com.onrender.smartnf.web.MyRecipeService.Snapshot(
                "테스트 채소 요리",1,15,List.of("양파 50g","양파 100mL"),List.of("양파를 익힌다.")));
        runBrowser("PASS RECIPE REFINE",java.util.Map.of("SMARTNF_TEST_LOGIN",login,
                "SMARTNF_TEST_PASSWORD",password,"SMARTNF_RECIPE_REFINE","true"));
    }

    @Test void shoppingVisualAuditUsesOwnedLongList() throws Exception {
        org.junit.jupiter.api.Assumptions.assumeTrue(System.getenv("SMARTNF_SHOPPING_VISUAL_DIR")!=null);
        String login=UUID.randomUUID()+"@example.test", password=UUID.randomUUID()+"Aa9!";
        long owner=createMember(login,password);
        var today=LocalDate.now(ZoneId.of("Asia/Seoul"));
        var items=new java.util.ArrayList<ShoppingListModels.Item>();
        var foods=List.of("양파","두부","토마토 소스","감자","당근","브로콜리","계란","귀리","우유","현미");
        for(int i=0;i<41;i++)items.add(new ShoppingListModels.Item("",foods.get(i%foods.size())+" · 확인용 "+(i+1),new java.math.BigDecimal(100+i)));
        var list=shoppingLists.save(owner,new ShoppingListModels.Save(UUID.randomUUID(),UUID.randomUUID(),0L,
                today.withDayOfMonth(1),today,today,"DAY",items));
        assertEquals(41,shoppingLists.get(owner,list.id()).items().size());
        if ("true".equals(System.getenv("SMARTNF_SHOPPING_ASSERT"))) {
            var later=shoppingLists.save(owner,new ShoppingListModels.Save(UUID.randomUUID(),UUID.randomUUID(),0L,
                today.withDayOfMonth(22),today,today,"DAY",items));
            assertEquals(41,shoppingLists.get(owner,later.id()).items().size());
            jdbc.update("""
                INSERT INTO shopping_product_choices(list_id,entry_no,revision,list_revision,ingredient_name,required_grams,
                product_id,product_name,merchant,pack_grams,unit_price,pack_count,product_url,checked_at,last_request_id,
                last_request_hash,updated_at,quantity_unit,required_amount,package_amount)
                VALUES(?,0,1,?,?,100,'12345','확인용 양파 500g','코스트코 온라인몰',500,3500,1,
                'https://www.costco.co.kr/Foods/Fresh-Foods/Vegetables/Eco-Friendly-Onions-4kg-x-2/p/655046',?,?,'fixture',CURRENT_TIMESTAMP,'g',100,500)
                """,list.id().toString(),list.revision(),items.getFirst().name(),Instant.now().toString(),UUID.randomUUID().toString());
        }
        runBrowser("PASS SHOPPING AUDIT",java.util.Map.of("SMARTNF_TEST_LOGIN",login,
            "SMARTNF_TEST_PASSWORD",password,"SMARTNF_TEST_SHOPPING_ID",list.id().toString(),
            "SMARTNF_TEST_SHOPPING_DATE",list.shoppingDate().toString(),"SMARTNF_TEST_SHOPPING_REVISION",Long.toString(list.revision())));
    }

    private long createMember(String email,String password) {
        var time=Instant.now();
        long id=members.insertMember("Browser test",time);
        members.grantUser(id,time);
        members.insertCredential(id,email,passwordEncoder.encode(password),time);
        return id;
    }

    private void runBrowser(String expected,java.util.Map<String,String> fixture) throws Exception {
        String browser=System.getenv("SMARTNF_HEALTH_TEST_EDGE");
        Assumptions.assumeTrue(browser!=null&&Files.isRegularFile(Path.of(browser)));
        var output=temp.resolve("browser.txt");
        var errors=temp.resolve("browser-errors.txt");
        var script=new ClassPathResource("health-food-browser-check.cjs").getFile().toPath();
        var builder=new ProcessBuilder("node",script.toString(),browser,temp.toString(),"http://127.0.0.1:"+port)
            .redirectOutput(output.toFile()).redirectError(errors.toFile());
        builder.environment().putAll(fixture);
        var process=builder.start();
        try{
            assertTrue(process.waitFor(150,TimeUnit.SECONDS),"Headless browser timeout");
            var result=Files.readString(output).strip();
            assertEquals(0,process.exitValue(),result+"\n"+Files.readString(errors));
            assertEquals(expected,result);
        }finally{if(process.isAlive())process.destroyForcibly();}
    }

    private String text(String path) throws Exception {
        var result=get(path);
        assertEquals(200,result.statusCode(),path);
        return new String(result.body(),StandardCharsets.UTF_8);
    }

    private HttpResponse<byte[]> get(String path) throws Exception {
        return client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).GET().build(),
            HttpResponse.BodyHandlers.ofByteArray());
    }
}
