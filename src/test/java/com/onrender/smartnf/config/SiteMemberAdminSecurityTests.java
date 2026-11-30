package com.onrender.smartnf.config;

import com.onrender.smartnf.member.*;
import com.onrender.smartnf.web.*;
import com.onrender.smartnf.health.CurrentHealthMember;
import jakarta.servlet.Filter;
import java.util.*;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.context.annotation.*;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.core.userdetails.*;
import org.springframework.mock.web.*;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import tools.jackson.databind.json.JsonMapper;

class SiteMemberAdminSecurityTests {
 @Configuration @EnableWebSecurity @EnableTransactionManagement static class TestConfig {
  static SiteAdminTestStore store;
  @Bean SiteMemberAdminService service(){return store.service;}
  @Bean PlatformTransactionManager transactions(){return new DataSourceTransactionManager(store.source);}
  @Bean UserDetailsService users(){return new InMemoryUserDetailsManager(User.withUsername("fixture").password("{noop}unused").roles("USER").build());}
  @Bean SecurityFilterChain chain(HttpSecurity http,org.springframework.context.ApplicationContext context)throws Exception {
   return new SecurityConfig().securityFilterChain(http,context.getBeanProvider(org.springframework.security.oauth2.client.registration.ClientRegistrationRepository.class),null,null,null,null,null,null,null,store.jdbc);
  }
 }
 SiteAdminTestStore db;AnnotationConfigWebApplicationContext context;MockMvc mvc;MockHttpSession admin;CsrfToken csrf;
 final JsonMapper json=JsonMapper.builder().build();
 @BeforeEach void setup()throws Exception {
  db=new SiteAdminTestStore();TestConfig.store=db;context=new AnnotationConfigWebApplicationContext();context.setServletContext(new MockServletContext());context.register(TestConfig.class);context.refresh();
  var nav=new SmartNavigation();var service=context.getBean(SiteMemberAdminService.class);
  mvc=MockMvcBuilders.standaloneSetup(new SiteMemberAdminController(service,nav,new CurrentHealthMember()))
    .setControllerAdvice(new SiteMemberAdminErrors(),new SmartNavigationAdvice(nav))
    .setViewResolvers((name,locale)->new org.springframework.web.servlet.view.AbstractView(){protected void renderMergedOutputModel(Map<String,Object> model,jakarta.servlet.http.HttpServletRequest request,jakarta.servlet.http.HttpServletResponse response)throws Exception{response.getWriter().write(name);}})
    .addFilters(context.getBean("springSecurityFilterChain",Filter.class)).build();
  admin=session(12);var page=mvc.perform(get("/admin/members").session(admin)).andReturn();assertEquals(200,page.getResponse().getStatus());csrf=(CsrfToken)page.getRequest().getAttribute("_csrf");
 }
 @AfterEach void close(){context.close();SecurityContextHolder.clearContext();}
 MockHttpSession session(long id){var security=SecurityContextHolder.createEmptyContext();security.setAuthentication(db.authentication(id));var s=new MockHttpSession();s.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,security);return s;}
 String sendJson(String route,Object body)throws Exception {
  var response=mvc.perform(post(route).session(admin).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(json.writeValueAsString(body))).andReturn().getResponse();assertEquals(200,response.getStatus(),response.getContentAsString());return response.getContentAsString();
 }
 Map<String,Object> change(long id,boolean grant){return Map.of("targetId",id,"expectedVersion",0,"expectedAdmin",!grant,"grant",grant,"reason","운영 담당자 변경");}
 String preview(long id,boolean grant)throws Exception {return json.readTree(sendJson("/api/admin/members/role-preview",change(id,grant))).path("token").asText();}
 Map<String,Object> confirmation(String token,long id){return Map.of("token",token,"confirmation",Long.toString(id),"confirmed",true);}
 @Test void anonymousUserAndOrganizationAdminCannotUseNewRoutes()throws Exception {
  for(String path:List.of("/admin/members","/admin/audit","/api/admin/members","/api/admin/member-audit")){
   assertEquals(302,mvc.perform(get(path)).andReturn().getResponse().getStatus());assertEquals(403,mvc.perform(get(path).session(session(14))).andReturn().getResponse().getStatus());
  }
  var auth=db.authentication(14);var roles=new ArrayList<org.springframework.security.core.GrantedAuthority>(auth.getAuthorities());roles.add(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_ORG_ADMIN"));
  var security=SecurityContextHolder.createEmptyContext();security.setAuthentication(new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(auth.getPrincipal(),null,roles));var org=new MockHttpSession();org.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,security);
  assertEquals(403,mvc.perform(get("/api/admin/members").session(org)).andReturn().getResponse().getStatus());
 }
 @Test void csrfIsRequiredForPreviewAndConfirmation()throws Exception {
  assertEquals(403,mvc.perform(post("/api/admin/members/role-preview").session(admin).contentType("application/json").content(json.writeValueAsString(change(14,true)))).andReturn().getResponse().getStatus());
  var token=preview(14,true);assertEquals(403,mvc.perform(post("/api/admin/members/role-confirm").session(admin).contentType("application/json").content(json.writeValueAsString(confirmation(token,14)))).andReturn().getResponse().getStatus());assertFalse(db.admin(14));
 }
 @Test void directoryMasksDataAndRequiresTheSameAccountHeader()throws Exception {
  var response=mvc.perform(get("/api/admin/members").param("q","member14@example.test").session(admin)).andReturn().getResponse();assertEquals(200,response.getStatus());assertTrue(response.getContentAsString().contains("m***@example.test"));assertFalse(response.getContentAsString().contains("fixture-secret-hash"));assertEquals("no-store",response.getHeader("Cache-Control"));
  assertEquals(409,mvc.perform(get("/api/admin/members").header("X-SmartNF-Account","member:99").session(admin)).andReturn().getResponse().getStatus());
 }
 @Test void previewDoesNotWriteAndConfirmationMustMatchTarget()throws Exception {
  var token=preview(14,true);assertFalse(db.admin(14));assertEquals(0,db.auditCount());
  for(var body:List.of(Map.of("token",token,"confirmation","15","confirmed",true),Map.of("token",token,"confirmation","14","confirmed",false))){
   assertEquals(400,mvc.perform(post("/api/admin/members/role-confirm").session(admin).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(json.writeValueAsString(body))).andReturn().getResponse().getStatus());
  }
  var result=json.readTree(sendJson("/api/admin/members/role-confirm",confirmation(token,14)));assertTrue(result.path("ok").asBoolean());assertTrue(db.admin(14));assertEquals(1,db.auditCount());
  sendJson("/api/admin/members/role-confirm",confirmation(token,14));assertEquals(1,db.auditCount());assertEquals(1,db.actor(14).version());
 }
 @Test void reviewCannotBeUsedFromAnotherSessionOrAfterReplacement()throws Exception {
  var token=preview(14,true);var different=session(12);var otherHome=mvc.perform(get("/admin/members").session(different)).andReturn();var otherCsrf=(CsrfToken)otherHome.getRequest().getAttribute("_csrf");
  assertEquals(409,mvc.perform(post("/api/admin/members/role-confirm").session(different).header(otherCsrf.getHeaderName(),otherCsrf.getToken()).contentType("application/json").content(json.writeValueAsString(confirmation(token,14)))).andReturn().getResponse().getStatus());
  preview(15,true);assertEquals(409,mvc.perform(post("/api/admin/members/role-confirm").session(admin).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(json.writeValueAsString(confirmation(token,14)))).andReturn().getResponse().getStatus());assertFalse(db.admin(14));
 }
 @Test void staleTargetIsRejectedAndAuditedAfterFinalConfirmation()throws Exception {
  var token=preview(14,true);db.jdbc.update("UPDATE members SET auth_version=1 WHERE id=14");var result=json.readTree(sendJson("/api/admin/members/role-confirm",confirmation(token,14)));assertFalse(result.path("ok").asBoolean());assertEquals("STALE",result.path("code").asText());assertEquals(1,db.auditCount());assertFalse(db.admin(14));
 }
 @Test void affectedSessionsAreRejectedByActualAccountSessionFilter()throws Exception {
  var old=session(14);var token=preview(14,true);sendJson("/api/admin/members/role-confirm",confirmation(token,14));
  assertEquals(401,mvc.perform(get("/api/admin/members").session(old)).andReturn().getResponse().getStatus());
  assertEquals(200,mvc.perform(get("/api/admin/members").session(session(14))).andReturn().getResponse().getStatus());
 }
 @Test void ownDemotionInvalidatesSessionAndKeepsAnotherAdministrator()throws Exception {
  var token=preview(12,false);var result=json.readTree(sendJson("/api/admin/members/role-confirm",confirmation(token,12)));assertTrue(result.path("reauthenticate").asBoolean());assertTrue(admin.isInvalid());assertFalse(db.admin(12));assertTrue(db.admin(13));assertEquals(1,db.auditCount());
 }
 @Test void auditEndpointIsReadonlyAndReturnsTheCommittedChange()throws Exception {
  var token=preview(14,true);sendJson("/api/admin/members/role-confirm",confirmation(token,14));
  var response=mvc.perform(get("/api/admin/member-audit").session(admin).param("targetId","14")).andReturn().getResponse();assertEquals(200,response.getStatus());assertEquals(1,json.readTree(response.getContentAsString()).path("total").asInt());assertTrue(response.getContentAsString().contains("GRANT_ADMIN"));
  assertEquals(405,mvc.perform(post("/api/admin/member-audit").session(admin).header(csrf.getHeaderName(),csrf.getToken())).andReturn().getResponse().getStatus());
 }
 @Test void auditFailureRollsBackThroughTheActualTransactionalBeanAndSameRequestCanRetry()throws Exception {
  var token=preview(14,true);db.jdbc.execute("ALTER TABLE site_admin_role_audit ADD CONSTRAINT reject_success CHECK (outcome <> 'SUCCESS')");
  var response=mvc.perform(post("/api/admin/members/role-confirm").session(admin).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(json.writeValueAsString(confirmation(token,14)))).andReturn().getResponse();
  assertEquals(503,response.getStatus());assertFalse(response.getContentAsString().contains("INSERT INTO"));assertFalse(db.admin(14));assertEquals(0,db.actor(14).version());assertEquals(0,db.auditCount());
  db.jdbc.execute("ALTER TABLE site_admin_role_audit DROP CONSTRAINT reject_success");sendJson("/api/admin/members/role-confirm",confirmation(token,14));assertTrue(db.admin(14));assertEquals(1,db.auditCount());
 }
 @Test void cachedAdministratorAuthorityCannotOverrideCurrentDatabaseRole()throws Exception {
  db.jdbc.update("DELETE FROM member_roles WHERE member_id=12 AND role='ADMIN'");
  assertEquals(403,mvc.perform(get("/api/admin/members").session(admin)).andReturn().getResponse().getStatus());
  assertEquals(403,mvc.perform(post("/api/admin/members/role-preview").session(admin).header(csrf.getHeaderName(),csrf.getToken()).contentType("application/json").content(json.writeValueAsString(change(14,true)))).andReturn().getResponse().getStatus());assertFalse(db.admin(14));assertEquals(0,db.auditCount());
 }
}
