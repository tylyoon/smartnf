package com.onrender.smartnf.web;

import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.web.server.ResponseStatusException;

class MyRecipeFlowTests {
 @Test void selectedRecipeReadUsesRealCurrentMemberAndNeverFallsBackToAnotherOwner(){
  var snapshot=new MyRecipeService.Snapshot("보관한 요리",1,10,List.of("두부 100g"),List.of("익힌다"));
  var calls=new ArrayList<Long>();
  var recipes=new MyRecipeService(new JdbcTemplate()){
   @Override public List<Saved> list(long member){calls.add(member);return member==12?List.of(new Saved(8,snapshot)):List.of();}
  };
  var controller=new MyRecipeContentController(new com.onrender.smartnf.health.CurrentHealthMember(),recipes);
  var allowed=List.of(new SimpleGrantedAuthority("ROLE_USER"));
  var member=new com.onrender.smartnf.member.MemberPrincipal(new com.onrender.smartnf.member.MemberRepository.LoginMember(12,"fixture@example.test","{noop}unused","fixture","ACTIVE",1),allowed);
  var auth=new UsernamePasswordAuthenticationToken(member,null,allowed);
  var response=controller.read(auth,8);assertEquals(snapshot,response.getBody().recipe());assertEquals("no-store",response.getHeaders().getCacheControl());
  assertThrows(ResponseStatusException.class,()->controller.read(auth,9));
  var other=new com.onrender.smartnf.member.MemberPrincipal(new com.onrender.smartnf.member.MemberRepository.LoginMember(13,"other@example.test","{noop}unused","other","ACTIVE",1),allowed);
  var error=assertThrows(ResponseStatusException.class,()->controller.read(new UsernamePasswordAuthenticationToken(other,null,allowed),8));
  assertEquals(404,error.getStatusCode().value());assertEquals(List.of(12L,12L,13L),calls);
  assertThrows(ResponseStatusException.class,()->controller.read(null,8));
 }
}
