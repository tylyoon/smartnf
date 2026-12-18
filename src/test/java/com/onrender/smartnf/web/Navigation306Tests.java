package com.onrender.smartnf.web;

import java.nio.file.*;
import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.web.csrf.DefaultCsrfToken;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.web.server.ResponseStatusException;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.FileTemplateResolver;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;

class Navigation306Tests {
    static Authentication auth(String role) {return new UsernamePasswordAuthenticationToken("fixture",null,List.of(new SimpleGrantedAuthority("ROLE_"+role)));}
    @org.junit.jupiter.api.io.TempDir Path catalogDirectory;
    final SmartNavigation navigation=new SmartNavigation();
    SmartAdminController controller(){return new SmartAdminController(navigation,new JdbcTemplate(){
        @Override public <T>T queryForObject(String sql,Class<T> type){return type.cast(3L);}
    });}
    @Test void referenceDataRequiresSiteAdminEvenWhenCalledWithoutSecurityFilter() {
        var admin=new SmartAdminController(navigation,new JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){throw new AssertionError("Packaged reference resources must not query DB");}});
        for(Authentication user:Arrays.asList(null,auth("USER"),auth("ORG_ADMIN")))
            assertEquals(403,assertThrows(ResponseStatusException.class,()->admin.referenceData(user,new MockHttpServletResponse(),new ExtendedModelMap())).getStatusCode().value());
        var response=new MockHttpServletResponse();var model=new ExtendedModelMap();
        assertEquals("admin/health-reference-data",admin.referenceData(auth("ADMIN"),response,model));
        assertEquals("no-store",response.getHeader("Cache-Control"));assertEquals("/admin/health",model.get("adminPath"));
    }
    @Test void healthAdminLinksReferenceDataAndBusinessAdminDoesNot() {
        for(String path:List.of("/admin/health","/admin/business")) {
            var model=new ExtendedModelMap();controller().page(auth("ADMIN"),new MockHttpServletRequest("GET",path),new MockHttpServletResponse(),model);
            var pages=(List<?>)model.get("adminLinks");boolean found=pages.stream().anyMatch(p->((SmartNavigation.Page)p).id().equals("admin-reference-data"));
            assertEquals(path.equals("/admin/health"),found);
        }
    }
    @Test void assistantRecognizesNewBusinessLabelAndAdminOnlyReferenceData() {
        var assistant=new SmartAssistantController(navigation,new SmartAssistantClient("","gemini-test",r->{throw new AssertionError("No AI call");}));
        for(String text:List.of("식자재 탐색 열어줘","식자재 상품·견적 열어줘")) {
            var reply=assistant.reply(auth("USER"),new SmartAssistantController.Message(text,"/preview/business",false),new MockHttpSession()).getBody();
            assertEquals("NAVIGATE",reply.action());assertEquals("식자재 상품·견적",reply.pages().getFirst().label());assertEquals("/preview/business/shop",reply.pages().getFirst().href());
        }
        var privileged=assistant.reply(auth("ADMIN"),new SmartAssistantController.Message("기준 데이터 관리 열어줘","/admin/health",false),new MockHttpSession()).getBody();
        assertEquals("NAVIGATE",privileged.action());assertEquals("/admin/health/reference-data",privileged.pages().getFirst().href());
        for(String text:List.of("기준 데이터 관리 열어줘","헬스케어 데이터 운영 열어줘")) {
            var denied=assistant.reply(auth("USER"),new SmartAssistantController.Message(text,"/mypage",false),new MockHttpSession()).getBody();
            assertTrue(denied.text().contains("관리자 권한"));assertTrue(denied.pages().isEmpty());
        }
        assertTrue(navigation.allowed(auth("USER")).stream().noneMatch(p->p.id().equals("admin-reference-data")));
    }
    @Test void navigationUsesACommonOrderRouteAndPersonalSequence() {
        var user=auth("USER");
        var allowed=navigation.allowed(user);
        assertEquals("/mypage/health/edit",navigation.current("/health/info",allowed).href());
        assertEquals("health-edit",navigation.current("/mypage/health/edit",allowed).id());
        assertEquals("health-management",navigation.current("/preview/health/info",allowed).id());
        assertEquals("/mypage/health/manage",navigation.current("/preview/health/info#guide",allowed).href());
        assertEquals("MY",navigation.current("/mypage/health/manage#guide",allowed).group());
        assertEquals("발주 관리",navigation.current("/preview/business/orders",allowed).label());
        assertEquals("재고·입출고 관리",navigation.current("/preview/business/purchase",allowed).label());
        assertEquals(List.of("health-edit","recommend","recipes","simulator","plans","meals","shopping","feedback"),
                navigation.personalFlow().stream().map(SmartNavigation.Page::id).toList());
    }
    @Test void oldDataBookmarkRedirectsAndExistingShopRouteIsRetained() {
        var preview=new PreviewController();assertEquals("redirect:/admin/health/reference-data",preview.screen("business","data"));
        assertEquals("preview/business/shop",preview.screen("business","shop"));
        assertThrows(ResponseStatusException.class,()->preview.screen("business","unknown"));
    }
    @Test void actualTemplatesRenderMenusAndPackagedReferenceSources() throws Exception {
        var output=Path.of(System.getProperty("smartnf.verify306.dir","build/verification306"));Files.createDirectories(output);
        var resolver=new FileTemplateResolver();resolver.setPrefix("src/main/resources/templates/");resolver.setSuffix(".html");resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");resolver.setCacheable(false);
        var engine=new SpringTemplateEngine();engine.setTemplateResolver(resolver);
        var servlet=new MockServletContext();var request=new MockHttpServletRequest(servlet,"GET","/admin/health/reference-data");request.setServletPath("/admin/health/reference-data");
        var context=new WebContext(JakartaServletWebApplication.buildApplication(servlet).buildExchange(request,new MockHttpServletResponse()),Locale.KOREAN);
        context.setVariable("_csrf",new DefaultCsrfToken("X-CSRF-TOKEN","_csrf","fixture-token"));context.setVariable("smartnfAccountKey","member:12");context.setVariable("smartnfDisplayName","테스트 관리자");context.setVariable("smartIsSiteAdmin",true);
        var model=new ExtendedModelMap();
        var dataController=new SmartAdminController(navigation,new JdbcTemplate(),new NutritionCatalogVersions(catalogDirectory.toString()));
        dataController.referenceData(auth("ADMIN"),new MockHttpServletResponse(),model);model.forEach(context::setVariable);
        String reference=engine.process("admin/health-reference-data",context);
        assertTrue(reference.contains("기준 데이터 관리"));assertTrue(reference.contains("현재 기준 자료"));assertTrue(reference.contains("selection-guide-20261027.3"));
        assertTrue(reference.contains("등록 및 검증"));assertTrue(reference.contains("fixture-token"));
        assertFalse(reference.contains("business-alerts.js"));assertFalse(reference.contains("business-events.js"));assertFalse(reference.contains("id=\"alert-org\""));
        Files.writeString(output.resolve("reference-data.html"),reference);
        for(String page:List.of("business","business/shop","business/orders","business/partners","business/purchase","business/documents","business/operations","business/jobs","business/integrations","business/payment")) {
            String html=engine.process("preview/"+page,context);assertTrue(html.contains("href=\"/preview/business/shop\""),page);
            assertFalse(html.contains("href=\"/preview/business/data\""),page);assertFalse(html.contains("헬스케어 데이터 운영"),page);assertFalse(html.contains("식자재 탐색"),page);
            Files.writeString(output.resolve(page.replace('/','_')+".html"),html);
        }
        var hubModel=new ExtendedModelMap();controller().page(auth("ADMIN"),new MockHttpServletRequest("GET","/admin/health"),new MockHttpServletResponse(),hubModel);hubModel.forEach(context::setVariable);
        String health=engine.process("admin/hub",context);assertTrue(health.contains("href=\"/admin/health/reference-data\""));Files.writeString(output.resolve("admin-health.html"),health);
    }
}
