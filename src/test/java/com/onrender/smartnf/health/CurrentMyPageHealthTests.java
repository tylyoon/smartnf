package com.onrender.smartnf.health;
import java.time.Instant;import java.util.*;import org.junit.jupiter.api.*;import org.springframework.beans.factory.annotation.Autowired;import org.springframework.boot.test.context.SpringBootTest;import org.springframework.web.context.WebApplicationContext;import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;import com.onrender.smartnf.member.MemberRepository;import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;import static org.hamcrest.Matchers.*;
@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:current-health-page;MODE=MySQL;DB_CLOSE_DELAY=-1","spring.datasource.username=sa","spring.datasource.password=","spring.datasource.driver-class-name=org.h2.Driver","spring.flyway.enabled=false","spring.sql.init.mode=always","spring.sql.init.schema-locations=classpath:auth-test-schema.sql,classpath:health-test-schema.sql","spring.jpa.hibernate.ddl-auto=none","GOOGLE_LOGIN_ENABLED=false","KAKAO_LOGIN_ENABLED=false","NAVER_LOGIN_ENABLED=false"})
class CurrentMyPageHealthTests {
 @Autowired WebApplicationContext web;@Autowired MemberRepository members;
 @Test void dashboardHealthHistoryAndConsentAllUseTheCurrentShell()throws Exception{
  long id=members.insertMember("route regression",Instant.now());members.grantUser(id,Instant.now());var p=new com.onrender.smartnf.member.naver.NaverPrincipal("route-"+id,id,"test",List.of("USER"));var auth=new OAuth2AuthenticationToken(p,p.getAuthorities(),"naver");var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup(web).apply(springSecurity()).build();
  mvc.perform(get("/mypage").with(authentication(auth))).andExpect(status().isOk())
    .andExpect(view().name("health/mypage-home"))
    .andExpect(header().string("Cache-Control",containsString("no-store")))
    .andExpect(content().string(containsString("href=\"/mypage/health\"")));
  for(String url:List.of("/mypage/health","/mypage/health/edit","/mypage/health/history","/mypage/consent"))mvc.perform(get(url).with(authentication(auth))).andExpect(status().isOk()).andExpect(view().name("health/personal-mypage")).andExpect(header().string("Cache-Control",containsString("no-store"))).andExpect(content().string(containsString("id=\"personal-mypage-root\""))).andExpect(content().string(not(containsString("id=\"health-consent-form\""))));
 }
 @Test void memberManagementReadsSavedDataAndEditorOpensInMyPage()throws Exception{
  long id=members.insertMember("confirm route",Instant.now());members.grantUser(id,Instant.now());var p=new com.onrender.smartnf.member.naver.NaverPrincipal("confirm-"+id,id,"test",List.of("USER"));var auth=new OAuth2AuthenticationToken(p,p.getAuthorities(),"naver");var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup(web).apply(springSecurity()).build();
  mvc.perform(get("/health/info").with(authentication(auth))).andExpect(redirectedUrl("/mypage/health/edit"));
  mvc.perform(get("/mypage/health/edit")).andExpect(redirectedUrl("/login"));
  var guest = mvc.perform(get("/preview/health/info")).andExpect(status().isOk())
    .andExpect(content().string(not(containsString("id=\"health-db-bootstrap\""))))
    .andExpect(content().string(containsString("id=\"health-state-form\""))).andReturn();
  mvc.perform(get("/mypage/health/manage")).andExpect(redirectedUrl("/login"));
  mvc.perform(get("/preview/health/info").with(authentication(auth)))
    .andExpect(redirectedUrl("/mypage/health/manage"));
  var home = mvc.perform(get("/preview/health").with(authentication(auth))).andExpect(status().isOk())
    .andExpect(view().name("preview/health")).andReturn();
  var guestHome = mvc.perform(get("/preview/health")).andExpect(status().isOk()).andReturn();
  String services = "<a class=\"menu-home-card\" href=\"";
  var cards = java.util.regex.Pattern.compile(java.util.regex.Pattern.quote(services) + "([^\"]+)\"");
  for (var visit : List.of(home, guestHome)) {
    String body = visit.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    org.junit.jupiter.api.Assertions.assertEquals(
        List.of("/preview/health/foods", "/preview/health/recommendations", "/preview/health/diet", "/mypage/health"),
        cards.matcher(body).results().map(card -> card.group(1)).toList());
    org.junit.jupiter.api.Assertions.assertFalse(body.contains("class=\"personal-journey\""));
    org.junit.jupiter.api.Assertions.assertFalse(body.contains("MyPage 건강관리"));
  }
  for (String path : List.of("/preview/health/foods", "/preview/health/recommendations", "/preview/health/diet"))
    mvc.perform(get(path).with(authentication(auth))).andExpect(status().isOk());
  var management = mvc.perform(get("/mypage/health/manage").with(authentication(auth))).andExpect(status().isOk())
    .andExpect(view().name("preview/health/info")).andExpect(header().string("Cache-Control",containsString("no-store")))
    .andExpect(content().string(containsString("id=\"health-db-bootstrap\"")))
    .andExpect(content().string(containsString("aria-label=\"MyPage 메뉴\"")))
    .andExpect(content().string(containsString("id=\"sl-grid\"")))
    .andExpect(content().string(containsString("id=\"hg-options\"")))
    .andExpect(content().string(containsString("href=\"/mypage/health/edit\"")))
    .andExpect(content().string(not(containsString("id=\"health-state-form\"")))).andReturn();
  var editor = mvc.perform(get("/mypage/health/edit").with(authentication(auth))).andExpect(status().isOk()).andReturn();
  var fixtures = java.nio.file.Path.of("build/verification-health-mypage");
  java.nio.file.Files.createDirectories(fixtures);
  for (var entry : Map.of("guest.html", guest, "management.html", management, "editor.html", editor, "home.html", home).entrySet())
    java.nio.file.Files.writeString(fixtures.resolve(entry.getKey()), entry.getValue().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
 }

}
