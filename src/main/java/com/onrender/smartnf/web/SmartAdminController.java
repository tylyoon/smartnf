package com.onrender.smartnf.web;

import java.util.*;
import jakarta.servlet.http.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.server.ResponseStatusException;

@Controller
public class SmartAdminController {
    private final SmartNavigation navigation;private final JdbcTemplate jdbc;
    public SmartAdminController(SmartNavigation navigation,JdbcTemplate jdbc) {this.navigation=navigation;this.jdbc=jdbc;}
    public record Metric(String label,String value) {}
    @GetMapping({"/admin","/admin/health","/admin/recipes","/admin/business"})
    public String page(Authentication auth,HttpServletRequest request,HttpServletResponse response,Model model) {
        if(!navigation.isAdmin(auth))throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        response.setHeader("Cache-Control","no-store");
        String path=request.getRequestURI().substring(request.getContextPath().length());
        String domain=switch(path) {case "/admin/health"->"HEALTH";case "/admin/recipes"->"RECIPE";case "/admin/business"->"BUSINESS";default->"ALL";};
        model.addAttribute("adminTitle",switch(domain) {case "HEALTH"->"헬스케어 관리";case "RECIPE"->"AI 레시피·식단 관리";case "BUSINESS"->"스마트 푸드 비즈니스 관리";default->"통합 관리자";});
        model.addAttribute("adminPath",path);model.addAttribute("adminDomain",domain);
        var allowed=navigation.allowed(auth);
        model.addAttribute("adminSections",navigation.adminSections(auth));
        Set<String> ids=switch(domain) {
            case "HEALTH"->Set.of("health","health-edit","care","feedback","admin-reference-data");
            case "RECIPE"->Set.of("photos","recommend","simulator","recipes","offers");
            case "BUSINESS"->Set.of("documents","mail","partners","orders","payment","operations");
            default->Set.of("admin-health","admin-recipes","admin-business","photos","admin-members","admin-audit");
        };
        model.addAttribute("adminLinks",allowed.stream().filter(p->ids.contains(p.id())).toList());
        model.addAttribute("adminMetrics",List.of(new Metric("등록 회원",count("SELECT COUNT(*) FROM members")),
            new Metric("사진 검토 후보",count("SELECT COUNT(*) FROM recipe_photo_candidates WHERE approved=FALSE AND rejected=FALSE AND image_url IS NOT NULL")),
            new Metric("승인 사진",count("SELECT COUNT(*) FROM recipe_photo_candidates WHERE approved=TRUE AND rejected=FALSE")),
            new Metric("로그인 이메일 확인 완료",count("SELECT COUNT(*) FROM local_credentials WHERE email_verified_at IS NOT NULL")),
            new Metric("비밀번호 복구 기록",count("SELECT COUNT(*) FROM account_security_events WHERE event_type='PASSWORD_RESET'"))));
        return "admin/hub";
    }
    @GetMapping("/admin/health/reference-data")
    public String referenceData(Authentication auth,HttpServletResponse response,Model model) {
        if(!navigation.isAdmin(auth))throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        response.setHeader("Cache-Control","no-store");
        model.addAttribute("adminTitle","기준 데이터 관리");
        model.addAttribute("adminPath","/admin/health");
        model.addAttribute("adminDomain","HEALTH");
        model.addAttribute("adminSections",navigation.adminSections(auth));
        return "admin/health-reference-data";
    }
    private String count(String sql) {
        try {Long result=jdbc.queryForObject(sql,Long.class);return result==null?"조회 불가":Long.toString(result);}
        catch(org.springframework.dao.DataAccessException e) {return "조회 불가";}
    }
}
