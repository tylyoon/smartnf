package com.onrender.smartnf.web;

import com.onrender.smartnf.member.*;
import com.onrender.smartnf.health.CurrentHealthMember;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.mock.web.*;
import org.springframework.security.web.csrf.DefaultCsrfToken;
import org.springframework.ui.ExtendedModelMap;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.FileTemplateResolver;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;
import tools.jackson.databind.json.JsonMapper;

class SiteAdminTemplateTests {
 @Test void realAdminAndRecipeTemplatesRenderAndFixturesComeFromRealService()throws Exception{
  var output=Path.of(System.getProperty("smartnf.admin.verify.dir","build/verification299"));Files.createDirectories(output);
  var db=new SiteAdminTestStore();var auth=db.authentication(12);var nav=new SmartNavigation();var controller=new SiteMemberAdminController(db.service,nav,new CurrentHealthMember());
  var resolver=new FileTemplateResolver();resolver.setPrefix("src/main/resources/templates/");resolver.setSuffix(".html");resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");
  var engine=new SpringTemplateEngine();engine.setTemplateResolver(resolver);var sc=new MockServletContext();var req=new MockHttpServletRequest(sc,"GET","/admin/members");req.setServletPath("/admin/members");
  var app=JakartaServletWebApplication.buildApplication(sc);var context=new WebContext(app.buildExchange(req,new MockHttpServletResponse()),Locale.KOREAN);
  context.setVariable("_csrf",new DefaultCsrfToken("X-CSRF-TOKEN","_csrf","synthetic-csrf"));context.setVariable("smartnfAccountKey","member:12");context.setVariable("smartnfDisplayName","합성 관리자");context.setVariable("smartIsSiteAdmin",true);context.setVariable("smartMyPageLinks",nav.myPage());
  for(String path:List.of("/admin/members","/admin/audit")){
   var model=new ExtendedModelMap();String view=controller.page(auth,new MockHttpServletRequest("GET",path),new MockHttpServletResponse(),model);model.forEach(context::setVariable);
   String html=engine.process(view,context);assertTrue(html.contains("/admin/members"));assertTrue(html.contains("/admin/audit"));assertTrue(html.contains("admin-members.js?v=299"));assertFalse(html.contains("th:each="));
   Files.writeString(output.resolve(path.substring(1).replace('/','_')+".html"),html);
  }
  context.setVariable("recipes",List.of(new MyRecipeService.Saved(8,new MyRecipeService.Snapshot("소고기 채소볶음",1,15,List.of("소고기 100g","양파 100g"),List.of("재료를 볶는다")))));context.setVariable("approvedPhotos",Map.of());
  var recipe=engine.process("health/my-recipes",context);assertTrue(recipe.contains("class=\"recipe-plan-action\""));assertTrue(recipe.contains("class=\"smart-recipe-plan-button\""));assertTrue(recipe.contains("data-recipe-transfer=\"8\""));assertTrue(recipe.contains("my-recipe-flow.js?v=299"));Files.writeString(output.resolve("my-recipes.html"),recipe);
  var json=JsonMapper.builder().build();var actor=db.actor(12);
  Files.writeString(output.resolve("members-before.json"),json.writeValueAsString(db.service.members(actor,"","ALL","ALL",0,20)));
  var preview=db.review(12,14,true);var self=db.review(12,12,false);
  Files.writeString(output.resolve("preview.json"),json.writeValueAsString(new SiteMemberAdminController.Preview(preview.requestId().toString(),Instant.now().plusSeconds(300).toString(),preview)));
  Files.writeString(output.resolve("preview-self.json"),json.writeValueAsString(new SiteMemberAdminController.Preview(self.requestId().toString(),Instant.now().plusSeconds(300).toString(),self)));
  Files.writeString(output.resolve("success.json"),json.writeValueAsString(db.apply(actor,preview)));
  Files.writeString(output.resolve("members-after.json"),json.writeValueAsString(db.service.members(actor,"","ALL","ALL",0,20)));
  Files.writeString(output.resolve("audit.json"),json.writeValueAsString(db.service.audits(actor,"ALL",null,0,20)));
  Files.writeString(output.resolve("success-self.json"),json.writeValueAsString(db.apply(actor,self)));
 }
}
