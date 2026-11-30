package com.onrender.smartnf.member;

import java.time.*;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static com.onrender.smartnf.member.AccountSecurityRules.*;

@Service
@Transactional
public class AccountProofService {
    private static final String VERIFY="VERIFY", RESET="RESET";
    private final JdbcTemplate jdbc;
    private final AccountSettingsService settings;
    private final AccountMail mail;
    private final PasswordEncoder passwords;

    private record Identity(long version,String email,boolean verified) {}
    private record Proof(String hash,long version,LocalDateTime expires,int failures) {}
    public record SecurityEvent(String label,LocalDateTime at) {}

    public AccountProofService(JdbcTemplate jdbc,AccountSettingsService settings,AccountMail mail,PasswordEncoder passwords) {
        this.jdbc=jdbc;
        this.settings=settings;
        this.mail=mail;
        this.passwords=passwords;
    }

    public String requestVerification(long member,long version,String password) {
        if(!mail.ready())return "메일 발송 설정이 필요합니다.";
        if(!settings.confirmLocalPassword(member,version,password))return "현재 비밀번호를 확인해 주세요. 반복 실패하면 계정 변경이 제한됩니다.";
        var id=lock(member);
        if(id==null||id.version()!=version)return "다시 로그인해 주세요.";
        if(id.verified())return "이미 확인한 로그인 이메일입니다.";
        return issue(member,id,VERIFY)?"10분 이내에 메일로 받은 확인 코드를 입력해 주세요.":"유효한 확인 코드가 있습니다. 만료 후 다시 요청할 수 있습니다.";
    }

    public boolean verifyEmail(long member,long version,String code) {
        var id=lock(member);
        if(id==null||id.version()!=version||id.verified()||!match(member,id,VERIFY,code))return false;
        jdbc.update("UPDATE local_credentials SET email_verified_at=? WHERE member_id=?",now(),member);
        jdbc.update("DELETE FROM account_email_proofs WHERE member_id=? AND purpose=?",member,VERIFY);
        record(jdbc,member,"EMAIL_VERIFIED");
        return true;
    }

    public void requestReset(String input) {
        if(!mail.ready())return;
        String email=MemberService.normalizeEmail(input);
        if(!validEmail(email))return;
        Long member=find(email);
        if(member==null)return;
        var id=lock(member);
        if(id!=null&&id.verified()&&id.email().equals(email))issue(member,id,RESET);
    }

    public boolean reset(String input,String code,String next,String confirm) {
        if(!validPassword(next)||!next.equals(confirm))return false;
        String email=MemberService.normalizeEmail(input);
        if(!validEmail(email))return false;
        Long member=find(email);
        if(member==null)return false;
        var id=lock(member);
        if(id==null||!id.verified()||!id.email().equals(email)||!match(member,id,RESET,code))return false;
        jdbc.update("UPDATE local_credentials SET password_hash=?,password_changed_at=? WHERE member_id=?",
            passwords.encode(next),now(),member);
        jdbc.update("UPDATE members SET auth_version=auth_version+1,updated_at=? WHERE id=?",now(),member);
        jdbc.update("DELETE FROM member_email_changes WHERE member_id=?",member);
        jdbc.update("DELETE FROM account_email_proofs WHERE member_id=?",member);
        jdbc.update("DELETE FROM member_account_security WHERE member_id=?",member);
        record(jdbc,member,"PASSWORD_RESET");
        return true;
    }

    public List<SecurityEvent> events(long member) {
        return jdbc.query("""
            SELECT event_type,recorded_at FROM account_security_events
            WHERE member_id=? ORDER BY id DESC LIMIT 12
            """,(row,index)->new SecurityEvent(switch(row.getString(1)){
                case "EMAIL_VERIFIED" -> "로그인 이메일 확인";
                case "EMAIL_CHANGED" -> "로그인 이메일 변경";
                case "PASSWORD_CHANGED" -> "비밀번호 변경";
                case "PASSWORD_RESET" -> "비밀번호 복구";
                default -> "계정 보안 활동";
            },row.getTimestamp(2).toLocalDateTime()),member);
    }

    static void record(JdbcTemplate jdbc,long member,String event) {
        jdbc.update("INSERT INTO account_security_events(member_id,event_type,recorded_at) VALUES (?,?,?)",
            member,event,now());
    }

    private Long find(String email) {
        return jdbc.queryForList("SELECT member_id FROM local_credentials WHERE login_email=?",Long.class,email)
            .stream().findFirst().orElse(null);
    }

    private Identity lock(long member) {
        Long version=jdbc.queryForList("SELECT auth_version FROM members WHERE id=? AND status='ACTIVE' FOR UPDATE",
            Long.class,member).stream().findFirst().orElse(null);
        if(version==null)return null;
        return jdbc.query("SELECT login_email,email_verified_at FROM local_credentials WHERE member_id=? FOR UPDATE",
            (row,index)->new Identity(version,row.getString(1),row.getTimestamp(2)!=null),member).stream().findFirst().orElse(null);
    }

    private Proof read(long member,String purpose) {
        return jdbc.query("""
            SELECT code_hash,auth_version,expires_at,failures FROM account_email_proofs
            WHERE member_id=? AND purpose=? FOR UPDATE
            """,(row,index)->new Proof(row.getString(1),row.getLong(2),row.getTimestamp(3).toLocalDateTime(),row.getInt(4)),
            member,purpose).stream().findFirst().orElse(null);
    }

    private boolean issue(long member,Identity id,String purpose) {
        var old=read(member,purpose);
        var now=now();
        if(old!=null&&old.version()==id.version()&&old.expires().isAfter(now))return false;
        String code=token();
        jdbc.update("DELETE FROM account_email_proofs WHERE member_id=? AND purpose=?",member,purpose);
        jdbc.update("""
            INSERT INTO account_email_proofs(member_id,purpose,code_hash,auth_version,expires_at,failures)
            VALUES (?,?,?,?,?,0)
            """,member,purpose,hash(code),id.version(),now.plusMinutes(10));
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { mail.queueProof(id.email(),code,purpose.equals(RESET)); }
        });
        return true;
    }

    private boolean match(long member,Identity id,String purpose,String code) {
        var proof=read(member,purpose);
        if(proof==null||proof.version()!=id.version()||proof.failures()>=5||!proof.expires().isAfter(now()))return false;
        if(matches(code,proof.hash()))return true;
        jdbc.update("UPDATE account_email_proofs SET failures=failures+1 WHERE member_id=? AND purpose=?",member,purpose);
        return false;
    }

    private static LocalDateTime now(){return LocalDateTime.now(ZoneOffset.UTC);}
}
