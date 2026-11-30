package com.onrender.smartnf.member;

import com.onrender.smartnf.health.*;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.mock.web.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import static org.junit.jupiter.api.Assertions.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

class AccountProof307Tests {
    private static final String OLD="original-password123!", NEXT="different-password456!";
    private static final String A="one@example.test", B="two@example.test";
    private JdbcTemplate jdbc;
    private TransactionTemplate tx;
    private AccountProofService proofs;
    private AccountSettingsService settings;
    private MemberRepository members;
    private TestMail mail;
    private long first,other;
    private record Sent(String email,String code,boolean recovery) {}

    private static class TestMail extends AccountMail {
        final List<Sent> sent=new ArrayList<>();
        TestMail(){super(null,false,"","");}
        @Override public boolean ready(){return true;}
        @Override void queueProof(String to,String code,boolean recovery){sent.add(new Sent(to,code,recovery));}
    }

    @BeforeEach void setup() {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:proof_"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new ClassPathResource("auth-test-schema.sql"),
            new ClassPathResource("health-test-schema.sql")).execute(ds);
        jdbc=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new JdbcTransactionManager(ds));
        members=new MemberRepository(jdbc);
        mail=new TestMail();
        var encoder=PasswordEncoderFactories.createDelegatingPasswordEncoder();
        settings=new AccountSettingsService(jdbc,encoder,mail,new HealthService(new HealthRepository(jdbc)));
        proofs=new AccountProofService(jdbc,settings,mail,encoder);
        first=members.insertMember("first",Instant.now());
        other=members.insertMember("other",Instant.now());
        members.insertCredential(first,A,encoder.encode(OLD),Instant.now());
        members.insertCredential(other,B,encoder.encode(OLD),Instant.now());
    }

    private void sendVerification(long id) { tx.execute(t->proofs.requestVerification(id,0,OLD)); }
    private boolean verify(long id,String code) { return tx.execute(t->proofs.verifyEmail(id,0,code)); }
    private void sendReset(String email) { tx.executeWithoutResult(t->proofs.requestReset(email)); }
    private boolean reset(String email,String code) { return tx.execute(t->proofs.reset(email,code,NEXT,NEXT)); }
    private String lastCode() { return mail.sent.getLast().code(); }

    @Test void verificationIsBoundToOwnerAndPurposeAndMailFollowsCommit() {
        sendReset(A);
        assertTrue(mail.sent.isEmpty());
        tx.executeWithoutResult(t->{proofs.requestVerification(first,0,OLD);t.setRollbackOnly();});
        assertTrue(mail.sent.isEmpty());
        sendVerification(first);
        var firstCode=lastCode();
        assertNotEquals(firstCode,jdbc.queryForObject("SELECT code_hash FROM account_email_proofs WHERE member_id=?",String.class,first));
        sendVerification(other);
        assertFalse(verify(other,firstCode));
        assertFalse(reset(A,firstCode));
        assertTrue(verify(first,firstCode));
        assertFalse(verify(first,firstCode));
        assertTrue(settings.snapshot(first,0).emailVerified());
        assertFalse(settings.snapshot(other,0).emailVerified());
        assertEquals("로그인 이메일 확인",proofs.events(first).getFirst().label());
        assertTrue(proofs.events(other).isEmpty());
    }

    @Test void recoveryIsSingleUseAndMembershipGenerationInvalidatesExistingLogin() throws Exception {
        sendVerification(first);
        assertTrue(verify(first,lastCode()));
        sendReset(A);
        var token=lastCode();
        sendReset(A);
        assertEquals(2,mail.sent.size());
        assertFalse(reset(B,token));
        assertTrue(reset(A,token));
        assertFalse(reset(A,token));
        assertEquals(1L,jdbc.queryForObject("SELECT auth_version FROM members WHERE id=?",Long.class,first));
        assertEquals(0L,jdbc.queryForObject("SELECT auth_version FROM members WHERE id=?",Long.class,other));
        assertEquals(List.of("비밀번호 복구","로그인 이메일 확인"),
            proofs.events(first).stream().map(AccountProofService.SecurityEvent::label).toList());

        var stale=new MemberPrincipal(new MemberRepository.LoginMember(first,A,"{noop}unused","first","ACTIVE",0),
            List.of(new SimpleGrantedAuthority("ROLE_USER")));
        var ctx=SecurityContextHolder.createEmptyContext();
        ctx.setAuthentication(new UsernamePasswordAuthenticationToken(stale,null,stale.getAuthorities()));
        SecurityContextHolder.setContext(ctx);
        try {
            var response=new MockHttpServletResponse();
            new AccountSessionFilter(jdbc).doFilter(new MockHttpServletRequest("GET","/mypage/account"),response,
                (request,res)->fail("Old generation reached the account controller"));
            assertEquals("/login",response.getRedirectedUrl());
        } finally { SecurityContextHolder.clearContext(); }
    }

    @Test void concurrentRecoveryRequestsConsumeAValidCodeOnce() throws Exception {
        sendVerification(first);
        assertTrue(verify(first,lastCode()));
        sendReset(A);
        String code=lastCode();
        var start=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)){
            Callable<Boolean> attempt=()->{start.await();return reset(A,code);};
            var firstResult=executor.submit(attempt);
            var secondResult=executor.submit(attempt);
            start.countDown();
            assertNotEquals(firstResult.get(15,TimeUnit.SECONDS),secondResult.get(15,TimeUnit.SECONDS));
        }
        assertEquals(1L,jdbc.queryForObject("SELECT auth_version FROM members WHERE id=?",Long.class,first));
    }

    @Test void expiryAttemptLimitAndPasswordChangesInvalidateCode() {
        sendVerification(first);
        assertTrue(verify(first,lastCode()));
        sendReset(A);
        var expired=lastCode();
        jdbc.update("UPDATE account_email_proofs SET expires_at=? WHERE member_id=?",LocalDateTime.now(ZoneOffset.UTC).minusSeconds(1),first);
        assertFalse(reset(A,expired));
        sendReset(A);
        var locked=lastCode();
        for(int n=0;n<5;n++)assertFalse(reset(A,AccountSecurityRules.token()));
        assertFalse(reset(A,locked));
        jdbc.update("UPDATE account_email_proofs SET expires_at=? WHERE member_id=?",LocalDateTime.now(ZoneOffset.UTC).minusSeconds(1),first);
        sendReset(A);
        var stale=lastCode();
        assertTrue(tx.execute(t->settings.password(first,0,OLD,NEXT,NEXT)).ok());
        assertFalse(reset(A,stale));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM account_email_proofs WHERE member_id=?",Integer.class,first));
    }
}
