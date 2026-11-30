package com.onrender.smartnf.member;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SiteMemberAdminService {
    private final JdbcTemplate jdbc;
    public SiteMemberAdminService(JdbcTemplate jdbc) {this.jdbc=jdbc;}
    public record Actor(long id,long version) {}
    public record Member(long id,String name,String emailHint,String status,List<String> methods,List<String> roles,long version,String created,String updated) {}
    public record Directory(List<Member> items,long total,int page,int size,long activeAdmins) {}
    public record Change(Long targetId,Long expectedVersion,Boolean expectedAdmin,Boolean grant,String reason) {}
    public record Review(UUID requestId,long actorId,long actorVersion,long targetId,String targetName,long expectedVersion,
                         boolean beforeAdmin,boolean grant,List<String> beforeRoles,List<String> afterRoles,String reason) {}
    public record Result(boolean ok,String code,String message,long targetId,long version,boolean reauthenticate) {}
    public record Audit(long id,long actorId,String actorName,long targetId,String targetName,String action,String outcome,
                        String code,String beforeRoles,String afterRoles,String reason,String recorded) {}
    public record Audits(List<Audit> items,long total,int page,int size) {}
    private record Identity(long id,String name,String status,long version) {}
    private static LocalDateTime now() {return LocalDateTime.now(ZoneOffset.UTC);}
    private static ResponseStatusException error(HttpStatus status,String text) {return new ResponseStatusException(status,text);}
    private Identity identity(long id,boolean lock) {
        return jdbc.query("SELECT id,display_name,status,auth_version FROM members WHERE id=?"+(lock?" FOR UPDATE":""),
            (rs,n)->new Identity(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getLong(4)),id).stream().findFirst().orElse(null);
    }
    private List<String> roles(long id) {return jdbc.queryForList("SELECT role FROM member_roles WHERE member_id=? ORDER BY role",String.class,id);}
    private Identity authorize(Actor actor,boolean lock) {
        if(actor==null||actor.id()<1)throw error(HttpStatus.FORBIDDEN,"사이트 관리자 로그인이 필요합니다.");
        var member=identity(actor.id(),lock);
        if(member==null||!member.status().equals("ACTIVE")||member.version()!=actor.version())
            throw error(HttpStatus.UNAUTHORIZED,"계정 상태가 변경되었습니다. 다시 로그인하세요.");
        if(!roles(actor.id()).contains("ADMIN"))throw error(HttpStatus.FORBIDDEN,"사이트 관리자 권한이 필요합니다.");
        return member;
    }
    @Transactional(readOnly=true) public void check(Actor actor) {authorize(actor,false);}
    private long activeAdmins() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM members m WHERE m.status='ACTIVE' AND EXISTS (SELECT 1 FROM member_roles r WHERE r.member_id=m.id AND r.role='ADMIN')",Long.class);
    }
    private static String timestamp(ResultSet rs,String column)throws SQLException {
        var time=rs.getTimestamp(column);return time==null?"":time.toLocalDateTime().toInstant(ZoneOffset.UTC).toString();
    }
    private static String mask(String email) {
        if(email==null||!email.contains("@"))return "";
        int index=email.indexOf('@');return (index==0?"":email.substring(0,1))+"***"+email.substring(index);
    }
    @Transactional(readOnly=true)
    public Directory members(Actor actor,String keyword,String status,String role,int page,int size) {
        authorize(actor,false);
        String search=keyword==null?"":keyword.strip();
        if(search.length()>80||page<0||page>100000||size<1||size>50)throw error(HttpStatus.BAD_REQUEST,"검색 범위를 확인하세요.");
        status=status==null?"ALL":status;role=role==null?"ALL":role;
        if(!Set.of("ALL","ACTIVE","WITHDRAWN").contains(status)||!Set.of("ALL","ADMIN","USER").contains(role))
            throw error(HttpStatus.BAD_REQUEST,"상태와 권한 필터를 확인하세요.");
        var args=new ArrayList<Object>();String where=" WHERE 1=1";
        if(!search.isEmpty()) {
            String literal="%"+search.toLowerCase(Locale.ROOT).replace("!","!!").replace("%","!%").replace("_","!_")+"%";
            long id=-1;try{if(search.matches("[0-9]{1,18}"))id=Long.parseLong(search);}catch(NumberFormatException ignored){}
            where+=" AND (LOWER(m.display_name) LIKE ? ESCAPE '!' OR LOWER(c.login_email) LIKE ? ESCAPE '!' OR m.id=?)";
            args.add(literal);args.add(literal);args.add(id);
        }
        if(!status.equals("ALL")){where+=" AND m.status=?";args.add(status);}
        if(role.equals("ADMIN"))where+=" AND EXISTS (SELECT 1 FROM member_roles r WHERE r.member_id=m.id AND r.role='ADMIN')";
        if(role.equals("USER"))where+=" AND EXISTS (SELECT 1 FROM member_roles r WHERE r.member_id=m.id AND r.role='USER') AND NOT EXISTS (SELECT 1 FROM member_roles r WHERE r.member_id=m.id AND r.role='ADMIN')";
        String from=" FROM members m LEFT JOIN local_credentials c ON c.member_id=m.id";
        long total=jdbc.queryForObject("SELECT COUNT(*)"+from+where,Long.class,args.toArray());
        var paged=new ArrayList<>(args);paged.add(size);paged.add((long)page*size);
        var result=jdbc.query("SELECT m.id,m.display_name,m.status,m.auth_version,m.created_at,m.updated_at,c.login_email"+from+where+" ORDER BY m.id DESC LIMIT ? OFFSET ?",(rs,n)->{
            long id=rs.getLong("id");var methods=new ArrayList<String>();if(rs.getString("login_email")!=null)methods.add("LOCAL");
            methods.addAll(jdbc.queryForList("SELECT provider FROM social_accounts WHERE member_id=? ORDER BY provider",String.class,id));
            return new Member(id,rs.getString("display_name"),mask(rs.getString("login_email")),rs.getString("status"),List.copyOf(methods),roles(id),rs.getLong("auth_version"),timestamp(rs,"created_at"),timestamp(rs,"updated_at"));
        },paged.toArray());
        return new Directory(result,total,page,size,activeAdmins());
    }
    @Transactional(readOnly=true)
    public Review prepare(Actor actor,Change input) {
        authorize(actor,false);
        if(input==null||input.targetId()==null||input.targetId()<1||input.expectedVersion()==null||input.expectedVersion()<0
                ||input.expectedAdmin()==null||input.grant()==null||input.reason()==null||input.reason().strip().length()<3||input.reason().strip().length()>200)
            throw error(HttpStatus.BAD_REQUEST,"대상과 변경 사유(3~200자)를 확인하세요.");
        var target=identity(input.targetId(),false);
        if(target==null)throw error(HttpStatus.NOT_FOUND,"회원을 찾을 수 없습니다.");
        if(!target.status().equals("ACTIVE"))throw error(HttpStatus.CONFLICT,"활성 회원만 권한을 변경할 수 있습니다.");
        var before=roles(target.id());boolean admin=before.contains("ADMIN");
        if(target.version()!=input.expectedVersion()||admin!=input.expectedAdmin())throw error(HttpStatus.CONFLICT,"회원 정보가 바뀌었습니다. 목록을 새로 조회하세요.");
        if(admin==input.grant())throw error(HttpStatus.CONFLICT,"이미 같은 권한 상태입니다.");
        var after=new TreeSet<>(before);after.add("USER");if(input.grant())after.add("ADMIN");else after.remove("ADMIN");
        return new Review(UUID.randomUUID(),actor.id(),actor.version(),target.id(),target.name(),target.version(),admin,input.grant(),before,List.copyOf(after),input.reason().strip());
    }
    private static String action(Review review) {return review.grant()?"GRANT_ADMIN":"REVOKE_ADMIN";}
    /** A single DB mutex serializes all ADMIN changes, including different admin sessions. */
    @Transactional
    public Result apply(Actor actor,Review review) {
        if(review==null||actor==null||review.actorId()!=actor.id()||review.actorVersion()!=actor.version())throw error(HttpStatus.FORBIDDEN,"변경 확인을 다시 진행하세요.");
        var guard=jdbc.queryForList("SELECT id FROM site_admin_guard WHERE id=1 FOR UPDATE",Integer.class);
        if(guard.size()!=1)throw error(HttpStatus.SERVICE_UNAVAILABLE,"관리 잠금 상태를 확인할 수 없습니다.");
        authorize(actor,true);
        var previous=jdbc.query("SELECT actor_id,target_id,action,outcome,result_code,expected_version,after_version,reason FROM site_admin_role_audit WHERE request_id=?",(rs,n)->{
            if(rs.getLong("actor_id")!=actor.id()||rs.getLong("target_id")!=review.targetId()||!rs.getString("action").equals(action(review))
                    ||rs.getLong("expected_version")!=review.expectedVersion()||!rs.getString("reason").equals(review.reason()))throw error(HttpStatus.CONFLICT,"요청 식별자가 일치하지 않습니다.");
            boolean ok=rs.getString("outcome").equals("SUCCESS");return new Result(ok,rs.getString("result_code"),ok?"권한 변경이 이미 반영되었습니다.":"이 요청은 거절된 이력이 있습니다. 목록을 새로 조회하세요.",review.targetId(),rs.getLong("after_version"),ok&&actor.id()==review.targetId());
        },review.requestId().toString());
        if(!previous.isEmpty())return previous.getFirst();
        var target=identity(review.targetId(),true);var before=target==null?List.<String>of():roles(target.id());long version=target==null?-1:target.version();
        if(review.beforeAdmin()==review.grant())return deny(actor,review,"NO_CHANGE","같은 권한 상태로 변경할 수 없습니다.",before,version);
        if(target==null)return deny(actor,review,"NOT_FOUND","회원을 찾을 수 없습니다.",before,version);
        if(!target.status().equals("ACTIVE"))return deny(actor,review,"INACTIVE","활성 회원만 권한을 변경할 수 있습니다.",before,version);
        if(version!=review.expectedVersion()||before.contains("ADMIN")!=review.beforeAdmin()||!before.equals(review.beforeRoles()))
            return deny(actor,review,"STALE","회원 정보가 바뀌었습니다. 목록을 새로 조회하고 다시 확인하세요.",before,version);
        if(!review.grant()&&before.contains("ADMIN")&&activeAdmins()<=1)
            return deny(actor,review,"LAST_ADMIN","마지막 활성 관리자는 해제할 수 없습니다. 다른 관리자를 먼저 지정하세요.",before,version);
        var time=now();
        if(!before.contains("USER"))jdbc.update("INSERT INTO member_roles(member_id,role,granted_at) VALUES (?,'USER',?)",target.id(),time);
        if(review.grant())jdbc.update("INSERT INTO member_roles(member_id,role,granted_at) VALUES (?,'ADMIN',?)",target.id(),time);
        else jdbc.update("DELETE FROM member_roles WHERE member_id=? AND role='ADMIN'",target.id());
        int updated=jdbc.update("UPDATE members SET auth_version=auth_version+1,updated_at=? WHERE id=? AND auth_version=?",time,target.id(),version);
        if(updated!=1)throw error(HttpStatus.CONFLICT,"회원 정보가 바뀌었습니다. 다시 조회하세요.");
        jdbc.update("DELETE FROM member_email_changes WHERE member_id=?",target.id());
        audit(actor,review,"SUCCESS","CHANGED",before,roles(target.id()),version,version+1);
        return new Result(true,"CHANGED",actor.id()==target.id()?"본인 관리자 권한을 변경했습니다. 다시 로그인하세요.":"권한을 변경했습니다. 대상 계정은 다시 로그인해야 합니다.",target.id(),version+1,actor.id()==target.id());
    }
    private Result deny(Actor actor,Review review,String code,String message,List<String> before,long version) {
        audit(actor,review,"DENIED",code,before,before,version,version);return new Result(false,code,message,review.targetId(),version,false);
    }
    private void audit(Actor actor,Review review,String outcome,String code,List<String> before,List<String> after,long previous,long next) {
        jdbc.update("INSERT INTO site_admin_role_audit(request_id,actor_id,target_id,action,outcome,result_code,before_roles,after_roles,expected_version,before_version,after_version,reason,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            review.requestId().toString(),actor.id(),review.targetId(),action(review),outcome,code,String.join(",",before),String.join(",",after),review.expectedVersion(),previous,next,review.reason(),now());
    }
    @Transactional(readOnly=true)
    public Audits audits(Actor actor,String outcome,Long targetId,int page,int size) {
        authorize(actor,false);outcome=outcome==null?"ALL":outcome;
        if(!Set.of("ALL","SUCCESS","DENIED").contains(outcome)||page<0||page>100000||size<1||size>50||(targetId!=null&&targetId<1))throw error(HttpStatus.BAD_REQUEST,"조회 범위를 확인하세요.");
        var args=new ArrayList<Object>();String where=" WHERE 1=1";
        if(!outcome.equals("ALL")){where+=" AND a.outcome=?";args.add(outcome);}if(targetId!=null){where+=" AND a.target_id=?";args.add(targetId);}
        long total=jdbc.queryForObject("SELECT COUNT(*) FROM site_admin_role_audit a"+where,Long.class,args.toArray());
        args.add(size);args.add((long)page*size);
        var items=jdbc.query("SELECT a.*,m.display_name AS actor_name,t.display_name AS target_name FROM site_admin_role_audit a LEFT JOIN members m ON m.id=a.actor_id LEFT JOIN members t ON t.id=a.target_id"+where+" ORDER BY a.id DESC LIMIT ? OFFSET ?",
            (rs,n)->new Audit(rs.getLong("id"),rs.getLong("actor_id"),rs.getString("actor_name"),rs.getLong("target_id"),rs.getString("target_name"),rs.getString("action"),rs.getString("outcome"),rs.getString("result_code"),rs.getString("before_roles"),rs.getString("after_roles"),rs.getString("reason"),timestamp(rs,"recorded_at")),args.toArray());
        return new Audits(items,total,page,size);
    }
}
