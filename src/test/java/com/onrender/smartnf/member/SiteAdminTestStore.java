package com.onrender.smartnf.member;

import java.time.LocalDateTime;
import java.util.*;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.core.io.FileSystemResource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

/** Isolated temporary database only; no application/production configuration is loaded. */
public class SiteAdminTestStore {
 public final DataSource source;public final JdbcTemplate jdbc;public final TransactionTemplate tx;public final SiteMemberAdminService service;
 public SiteAdminTestStore()throws Exception {
  var ds=new DriverManagerDataSource("jdbc:h2:mem:admin299_"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=8000","sa","");source=ds;jdbc=new JdbcTemplate(ds);tx=new TransactionTemplate(new DataSourceTransactionManager(ds));service=new SiteMemberAdminService(jdbc);
  try(var connection=ds.getConnection()){ScriptUtils.executeSqlScript(connection,new FileSystemResource("src/test/resources/auth-test-schema.sql"));}
  var time=LocalDateTime.of(2026,11,24,0,0);
  for(long id=12;id<=17;id++){
   String name=switch((int)id){case 12->"첫 관리자";case 13->"둘째 관리자";case 14->"일반 회원";case 15->"SNS 회원";case 16->"탈퇴 회원";default->"100% 관리자";};
   String status=id>=16?"WITHDRAWN":"ACTIVE";
   jdbc.update("INSERT INTO members(id,display_name,status,auth_version,created_at,updated_at) VALUES (?,?,?,0,?,?)",id,name,status,time,time);
   jdbc.update("INSERT INTO member_roles(member_id,role,granted_at) VALUES (?,'USER',?)",id,time);
   if(id==12||id==13||id==17)jdbc.update("INSERT INTO member_roles(member_id,role,granted_at) VALUES (?,'ADMIN',?)",id,time);
   if(id<=14)jdbc.update("INSERT INTO local_credentials(member_id,login_email,password_hash,password_changed_at) VALUES (?,?,?,?)",id,"member"+id+"@example.test","fixture-secret-hash",time);
  }
  jdbc.update("INSERT INTO social_accounts(member_id,provider,provider_user_id,created_at) VALUES (15,'GOOGLE','provider-secret-id',?)",time);
  // Apply the exact delivered migration after existing member fixtures are present.
  try(var connection=ds.getConnection()){ScriptUtils.executeSqlScript(connection,new FileSystemResource("src/main/resources/db/migration/V36__site_member_administration.sql"));}
 }
 public SiteMemberAdminService.Actor actor(long id){return new SiteMemberAdminService.Actor(id,jdbc.queryForObject("SELECT auth_version FROM members WHERE id=?",Long.class,id));}
 public SiteMemberAdminService.Review review(long actor,long target,boolean grant){
  long version=jdbc.queryForObject("SELECT auth_version FROM members WHERE id=?",Long.class,target);
  boolean admin=jdbc.queryForObject("SELECT COUNT(*) FROM member_roles WHERE member_id=? AND role='ADMIN'",Integer.class,target)>0;
  return service.prepare(actor(actor),new SiteMemberAdminService.Change(target,version,admin,grant,"운영 담당자 변경"));
 }
 public SiteMemberAdminService.Result apply(SiteMemberAdminService.Actor actor,SiteMemberAdminService.Review review){return tx.execute(status->service.apply(actor,review));}
 public boolean admin(long id){return jdbc.queryForObject("SELECT COUNT(*) FROM member_roles WHERE member_id=? AND role='ADMIN'",Integer.class,id)>0;}
 public long auditCount(){return jdbc.queryForObject("SELECT COUNT(*) FROM site_admin_role_audit",Long.class);}
 public Authentication authentication(long id){
  var principal=jdbc.queryForObject("SELECT m.id,m.display_name,m.status,m.auth_version,c.login_email,c.password_hash FROM members m LEFT JOIN local_credentials c ON c.member_id=m.id WHERE m.id=?",(rs,n)->new MemberRepository.LoginMember(rs.getLong(1),rs.getString(5)==null?"fixture@example.test":rs.getString(5),rs.getString(6)==null?"unused":rs.getString(6),rs.getString(2),rs.getString(3),rs.getLong(4)),id);
  var authorities=jdbc.queryForList("SELECT role FROM member_roles WHERE member_id=?",String.class,id).stream().map(r->new SimpleGrantedAuthority("ROLE_"+r)).toList();
  return new UsernamePasswordAuthenticationToken(new MemberPrincipal(principal,authorities),null,authorities);
 }
}
