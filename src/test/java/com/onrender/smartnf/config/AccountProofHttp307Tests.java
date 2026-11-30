package com.onrender.smartnf.config;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.member.*;
import jakarta.servlet.Filter;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class AccountProofHttp307Tests {
    @Test void publicRecoveryRequiresCsrfAndPrivateVerificationRequiresLogin() throws Exception {
        var proofs=new AccountProofService(null,null,null,null){
            @Override public void requestReset(String email){assertEquals("person@example.test",email);}
            @Override public boolean reset(String email,String code,String password,String confirm){
                assertEquals("person@example.test",email);assertEquals("code",code);
                assertEquals("before",password);assertEquals("after",confirm);return false;
            }
        };
        var mail=new AccountMail(null,false,"","");
        try(var context=new AnnotationConfigWebApplicationContext()) {
            context.setServletContext(new MockServletContext());
            context.register(Navigation306SecurityTests.Config.class);
            context.refresh();
            var mvc=MockMvcBuilders.standaloneSetup(new AccountProofController(new CurrentHealthMember(),proofs,mail))
                .addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
            var page=mvc.perform(get("/account/recover")).andReturn();
            assertEquals(200,page.getResponse().getStatus());
            assertTrue(page.getResponse().getHeader("Cache-Control").contains("no-store"));
            var csrf=(CsrfToken)page.getRequest().getAttribute("_csrf");
            String token=csrf.getToken();
            var session=(MockHttpSession)page.getRequest().getSession(false);
            assertEquals(403,mvc.perform(post("/account/recover/request").session(session)
                .param("email","person@example.test")).andReturn().getResponse().getStatus());
            var sent=mvc.perform(post("/account/recover/request").session(session).header(csrf.getHeaderName(),token)
                .param("email","person@example.test")).andReturn().getResponse();
            assertEquals("/account/recover",sent.getRedirectedUrl());
            var mismatch=mvc.perform(post("/account/recover/confirm").session(session).header(csrf.getHeaderName(),token)
                .param("email","person@example.test").param("code","code").param("password","before")
                .param("passwordConfirm","after")).andReturn().getResponse();
            assertEquals("/account/recover",mismatch.getRedirectedUrl());
            var unauthenticated=mvc.perform(post("/mypage/account/verify/request").session(session)
                .header(csrf.getHeaderName(),token).param("currentPassword","dummy")).andReturn().getResponse();
            assertEquals("/login",unauthenticated.getRedirectedUrl());
        }
    }
}
