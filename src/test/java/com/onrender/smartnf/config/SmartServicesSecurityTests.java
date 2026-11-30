package com.onrender.smartnf.config;

import com.onrender.smartnf.web.*;

import jakarta.servlet.Filter;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.context.annotation.*;
import org.springframework.mock.web.*;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.core.userdetails.User;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** Runs the application's actual SecurityConfig, not a copied authorization policy. */
class SmartServicesSecurityTests {
 @Configuration @EnableWebSecurity static class TestConfig {
  @Bean UserDetailsService users(){return new InMemoryUserDetailsManager(User.withUsername("fixture").password("{noop}unused").roles("USER").build());}
  @Bean SecurityFilterChain chain(HttpSecurity http,org.springframework.context.ApplicationContext context)throws Exception {
   return new com.onrender.smartnf.config.SecurityConfig().securityFilterChain(http,
    context.getBeanProvider(org.springframework.security.oauth2.client.registration.ClientRegistrationRepository.class),
    null,null,null,null,null,null,null,new org.springframework.jdbc.core.JdbcTemplate());
  }
 }
 @Test void actualSecurityFilterRestrictsAllAdminRoutesAndRequiresCsrfOnAssistant()throws Exception {
  try(var context=new AnnotationConfigWebApplicationContext()){
   context.setServletContext(new MockServletContext());context.register(TestConfig.class);context.refresh();
   var nav=new SmartNavigation();var jdbc=new org.springframework.jdbc.core.JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){return type.cast(3L);}};
   var mvc=MockMvcBuilders.standaloneSetup(new SmartAdminController(nav,jdbc),new SmartAssistantController(nav,new SmartAssistantClient("","gemini-test")))
       .addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
   assertEquals(302,mvc.perform(get("/api/me/navigation")).andReturn().getResponse().getStatus());
   var user=session("USER");var admin=session("ADMIN");var organizationAdmin=session("USER","ORG_ADMIN");
   for(String route:new String[]{"/admin","/admin/health","/admin/recipes","/admin/business","/admin/recipe-photos"}){
    assertEquals(403,mvc.perform(get(route).session(user)).andReturn().getResponse().getStatus(),route);
    assertEquals(403,mvc.perform(get(route).session(organizationAdmin)).andReturn().getResponse().getStatus(),route);
   }
   for(String route:new String[]{"/admin","/admin/health","/admin/recipes","/admin/business"})
    assertEquals(200,mvc.perform(get(route).session(admin)).andReturn().getResponse().getStatus(),route);
   String body="{\"message\":\"내 레시피 열어줘\",\"current\":\"/mypage\",\"useAi\":false}";
   assertEquals(403,mvc.perform(post("/api/me/assistant").session(user).contentType("application/json").content(body)).andReturn().getResponse().getStatus());
   var prepared=mvc.perform(get("/api/me/navigation").session(user)).andReturn();
   var csrf=(org.springframework.security.web.csrf.CsrfToken)prepared.getRequest().getAttribute("_csrf");
   var response=mvc.perform(post("/api/me/assistant").session(user).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(body)).andReturn().getResponse();
   assertEquals(200,response.getStatus());assertTrue(response.getContentAsString().contains("NAVIGATE"));
   assertTrue(response.getHeader("Cache-Control").contains("no-store"));
  }finally{SecurityContextHolder.clearContext();}
 }
 private static MockHttpSession session(String...roles){
  var context=SecurityContextHolder.createEmptyContext();
  context.setAuthentication(new org.springframework.security.authentication.UsernamePasswordAuthenticationToken("fixture",null,
    java.util.Arrays.stream(roles).map(r->new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_"+r)).toList()));
  var session=new MockHttpSession();session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,context);return session;
 }
}
