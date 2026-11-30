package com.onrender.smartnf.member;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import static com.onrender.smartnf.member.SiteMemberAdminService.*;

class SiteMemberAdminTests {
 SiteAdminTestStore db;
 @BeforeEach void setup()throws Exception{db=new SiteAdminTestStore();}
 @Test void migrationDoesNotChangeExistingMembersRolesOrVersions(){
  assertEquals(6,db.jdbc.queryForObject("SELECT COUNT(*) FROM members",Integer.class));assertEquals(9,db.jdbc.queryForObject("SELECT COUNT(*) FROM member_roles",Integer.class));
  assertEquals(0,db.jdbc.queryForObject("SELECT SUM(auth_version) FROM members",Integer.class));assertEquals(1,db.jdbc.queryForObject("SELECT COUNT(*) FROM site_admin_guard",Integer.class));assertEquals(0,db.auditCount());
 }
 @Test void directoryFiltersPaginationAndPrivateCredentialExclusion(){
  var all=db.service.members(db.actor(12),"","ALL","ALL",0,20);assertEquals(6,all.total());assertEquals(2,all.activeAdmins());
  var first=db.service.members(db.actor(12),"","ALL","ALL",0,1);var second=db.service.members(db.actor(12),"","ALL","ALL",1,1);assertNotEquals(first.items().getFirst().id(),second.items().getFirst().id());
  assertEquals(2,db.service.members(db.actor(12),"","ACTIVE","ADMIN",0,20).total());assertEquals(3,db.service.members(db.actor(12),"","ALL","USER",0,20).total());
  var found=db.service.members(db.actor(12),"member14@example.test","ALL","ALL",0,20);assertEquals(14,found.items().getFirst().id());assertEquals("m***@example.test",found.items().getFirst().emailHint());
  var social=db.service.members(db.actor(12),"15","ALL","ALL",0,20).items().getFirst();assertEquals(List.of("GOOGLE"),social.methods());
  String json=JsonMapper.builder().build().writeValueAsString(all);assertFalse(json.contains("fixture-secret-hash"));assertFalse(json.contains("provider-secret-id"));assertFalse(json.contains("member14@example.test"));
 }
 @Test void searchIsLiteralAndSqlBoundAndRangesAreValidated(){
  assertEquals(1,db.service.members(db.actor(12),"%","ALL","ALL",0,20).total());assertEquals(0,db.service.members(db.actor(12),"' OR 1=1 --","ALL","ALL",0,20).total());
  assertThrows(ResponseStatusException.class,()->db.service.members(db.actor(12),"","ALL","ROOT",0,20));assertThrows(ResponseStatusException.class,()->db.service.members(db.actor(12),"","ALL","ALL",-1,20));
  assertThrows(ResponseStatusException.class,()->db.service.members(db.actor(12),"","ALL","ALL",0,51));assertThrows(ResponseStatusException.class,()->db.service.members(db.actor(12),"x".repeat(81),"ALL","ALL",0,20));
 }
 @Test void ordinaryStaleAndWithdrawnActorsCannotReadOrChange(){
  assertEquals(403,assertThrows(ResponseStatusException.class,()->db.service.check(db.actor(14))).getStatusCode().value());
  assertEquals(401,assertThrows(ResponseStatusException.class,()->db.service.check(db.actor(17))).getStatusCode().value());
  assertEquals(401,assertThrows(ResponseStatusException.class,()->db.service.check(new Actor(12,99))).getStatusCode().value());
  assertThrows(ResponseStatusException.class,()->db.service.check(null));
 }
 @Test void previewValidatesReasonAndVersionAndNeverWritesRoles(){
  var review=db.review(12,14,true);assertEquals(14,review.targetId());assertEquals(List.of("ADMIN","USER"),review.afterRoles());assertFalse(db.admin(14));assertEquals(0,db.auditCount());
  assertThrows(ResponseStatusException.class,()->db.service.prepare(db.actor(12),new Change(14L,0L,false,true," ")));
  assertThrows(ResponseStatusException.class,()->db.service.prepare(db.actor(12),new Change(14L,5L,false,true,"운영 담당자")));
  assertThrows(ResponseStatusException.class,()->db.service.prepare(db.actor(12),new Change(16L,0L,false,true,"운영 담당자")));
 }
 @Test void grantChangesOnlySelectedRoleAndGenerationAndWritesAudit(){
  var result=db.apply(db.actor(12),db.review(12,14,true));assertTrue(result.ok());assertEquals(1,result.version());assertTrue(db.admin(14));assertTrue(db.admin(12));assertTrue(db.admin(13));assertFalse(db.admin(15));
  assertEquals(1,db.jdbc.queryForObject("SELECT auth_version FROM members WHERE id=14",Integer.class));assertEquals(0,db.jdbc.queryForObject("SELECT auth_version FROM members WHERE id=15",Integer.class));
  var audit=db.service.audits(db.actor(12),"SUCCESS",14L,0,20);assertEquals(1,audit.total());assertEquals(12,audit.items().getFirst().actorId());assertEquals("USER",audit.items().getFirst().beforeRoles());assertEquals("ADMIN,USER",audit.items().getFirst().afterRoles());
 }
 @Test void revokeKeepsUserRoleAndInvalidatesOldIdentity(){
  var old=db.actor(13);var result=db.apply(db.actor(12),db.review(12,13,false));assertTrue(result.ok());assertFalse(db.admin(13));assertEquals(List.of("USER"),db.jdbc.queryForList("SELECT role FROM member_roles WHERE member_id=13",String.class));
  assertThrows(ResponseStatusException.class,()->db.service.check(old));assertEquals(1,db.auditCount());
 }
 @Test void finalActiveAdminIsProtectedAndDenialIsRecorded(){
  db.apply(db.actor(12),db.review(12,13,false));var result=db.apply(db.actor(12),db.review(12,12,false));
  assertFalse(result.ok());assertEquals("LAST_ADMIN",result.code());assertTrue(db.admin(12));assertEquals(0,db.actor(12).version());assertEquals(2,db.auditCount());
  assertEquals(1,db.service.audits(db.actor(12),"DENIED",12L,0,20).total());
 }
 @Test void removingOwnRoleReportsReauthenticationWhenAnotherAdminExists(){
  var result=db.apply(db.actor(12),db.review(12,12,false));assertTrue(result.ok());assertTrue(result.reauthenticate());assertTrue(db.admin(13));assertFalse(db.admin(12));
 }
 @Test void repeatedSameOperationDoesNotDuplicateChangeOrAudit(){
  var actor=db.actor(12);var review=db.review(12,14,true);assertTrue(db.apply(actor,review).ok());assertTrue(db.apply(actor,review).ok());assertEquals(1,db.auditCount());assertEquals(1,db.actor(14).version());
  var other=new Review(review.requestId(),12,0,15,"SNS 회원",0,false,true,List.of("USER"),List.of("ADMIN","USER"),review.reason());
  assertThrows(ResponseStatusException.class,()->db.apply(actor,other));assertFalse(db.admin(15));
 }
 @Test void changedTargetOrInactiveTargetProducesDeniedAuditWithoutRoleMutation(){
  var stale=db.review(12,14,true);db.jdbc.update("UPDATE members SET auth_version=1 WHERE id=14");assertEquals("STALE",db.apply(db.actor(12),stale).code());assertFalse(db.admin(14));
  var inactive=db.review(12,15,true);db.jdbc.update("UPDATE members SET status='WITHDRAWN' WHERE id=15");assertEquals("INACTIVE",db.apply(db.actor(12),inactive).code());assertFalse(db.admin(15));assertEquals(2,db.auditCount());
 }
 @Test void revokedActorCannotUseAnEarlierPreview(){
  var actor=db.actor(12);var review=db.review(12,14,true);db.apply(db.actor(13),db.review(13,12,false));
  assertThrows(ResponseStatusException.class,()->db.apply(actor,review));assertFalse(db.admin(14));assertEquals(1,db.auditCount());
 }
 @Test void failureToWriteAuditRollsBackRoleAndGeneration(){
  db.jdbc.execute("ALTER TABLE site_admin_role_audit ADD CONSTRAINT fail_success CHECK (outcome <> 'SUCCESS')");
  assertThrows(org.springframework.dao.DataAccessException.class,()->db.apply(db.actor(12),db.review(12,14,true)));
  assertFalse(db.admin(14));assertEquals(0,db.actor(14).version());assertEquals(0,db.auditCount());
 }
 @Test void differentAdminSessionsCannotBothRemoveTheLastAdministrators()throws Exception{
  var a=db.review(12,12,false);var b=db.review(13,13,false);var results=parallel(()->db.apply(new Actor(12,0),a),()->db.apply(new Actor(13,0),b));
  assertEquals(1,results.stream().filter(Result::ok).count());assertEquals(1,results.stream().filter(r->r.code().equals("LAST_ADMIN")).count());assertEquals(1,db.service.members(db.admin(12)?db.actor(12):db.actor(13),"","ALL","ALL",0,20).activeAdmins());assertEquals(2,db.auditCount());
 }
 @Test void concurrentConfirmationsOfSamePreviewAreIdempotent()throws Exception{
  var review=db.review(12,14,true);var results=parallel(()->db.apply(new Actor(12,0),review),()->db.apply(new Actor(12,0),review));
  assertTrue(results.stream().allMatch(Result::ok));assertEquals(1,db.actor(14).version());assertEquals(1,db.auditCount());
 }
 private List<Result> parallel(Callable<Result> first,Callable<Result> second)throws Exception{
  var ready=new CountDownLatch(2);var start=new CountDownLatch(1);
  try(var pool=Executors.newFixedThreadPool(2)){
   var a=pool.submit(()->{ready.countDown();assertTrue(start.await(5,TimeUnit.SECONDS));return first.call();});
   var b=pool.submit(()->{ready.countDown();assertTrue(start.await(5,TimeUnit.SECONDS));return second.call();});
   assertTrue(ready.await(5,TimeUnit.SECONDS));start.countDown();return List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS));
  }
 }
}
