package com.onrender.smartnf.web;

import com.onrender.smartnf.health.PeriodFeedbackService;
import com.onrender.smartnf.health.HealthPrivacyActivity;
import com.onrender.smartnf.member.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.*;
import org.springframework.security.web.csrf.DefaultCsrfToken;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.FileTemplateResolver;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;
import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.time.*;
import java.util.*;

class PhotoAndPages307Tests {
    @Test void onlyApprovedPhotoIsReturnedWhileNoContentExplainsReviewState() {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:photo307;MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        var jdbc=new JdbcTemplate(ds);
        jdbc.execute("""
            CREATE TABLE recipe_photo_candidates(dish_key VARCHAR(100) PRIMARY KEY,dish_name VARCHAR(100),image_url VARCHAR(255),
              source_url VARCHAR(255),author VARCHAR(100),photo_license VARCHAR(100),photo_license_url VARCHAR(255),
              photo_provider VARCHAR(100),photo_title VARCHAR(100),approved BOOLEAN DEFAULT FALSE,rejected BOOLEAN DEFAULT FALSE,
              search_status VARCHAR(30),checked_at TIMESTAMP,search_term VARCHAR(100))
            """);
        var photos=new RecipePhotoController(jdbc,"","",false,8091);
        var query=new RecipePhotoController.Lookup("브로콜리볶음",false);
        var absent=photos.lookup(query);
        assertEquals(204,absent.getStatusCode().value());
        assertEquals("NOT_REGISTERED",absent.getHeaders().getFirst("X-SmartNF-Photo-State"));
        photos.lookup(new RecipePhotoController.Lookup(query.name(),true));
        assertEquals("READY",photos.lookup(query).getHeaders().getFirst("X-SmartNF-Photo-State"));
        jdbc.update("UPDATE recipe_photo_candidates SET image_url=?,search_status='FOUND'","https://upload.wikimedia.org/photo.jpg");
        var review=photos.lookup(query);
        assertEquals(204,review.getStatusCode().value());
        assertNull(review.getBody());
        assertEquals("REVIEW",review.getHeaders().getFirst("X-SmartNF-Photo-State"));
        jdbc.update("UPDATE recipe_photo_candidates SET approved=TRUE");
        assertEquals("https://upload.wikimedia.org/photo.jpg",photos.lookup(query).getBody().image());
    }

    @Test void actualFeedbackRecoveryAndAccountTemplatesRenderWithoutInventingRecords() throws Exception {
        var resolver=new FileTemplateResolver();
        resolver.setPrefix("src/main/resources/templates/");resolver.setSuffix(".html");
        resolver.setTemplateMode("HTML");resolver.setCharacterEncoding("UTF-8");
        var engine=new SpringTemplateEngine();
        engine.setTemplateResolver(resolver);
        var servlet=new MockServletContext();
        var request=new MockHttpServletRequest(servlet,"GET","/mypage/feedback");
        var context=new WebContext(JakartaServletWebApplication.buildApplication(servlet)
            .buildExchange(request,new MockHttpServletResponse()),Locale.KOREAN);
        context.setVariable("_csrf",new DefaultCsrfToken("X-CSRF-TOKEN","_csrf","fixture"));
        context.setVariable("smartnfAccountKey","member:17");
        context.setVariable("smartMyPageLinks",List.of());
        var first=LocalDate.of(2026,11,20);
        var second=first.plusDays(2);
        context.setVariable("from",first);context.setVariable("to",second);
        var weight=new PeriodFeedbackService.Weight(first,BigDecimal.valueOf(71),second,BigDecimal.valueOf(70),BigDecimal.valueOf(-1),2);
        context.setVariable("summary",new PeriodFeedbackService.Summary(3,2,1,1,1,1,1,1,weight,true,true,"SMARTNF-RECORD-COVERAGE-1"));
        var feedback=engine.process("health/period-feedback",context);
        assertTrue(feedback.contains("/mypage/daily?date=2026-11-22"));
        assertTrue(feedback.contains("차이 -1kg"));
        assertTrue(feedback.contains("시뮬레이터 식단 1끼"));
        context.setVariable("recoveryMailReady",true);
        var recovery=engine.process("account/recover",context);
        assertTrue(recovery.contains("action=\"/account/recover/confirm\""));
        context.setVariable("recoveryMailReady",false);
        assertFalse(engine.process("account/recover",context).contains("action=\"/account/recover/confirm\""));
        context.setVariable("account",new AccountSettingsService.Snapshot("회원","test@example.test",List.of(),true,false));
        context.setVariable("securityEvents",List.of(new AccountProofService.SecurityEvent("비밀번호 복구",
            LocalDateTime.of(2026,11,25,1,15))));
        var account=engine.process("account/settings",context);
        assertTrue(account.contains("/mypage/account/verify/request"));
        assertTrue(account.contains("2026-11-25 10:15"));
        context.setVariable("privacyEvents",List.of(new HealthPrivacyActivity.Event("건강정보 조회",
            LocalDateTime.of(2026,11,25,15,20))));
        var privacy=engine.process("health/privacy-activity",context);
        assertTrue(privacy.contains("건강정보 조회"));
        assertTrue(privacy.contains("2026-11-25 15:20"));
        Path out=Path.of("build/verification307");
        Files.createDirectories(out);
        Files.writeString(out.resolve("feedback.html"),feedback);
        Files.writeString(out.resolve("recovery.html"),recovery);
        Files.writeString(out.resolve("account.html"),account);
    }
}
