package com.onrender.smartnf.web;

import java.net.URI;
import java.net.http.*;
import java.util.*;
import javax.net.ssl.SSLSession;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.mock.web.*;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class SmartServicesTests {
    final SmartNavigation navigation=new SmartNavigation();
    final UsernamePasswordAuthenticationToken user=auth("USER"),admin=auth("ADMIN"),organizationAdmin=auth("ORG_ADMIN");
    static UsernamePasswordAuthenticationToken auth(String role) {return new UsernamePasswordAuthenticationToken("test",null,List.of(new SimpleGrantedAuthority("ROLE_"+role)));}
    SmartAssistantController controller() {return new SmartAssistantController(navigation,new SmartAssistantClient("","gemini-test",r->{throw new AssertionError("No external request expected");}));}
    SmartAssistantController.Reply ask(String text) {return controller().reply(user,new SmartAssistantController.Message(text,"/mypage",false),new MockHttpSession()).getBody();}
    @Test void sharedPersonalMenuAndRoleBoundary() {
        assertEquals(10,navigation.myPage().size());
        assertTrue(navigation.myPage().stream().anyMatch(p->p.href().equals("/mypage/recipes")));
        assertTrue(navigation.myPage().stream().anyMatch(p->p.href().equals("/mypage/health/manage")));
        assertEquals("/mypage/health/manage",ask("건강관리 열어줘").pages().getFirst().href());
        assertTrue(navigation.allowed(user).stream().noneMatch(SmartNavigation.Page::admin));
        assertFalse(navigation.isAdmin(organizationAdmin));assertTrue(navigation.isAdmin(admin));
        assertTrue(navigation.allowed(admin).stream().anyMatch(p->p.href().equals("/admin/recipe-photos")));
        assertEquals("dashboard",navigation.current("/mypage",navigation.allowed(user)).id());
        assertEquals("care",navigation.current("/mypage#care",navigation.allowed(user)).id());
        assertNull(navigation.current("https://evil.invalid/mypage",navigation.allowed(user)));
    }
    @Test void explicitNavigationButQuestionsAndMutationsStayGuidance() {
        var direct=ask("내 레시피 열어줘");assertEquals("NAVIGATE",direct.action());assertEquals("recipes",direct.pages().getFirst().id());
        assertEquals("CHOICES",ask("거래명세서는 어디에 올려?").action());
        var mutation=ask("결제해줘 화면 열어줘");assertEquals("CHOICES",mutation.action());assertTrue(mutation.text().contains("실행하지 않습니다"));
        assertEquals("care",ask("오늘 혈압 기록할래").pages().getFirst().id());
        assertEquals(2,ask("식단").pages().size());
    }
    @Test void adminNotOfferedToUsersAndUnregisteredPathNotTrusted() {
        assertTrue(ask("관리자 열어줘").pages().isEmpty());
        var reply=controller().reply(user,new SmartAssistantController.Message("이 화면에서 뭘 할 수 있어?","/nonexistent",false),new MockHttpSession()).getBody();
        assertTrue(reply.text().contains("등록되지"));assertTrue(reply.pages().isEmpty());
    }
    @Test void currentPageHelpAndNoStore() {
        var response=controller().reply(user,new SmartAssistantController.Message("여기서 어떻게 해?","/mypage/recipes",false),new MockHttpSession());
        assertTrue(response.getHeaders().getCacheControl().contains("no-store"));assertTrue(response.getBody().text().contains("맛을 평가"));
        assertTrue(controller().catalogue(user).getHeaders().getCacheControl().contains("no-store"));
    }
    @Test void validationAuthenticationAndBoundedRequestRate() {
        assertEquals(HttpStatus.UNAUTHORIZED,assertThrows(ResponseStatusException.class,()->controller().catalogue(null)).getStatusCode());
        assertThrows(ResponseStatusException.class,()->controller().catalogue(organizationAdmin));
        assertEquals(HttpStatus.BAD_REQUEST,assertThrows(ResponseStatusException.class,()->ask("x".repeat(501))).getStatusCode());
        var c=controller();var session=new MockHttpSession();for(int i=0;i<20;i++)c.reply(user,new SmartAssistantController.Message("도움","",false),session);
        assertEquals(HttpStatus.TOO_MANY_REQUESTS,assertThrows(ResponseStatusException.class,()->c.reply(user,new SmartAssistantController.Message("도움","",false),session)).getStatusCode());
    }
    @Test void explicitAiOptInOnlyAndUnavailableIsNotSuccess() {
        var c=controller();
        var reply=c.reply(user,new SmartAssistantController.Message("작업 순서를 자세히 정리","/mypage",true),new MockHttpSession()).getBody();
        assertEquals("GUIDE",reply.source());assertTrue(reply.text().contains("이용할 수 없습니다"));
        var noKey=new SmartAssistantClient("","gemini-test",r->{throw new AssertionError();});assertFalse(noKey.configured());
    }
    @Test void aiRequestContainsOnlyExplicitMessageAndPublicHelpAndFiltersUnknownIds() throws Exception {
        var requests=new ArrayList<HttpRequest>();
        String output="{\"text\":\"메뉴를 선택해 주세요.\",\"ids\":[\"admin\",\"recipes\",\"https://evil.invalid\"]}";
        var json=JsonMapper.builder().build();String body=json.writeValueAsString(Map.of("candidates",List.of(Map.of("finishReason","STOP","content",Map.of("parts",List.of(Map.of("text",output)))))));
        var ai=new SmartAssistantClient("synthetic-key","gemini-test",r->{requests.add(r);return response(200,body,r);});
        var answer=ai.answer("사용법을 정리","recipes",navigation.allowed(user));
        assertEquals(List.of("recipes"),answer.ids());assertEquals(1,requests.size());
        var request=requests.getFirst();assertTrue(request.timeout().get().getSeconds()<=12);
        assertEquals("synthetic-key",request.headers().firstValue("x-goog-api-key").orElseThrow());
        assertFalse(request.uri().toString().contains("synthetic-key"));
        var encoded=new StringBuilder();var done=new java.util.concurrent.CompletableFuture<Void>();
        request.bodyPublisher().orElseThrow().subscribe(new java.util.concurrent.Flow.Subscriber<java.nio.ByteBuffer>() {
            public void onSubscribe(java.util.concurrent.Flow.Subscription s){s.request(Long.MAX_VALUE);}
            public void onNext(java.nio.ByteBuffer b){byte[] v=new byte[b.remaining()];b.get(v);encoded.append(new String(v,java.nio.charset.StandardCharsets.UTF_8));}
            public void onError(Throwable t){done.completeExceptionally(t);}public void onComplete(){done.complete(null);}
        });done.get();
        assertFalse(encoded.toString().contains("memberId"));assertFalse(encoded.toString().contains("/admin"));assertFalse(encoded.toString().contains("history"));
        assertTrue(encoded.toString().contains("사용법을 정리"));
    }
    @Test void upstreamFailuresAndMalformedOrTruncatedAiOutputUseFallback() {
        for(String body:List.of("not-json","{}","{\"candidates\":[{\"finishReason\":\"MAX_TOKENS\"}]}")) {
            var ai=new SmartAssistantClient("fake","gemini-test",r->response(200,body,r));assertNull(ai.answer("도움","",navigation.allowed(user)));
        }
        var ai=new SmartAssistantClient("fake","gemini-test",r->response(429,"quota",r));assertNull(ai.answer("도움","",navigation.allowed(user)));
    }
    @Test void allAdminPagesRequireSiteRoleBeforeQueries() {
        var jdbc=new JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){throw new AssertionError("must reject before DB");}};
        var controller=new SmartAdminController(navigation,jdbc);
        for(var auth:Arrays.asList(user,organizationAdmin,null))assertEquals(HttpStatus.FORBIDDEN,
            assertThrows(ResponseStatusException.class,()->controller.page(auth,new MockHttpServletRequest("GET","/admin"),new MockHttpServletResponse(),new ExtendedModelMap())).getStatusCode());
    }
    @Test void adminHubUsesAggregateOnlyAndDatabaseFailureNotZero() {
        var sqls=new ArrayList<String>();var jdbc=new JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){sqls.add(sql);return type.cast(7L);}};
        var controller=new SmartAdminController(navigation,jdbc);
        for(String path:List.of("/admin","/admin/health","/admin/recipes","/admin/business")) {
            var model=new ExtendedModelMap();var response=new MockHttpServletResponse();
            assertEquals("admin/hub",controller.page(admin,new MockHttpServletRequest("GET",path),response,model));
            assertEquals("no-store",response.getHeader("Cache-Control"));assertFalse(((List<?>)model.get("adminLinks")).isEmpty());
        }
        assertTrue(sqls.stream().allMatch(s->s.startsWith("SELECT COUNT(")));
        assertTrue(sqls.stream().anyMatch(s->s.contains("health_profile_versions")));
        assertTrue(sqls.stream().anyMatch(s->s.contains("b2b_approval_request")));
        var broken=new JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){throw new org.springframework.dao.DataAccessResourceFailureException("private DB error");}};
        var model=new ExtendedModelMap();new SmartAdminController(navigation,broken).page(admin,new MockHttpServletRequest("GET","/admin"),new MockHttpServletResponse(),model);
        assertTrue(((List<?>)model.get("adminMetrics")).toString().contains("조회 불가"));assertFalse(model.toString().contains("private DB error"));
    }
    private static HttpResponse<String> response(int status,String body,HttpRequest request) {
        return new HttpResponse<>() {
            public int statusCode(){return status;}public HttpRequest request(){return request;}public Optional<HttpResponse<String>> previousResponse(){return Optional.empty();}
            public HttpHeaders headers(){return HttpHeaders.of(Map.of(),(k,v)->true);}public String body(){return body;}public Optional<SSLSession> sslSession(){return Optional.empty();}
            public URI uri(){return request.uri();}public HttpClient.Version version(){return HttpClient.Version.HTTP_1_1;}
        };
    }
}
