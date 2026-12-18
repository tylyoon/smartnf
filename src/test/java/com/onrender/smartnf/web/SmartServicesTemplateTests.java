package com.onrender.smartnf.web;

import java.util.*;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.FileTemplateResolver;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;
import org.springframework.mock.web.*;
import org.springframework.security.web.csrf.DefaultCsrfToken;
import org.springframework.ui.ExtendedModelMap;
import tools.jackson.databind.json.JsonMapper;

class SmartServicesTemplateTests {
 // This renderer has no web security application context. Existing recipe sidebar
 // expressions use a guest fixture; real route authorization is tested with SecurityConfig.
 public static class GuestAuthorization {public boolean expression(String expression){return false;}}
 static class GuestDialect extends org.thymeleaf.dialect.AbstractDialect implements org.thymeleaf.dialect.IExpressionObjectDialect {
  GuestDialect(){super("test guest authorization");}
  public org.thymeleaf.expression.IExpressionObjectFactory getExpressionObjectFactory(){
   return new org.thymeleaf.expression.IExpressionObjectFactory(){
    public Set<String> getAllExpressionObjectNames(){return Set.of("authorization");}
    public Object buildObject(org.thymeleaf.context.IExpressionContext context,String name){return new GuestAuthorization();}
    public boolean isCacheable(String name){return true;}
   };
  }
 }
 @Test void actualTemplatesRenderAndClientFixturesUseRealControllerCatalogue()throws Exception {
  var output=Path.of(System.getProperty("smartnf.verify.dir","build/verification297"));Files.createDirectories(output);
  var resolver=new FileTemplateResolver();resolver.setPrefix("src/main/resources/templates/");resolver.setSuffix(".html");resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");resolver.setCacheable(false);
  var engine=new SpringTemplateEngine();engine.setTemplateResolver(resolver);engine.addDialect(new GuestDialect());
  var sc=new MockServletContext();var request=new MockHttpServletRequest(sc,"GET","/mypage");request.setServletPath("/mypage");
  var app=JakartaServletWebApplication.buildApplication(sc);var context=new WebContext(app.buildExchange(request,new MockHttpServletResponse()),Locale.KOREAN);
  context.setVariable("_csrf",new DefaultCsrfToken("X-CSRF-TOKEN","_csrf","synthetic-token"));context.setVariable("smartnfAccountKey","member:12");context.setVariable("smartnfDisplayName","테스트 회원");
  var nav=new SmartNavigation();context.setVariable("smartMyPageLinks",nav.myPage());context.setVariable("smartPersonalFlow",nav.personalFlow());context.setVariable("smartIsSiteAdmin",false);
  var snapshot=new MyRecipeService.Snapshot("두부 반찬",1,10,List.of("두부 100g"),List.of("익힌다"));
  context.setVariable("recipes",List.of(new MyRecipeService.Saved(8,snapshot)));context.setVariable("approvedPhotos",Map.of());
  for(String template:List.of("health/personal-mypage","health/my-recipes")){
   var html=engine.process(template,context);
   assertTrue(html.contains("aria-label=\"MyPage 메뉴\""),template);
   assertFalse(html.contains(">통합 관리자</a>"),template);
   if(template.endsWith("my-recipes"))assertTrue(html.contains("data-recipe-transfer=\"8\""));
   else assertTrue(html.contains("id=\"personal-mypage-root\""));
   Files.writeString(output.resolve(template.replace('/','_')+".html"),html);
  }
  String simulator=engine.process("preview/recipes/simulator",context);assertTrue(simulator.contains("type=\"module\" src=\"/js/meal-studio.js?"));
  Files.writeString(output.resolve("preview_recipes_simulator.html"),simulator);
  var jdbc=new org.springframework.jdbc.core.JdbcTemplate(){@Override public <T>T queryForObject(String sql,Class<T> type){return type.cast(4L);}};
  var admin=new SmartAdminController(nav,jdbc);context.setVariable("smartIsSiteAdmin",true);
  for(String path:List.of("/admin","/admin/health","/admin/recipes","/admin/business")){
   var model=new ExtendedModelMap();admin.page(SmartServicesTests.auth("ADMIN"),new MockHttpServletRequest("GET",path),new MockHttpServletResponse(),model);model.forEach(context::setVariable);
   var html=engine.process("admin/hub",context);assertTrue(html.contains(switch(path){
    case "/admin/health"->"건강정보 저장 회원";case "/admin/recipes"->"검토할 사진";
    case "/admin/business"->"내부 결재 대기";default->"등록 회원";}));assertTrue(html.contains(">통합 관리자</a>"));assertFalse(html.contains("th:each="));
   Files.writeString(output.resolve(path.substring(1).replace('/','_')+".html"),html);
  }
  var json=JsonMapper.builder().build();var configured=new SmartAssistantClient("synthetic-never-used","gemini-test",r->{throw new AssertionError("No network");});
  var controller=new SmartAssistantController(nav,configured);var user=SmartServicesTests.auth("USER");
  Files.writeString(output.resolve("catalog-user.json"),json.writeValueAsString(controller.catalogue(user).getBody()));
  Files.writeString(output.resolve("catalog-admin.json"),json.writeValueAsString(controller.catalogue(SmartServicesTests.auth("ADMIN")).getBody()));
  var replies=new LinkedHashMap<String,Object>();
  for(String message:List.of("내 레시피 열어줘","거래명세서는 어디에 올려?","이 화면에서 뭘 할 수 있어?","관리자 열어줘","저장한 레시피 삭제해줘"))
   replies.put(message,controller.reply(user,new SmartAssistantController.Message(message,"/mypage/recipes",false),new MockHttpSession()).getBody());
  Files.writeString(output.resolve("replies.json"),json.writeValueAsString(replies));
  Files.writeString(output.resolve("recipe.json"),json.writeValueAsString(new MyRecipeService.Saved(8,snapshot)));
 }
}
