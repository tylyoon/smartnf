package com.onrender.smartnf.web;

import java.util.*;
import java.io.IOException;
import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;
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
    private final SmartNavigation navigation;
    private final JdbcTemplate jdbc;
    private final AdminReferenceSources referenceSources = new AdminReferenceSources();
    private final NutritionCatalogVersions catalogs;
    private static final String REFERENCE_PAGE = "/admin/health/reference-data";
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(SmartAdminController.class);

    public SmartAdminController(SmartNavigation navigation, JdbcTemplate jdbc) {
        this(navigation, jdbc, null);
    }

    @Autowired
    public SmartAdminController(SmartNavigation navigation, JdbcTemplate jdbc, NutritionCatalogVersions catalogs) {
        this.navigation = navigation;
        this.jdbc = jdbc;
        this.catalogs = catalogs;
    }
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
            case "BUSINESS"->Set.of("documents","mail","partners","orders","inventory","settlements","operations");
            default->Set.of("admin-health","admin-recipes","admin-business","photos","admin-members","admin-audit");
        };
        model.addAttribute("adminLinks",allowed.stream().filter(p->ids.contains(p.id())).toList());
        model.addAttribute("adminMetrics", metrics(domain));
        model.addAttribute("adminSummary", switch (domain) {
            case "HEALTH" -> "건강정보·식사 기록의 운영 집계와 실제 기준 자료 상태를 확인합니다.";
            case "RECIPE" -> "사진 검토 대기, 승인 사진과 레시피·식단 사용 현황을 확인합니다.";
            case "BUSINESS" -> "전체 운영 건수를 확인한 뒤 선택한 업체의 업무 대기열에서 처리합니다.";
            default -> "회원 현황을 확인하고 담당 영역으로 이동합니다.";
        });
        return "admin/hub";
    }
    @GetMapping(REFERENCE_PAGE)
    public String referenceData(Authentication auth,HttpServletResponse response,Model model) {
        if(!navigation.isAdmin(auth))throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        response.setHeader("Cache-Control","no-store");
        model.addAttribute("adminTitle","기준 데이터 관리");
        model.addAttribute("adminPath","/admin/health");
        model.addAttribute("adminDomain","HEALTH");
        model.addAttribute("adminSections",navigation.adminSections(auth));
        var catalogView = catalogs == null ? null : catalogs.view();
        var manifest = catalogView == null ? referenceSources.bundledNutrition() : catalogView.manifest();
        model.addAttribute("referenceSources", referenceSources.sources(manifest));
        if (catalogView != null) {
            var registry = catalogView.registry();
            model.addAttribute("nutritionRegistry", registry);
            model.addAttribute("currentNutrition", manifest == null ? "자료 확인 필요" : manifest.path("version").asText());
            model.addAttribute("bundledNutrition", catalogs.bundledVersion());
            model.addAttribute("nutritionHistory", registry.history().stream().limit(30).toList());
        }
        return "admin/health-reference-data";
    }
    @PostMapping(REFERENCE_PAGE + "/register")
    public String registerNutrition(Authentication auth, @RequestParam("package") MultipartFile upload,
                                    RedirectAttributes messages) {
        return changeNutrition(auth, messages, () -> {
            try (var stream = upload.getInputStream()) {
                var review = catalogs.register(stream, upload.getSize(), auth.getName());
                return review.version() + " 검증 완료. 출처와 자료를 확인한 뒤 승인하세요.";
            }
        });
    }

    @PostMapping(REFERENCE_PAGE + "/publish")
    public String publishNutrition(Authentication auth, @RequestParam String version, RedirectAttributes messages) {
        return changeNutrition(auth, messages, () -> {
            catalogs.publish(version, auth.getName());
            return version + " 서비스 반영 완료";
        });
    }

    @PostMapping(REFERENCE_PAGE + "/restore")
    public String restoreNutrition(Authentication auth, RedirectAttributes messages) {
        return changeNutrition(auth, messages, () -> {
            catalogs.restoreBundled(auth.getName());
            return "배포본 기준으로 복원했습니다.";
        });
    }

    @FunctionalInterface
    private interface NutritionChange { String apply() throws IOException; }

    private String changeNutrition(Authentication auth, RedirectAttributes messages, NutritionChange change) {
        if (!navigation.isAdmin(auth)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        try {
            messages.addFlashAttribute("nutritionMessage", change.apply());
        } catch (IllegalArgumentException e) {
            messages.addFlashAttribute("nutritionError", e.getMessage());
        } catch (IOException e) {
            LOG.warn("Nutrition catalog operation failed", e);
            messages.addFlashAttribute("nutritionError", "자료를 저장할 수 없습니다. 서버의 기준 데이터 저장 경로를 확인하세요.");
        }
        return "redirect:" + REFERENCE_PAGE;
    }

    private List<Metric> metrics(String domain) {
        return switch (domain) {
            case "HEALTH" -> List.of(
                    metric("건강정보 저장 회원", "SELECT COUNT(DISTINCT member_id) FROM health_profile_versions"),
                    metric("일일 건강 기록", "SELECT COUNT(*) FROM health_daily_records WHERE deleted=FALSE"),
                    metric("식사 기록 일자", "SELECT COUNT(*) FROM health_meal_days WHERE deleted=FALSE"));
            case "RECIPE" -> List.of(
                    metric("검토할 사진", "SELECT COUNT(*) FROM recipe_photo_candidates WHERE approved=FALSE AND rejected=FALSE AND image_url IS NOT NULL"),
                    metric("승인 사진", "SELECT COUNT(*) FROM recipe_photo_candidates WHERE approved=TRUE AND rejected=FALSE"),
                    metric("저장 레시피", "SELECT COUNT(*) FROM my_recipes"),
                    metric("식단 계획 일자", "SELECT COUNT(*) FROM food_plan_days"));
            case "BUSINESS" -> List.of(
                    metric("등록 업체", "SELECT COUNT(*) FROM b2b_org"),
                    metric("내부 결재 대기", "SELECT COUNT(*) FROM b2b_approval_request WHERE state='PENDING'"),
                    metric("판매자 승인 대기", "SELECT COUNT(*) FROM b2b_orders WHERE state='REQUESTED'"),
                    metric("변경·반품 처리 대기", "SELECT COUNT(*) FROM b2b_claim WHERE state='OPEN'"));
            default -> List.of(
                    metric("등록 회원", "SELECT COUNT(*) FROM members"),
                    metric("로그인 이메일 확인 완료", "SELECT COUNT(*) FROM local_credentials WHERE email_verified_at IS NOT NULL"),
                    metric("비밀번호 복구 기록", "SELECT COUNT(*) FROM account_security_events WHERE event_type='PASSWORD_RESET'"));
        };
    }

    private Metric metric(String label, String sql) {
        return new Metric(label, count(sql));
    }

    private String count(String sql) {
        try {Long result=jdbc.queryForObject(sql,Long.class);return result==null?"조회 불가":Long.toString(result);}
        catch(org.springframework.dao.DataAccessException e) {return "조회 불가";}
    }
}
