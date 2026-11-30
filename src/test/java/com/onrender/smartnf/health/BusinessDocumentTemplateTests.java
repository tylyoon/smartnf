package com.onrender.smartnf.health;

import java.util.Locale;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.web.csrf.DefaultCsrfToken;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.exceptions.TemplateInputException;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;
import org.thymeleaf.templateresolver.StringTemplateResolver;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;

/** Executes the real server template parser, beyond the client-side DOM doubles. */
class BusinessDocumentTemplateTests {
    @Test void documentPageAndSharedFragmentsRenderWithCsrf() {
        var resolver=new ClassLoaderTemplateResolver();
        resolver.setPrefix("templates/");resolver.setSuffix(".html");
        resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");
        var engine=new SpringTemplateEngine();engine.setTemplateResolver(resolver);
        var servletContext=new MockServletContext();
        var request=new MockHttpServletRequest(servletContext,"GET","/preview/business/documents");
        request.setServletPath("/preview/business/documents");
        var app=JakartaServletWebApplication.buildApplication(servletContext);
        var context=new WebContext(app.buildExchange(request,new MockHttpServletResponse()),Locale.KOREAN);
        context.setVariable("_csrf",new DefaultCsrfToken("X-CSRF-TOKEN","_csrf","synthetic-token"));
        context.setVariable("smartnfAccountKey","member:1");context.setVariable("smartnfDisplayName","테스트");
        var html=engine.process("preview/business/documents",context);
        assertTrue(html.contains("<option value=\"KRW\">"));
        assertTrue(html.contains("문서 전체 금액 대조"));
        assertTrue(html.contains("synthetic-token"));
        assertFalse(html.contains("</option value="));
    }
    @Test void malformedOptionClosingTagIsRejectedByServerParser() {
        var engine=new TemplateEngine();
        var resolver=new StringTemplateResolver();resolver.setTemplateMode("HTML");
        engine.setTemplateResolver(resolver);
        assertThrows(TemplateInputException.class,()->engine.process(
            "<select><option value=\"\">미확인</option value=\"KRW\">원</option></select>",new Context()));
    }
}
