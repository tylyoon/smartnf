package com.onrender.smartnf.config;

import com.onrender.smartnf.web.*;
import jakarta.servlet.http.*;
import java.io.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.mock.web.*;
import org.springframework.security.web.csrf.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.FileTemplateResolver;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;

/** Reproduces the real anonymous-home/deferred-CSRF/response-commit failure. */
class HomeCsrfTimingTests {
    static class StrictRequest extends MockHttpServletRequest {
        final MockHttpServletResponse response;
        StrictRequest(MockServletContext sc,MockHttpServletResponse response) {super(sc,"GET","/");this.response=response;}
        @Override public HttpSession getSession(boolean create) {
            if(create&&super.getSession(false)==null&&response.isCommitted())
                throw new IllegalStateException("Cannot create a session after the response has been committed");
            return super.getSession(create);
        }
    }
    static SpringTemplateEngine engine() {
        var resolver=new FileTemplateResolver();resolver.setPrefix("src/main/resources/templates/");resolver.setSuffix(".html");resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");
        var engine=new SpringTemplateEngine();engine.setTemplateResolver(resolver);return engine;
    }
    static void render(HttpServletRequest request,HttpServletResponse response,Map<String,Object> model)throws Exception {
        response.setCharacterEncoding("UTF-8");
        var app=JakartaServletWebApplication.buildApplication(request.getServletContext());
        var context=new WebContext(app.buildExchange(request,response),Locale.KOREAN);
        model.forEach(context::setVariable);context.setVariable("_csrf",request.getAttribute("_csrf"));
        context.setVariable("smartnfAccountKey","anonymous");context.setVariable("smartnfDisplayName","");context.setVariable("smartIsSiteAdmin",false);
        // Force the same early response commit as a servlet buffer on the long home page.
        var writer=new Writer(){
            int written;
            public void write(char[] chars,int offset,int length)throws IOException {
                response.getWriter().write(chars,offset,length);written+=length;if(written>1024)response.flushBuffer();
            }
            public void flush()throws IOException{response.getWriter().flush();}public void close(){}
        };
        engine().process("home",context,writer);
    }
    static void deferred(StrictRequest request,MockHttpServletResponse response) {
        var deferred=new HttpSessionCsrfTokenRepository().loadDeferredToken(request,response);
        CsrfToken token=new CsrfToken(){
            public String getHeaderName(){return "X-CSRF-TOKEN";}public String getParameterName(){return "_csrf";}
            public String getToken(){return deferred.get().getToken();}
        };
        request.setAttribute(CsrfToken.class.getName(),token);request.setAttribute("_csrf",token);
    }
    @Test void oldLateFooterAccessReproducesTheUploadedFailure() {
        var sc=new MockServletContext();var response=new MockHttpServletResponse();var request=new StrictRequest(sc,response);deferred(request,response);
        assertNull(request.getSession(false));
        var error=assertThrows(Exception.class,()->render(request,response,Map.of()));
        Throwable root=error;while(root.getCause()!=null)root=root.getCause();
        assertInstanceOf(IllegalStateException.class,root);assertTrue(root.getMessage().contains("response has been committed"));assertTrue(response.isCommitted());
    }
    @Test void earlyModelPreparationRendersLongAnonymousHomeWithNoExistingSession()throws Exception {
        var sc=new MockServletContext();var response=new MockHttpServletResponse();var request=new StrictRequest(sc,response);deferred(request,response);
        assertNull(request.getSession(false));new SmartNavigationAdvice(new SmartNavigation()).prepareHtmlCsrf(request);
        assertNotNull(request.getSession(false));assertFalse(response.isCommitted());render(request,response,Map.of());
        var html=response.getContentAsString();assertTrue(html.contains("건강한 식생활부터"));assertTrue(html.contains("smartnf-chat-root"));assertTrue(html.contains("name=\"_csrf\""));
    }
    @Test void controllerAdviceRunsBeforeActualSecurityHomeViewAndKeepsCsrfEnforcement()throws Exception {
        try(var context=new AnnotationConfigWebApplicationContext()){
            context.setServletContext(new MockServletContext());context.register(SmartServicesSecurityTests.TestConfig.class);context.refresh();
            var nav=new SmartNavigation();var assistant=new SmartAssistantController(nav,new SmartAssistantClient("","gemini-test"));
            var mvc=MockMvcBuilders.standaloneSetup(new HomeController(),assistant)
                .setControllerAdvice(new SmartNavigationAdvice(nav))
                .setViewResolvers((viewName,locale)->new org.springframework.web.servlet.view.AbstractView(){
                    protected void renderMergedOutputModel(Map<String,Object> model,HttpServletRequest req,HttpServletResponse res)throws Exception {
                        assertNotNull(req.getSession(false),"session must exist BEFORE HTML output");
                        HomeCsrfTimingTests.render(req,res,model);
                    }
                }).addFilters(context.getBean("springSecurityFilterChain",jakarta.servlet.Filter.class)).build();
            var home=mvc.perform(get("/")).andReturn();assertEquals(200,home.getResponse().getStatus());assertTrue(home.getResponse().getContentAsString().contains("smartnf-chat-root"));
            var token=(CsrfToken)home.getRequest().getAttribute("_csrf");assertNotNull(token);assertNotNull(home.getRequest().getSession(false));
            // An anonymous API still needs login, and an unsafe request without CSRF is rejected.
            assertEquals(403,mvc.perform(post("/api/me/assistant").session((MockHttpSession)home.getRequest().getSession(false)).contentType("application/json").content("{}"))
                .andReturn().getResponse().getStatus());
        }finally{SecurityContextHolder.clearContext();}
    }
    @Test void apiAndErrorDispatchDoNotForceTokenOrCreateSessions() {
        var request=new MockHttpServletRequest("GET","/api/places/config");
        request.setAttribute(CsrfToken.class.getName(),new CsrfToken(){public String getHeaderName(){return "X-CSRF-TOKEN";}public String getParameterName(){return "_csrf";}public String getToken(){throw new AssertionError("must stay deferred");}});
        var advice=new SmartNavigationAdvice(new SmartNavigation());advice.prepareHtmlCsrf(request);assertNull(request.getSession(false));
        request.setRequestURI("/error");request.setDispatcherType(jakarta.servlet.DispatcherType.ERROR);advice.prepareHtmlCsrf(request);assertNull(request.getSession(false));
    }
}
