package com.onrender.smartnf.config;

import com.onrender.smartnf.web.*;
import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import java.nio.file.Path;
import jakarta.servlet.Filter;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.context.annotation.*;
import org.springframework.mock.web.*;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.core.userdetails.User;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class Navigation306SecurityTests {
    @org.junit.jupiter.api.io.TempDir Path catalogDirectory;
    @Configuration @EnableWebSecurity static class Config {
        @Bean UserDetailsService users(){return new InMemoryUserDetailsManager(User.withUsername("fixture").password("{noop}unused").roles("USER").build());}
        @Bean SecurityFilterChain chain(HttpSecurity http,org.springframework.context.ApplicationContext context)throws Exception {
            return new SecurityConfig().securityFilterChain(http,context.getBeanProvider(org.springframework.security.oauth2.client.registration.ClientRegistrationRepository.class),null,null,null,null,null,null,null,new org.springframework.jdbc.core.JdbcTemplate());
        }
    }
    static MockHttpSession session(String... roles) {
        var context=SecurityContextHolder.createEmptyContext();context.setAuthentication(new org.springframework.security.authentication.UsernamePasswordAuthenticationToken("fixture",null,Arrays.stream(roles).map(r->new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_"+r)).toList()));
        var session=new MockHttpSession();session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,context);return session;
    }
    @Test void actualSecurityProtectsDestinationAndOldPublicBookmarkRedirectsSafely()throws Exception {
        try(var context=new AnnotationConfigWebApplicationContext()) {
            context.setServletContext(new MockServletContext());context.register(Config.class);context.refresh();
            var mvc=MockMvcBuilders.standaloneSetup(new PreviewController(),new SmartAdminController(new SmartNavigation(),new org.springframework.jdbc.core.JdbcTemplate()))
                    .addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
            var anonymous=mvc.perform(get("/admin/health/reference-data")).andReturn().getResponse();assertEquals(302,anonymous.getStatus());assertEquals("/login",anonymous.getRedirectedUrl());
            for(String[] roles:new String[][]{{"USER"},{"USER","ORG_ADMIN"}})
                assertEquals(403,mvc.perform(get("/admin/health/reference-data").session(session(roles))).andReturn().getResponse().getStatus());
            var allowed=mvc.perform(get("/admin/health/reference-data").session(session("ADMIN"))).andReturn().getResponse();assertEquals(200,allowed.getStatus());assertEquals("no-store",allowed.getHeader("Cache-Control"));
            var old=mvc.perform(get("/preview/business/data")).andReturn().getResponse();assertEquals(302,old.getStatus());assertEquals("/admin/health/reference-data",old.getRedirectedUrl());assertFalse(old.getContentAsString().contains("식품 영양"));
            assertEquals(200,mvc.perform(get("/preview/business/shop")).andReturn().getResponse().getStatus());
        } finally {SecurityContextHolder.clearContext();}
    }
    @Test void readonlyPageHasNoPostHandlerEvenForAdminWithValidCsrf()throws Exception {
        try(var context=new AnnotationConfigWebApplicationContext()) {
            context.setServletContext(new MockServletContext());context.register(Config.class);context.refresh();
            var mvc=MockMvcBuilders.standaloneSetup(new SmartAdminController(new SmartNavigation(),new org.springframework.jdbc.core.JdbcTemplate())).addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
            var admin=session("ADMIN");var prepared=mvc.perform(get("/admin/health/reference-data").session(admin)).andReturn();var csrf=(org.springframework.security.web.csrf.CsrfToken)prepared.getRequest().getAttribute("_csrf");
            assertEquals(405,mvc.perform(post("/admin/health/reference-data").session(admin).header(csrf.getHeaderName(),csrf.getToken())).andReturn().getResponse().getStatus());
        } finally {SecurityContextHolder.clearContext();}
    }
    @Test void catalogOperationsRequireSiteAdminAndCsrfIncludingMultipartForm() throws Exception {
        try(var context=new AnnotationConfigWebApplicationContext()) {
            context.setServletContext(new MockServletContext());context.register(Config.class);context.refresh();
            var catalog=new NutritionCatalogVersions(catalogDirectory.toString());
            var controller=new SmartAdminController(new SmartNavigation(),new org.springframework.jdbc.core.JdbcTemplate(),catalog);
            var mvc=MockMvcBuilders.standaloneSetup(controller)
                    .addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
            String page="/admin/health/reference-data";
            var upload=new MockMultipartFile("package","fixture.zip","application/zip",new byte[]{1,2,3});
            for(var role:List.of("USER","ADMIN")) {
                var session=session(role);
                var first=mvc.perform(get(page).session(session)).andReturn();
                var csrf=(org.springframework.security.web.csrf.CsrfToken)first.getRequest().getAttribute("_csrf");
                assertEquals(403,mvc.perform(multipart(page+"/register").file(upload).session(session)).andReturn().getResponse().getStatus());
                var withToken=mvc.perform(multipart(page+"/register").file(upload).session(session)
                        .param(csrf.getParameterName(),csrf.getToken())).andReturn();
                assertEquals(role.equals("ADMIN")?302:403,withToken.getResponse().getStatus());

                var publish=mvc.perform(post(page+"/publish").session(session)
                        .param(csrf.getParameterName(),csrf.getToken()).param("version","unknown")).andReturn();
                assertEquals(role.equals("ADMIN")?302:403,publish.getResponse().getStatus());
                assertEquals(403,mvc.perform(post(page+"/restore").session(session)).andReturn().getResponse().getStatus());
            }
            assertEquals(List.of("REJECTED"),catalog.registry().history().stream().map(NutritionCatalogVersions.Event::action).toList());
            assertTrue(catalog.registry().reviews().isEmpty());
        } finally {SecurityContextHolder.clearContext();}
    }

}
