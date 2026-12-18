package com.onrender.smartnf.web;

import java.util.Set;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

/** 화면 검토 전용: DB·개인정보·업무 실행과 연결하지 않습니다. */
@Controller
public class PreviewController {
    private static final Set<String> PAGES = Set.of(
        "health",
        "health/profile",
        "health/meals",
        "health/weight",
        "recipes",
        "recipes/simulator",
        "recipes/recommend",
        "recipes/detail",
        "recipes/offers",
        "shopping",
        "business",
        "business/shop",
        "business/orders",
        "business/partners",
        "business/purchase",
        "business/documents",
        "business/jobs",
        "business/payment",
        "business/operations",
        "business/integrations",
        "community",
        "community/notices",
        "community/board",
        "community/post",
        "community/write",
        "mypage",
        "mypage/review",
        "mypage/profile",
        "mypage/saved",
        "mypage/history",
        "mypage/reports",
        "account/signup",
        "account/recover",
        "about",
        "about/location",
        "health/info",
        "health/foods",
        "health/recommendations",
        "health/diet",
        "health/feedback",
        "mypage/state",
        "mypage/meals",
        "mypage/weight",
        "mypage/feedback",
        "mypage/consent",
        "about/contact");

    @GetMapping("/preview/{area}")
    public String section(@PathVariable String area, Model model) {
        if ("account".equals(area)) return "redirect:/preview/account/signup";
        if ("shopping".equals(area)) model.addAttribute("smartnfShoppingHome", true);
        return page(area);
    }

    @GetMapping("/preview/recipes/offers")
    public String legacyOffers(@org.springframework.web.bind.annotation.RequestParam(required=false) String view,
                               jakarta.servlet.http.HttpServletRequest request,
                               org.springframework.web.servlet.mvc.support.RedirectAttributes redirect) {
        for (String key : Set.of("ingredient","grams","listId","entryNo","listRevision","date","unit")) {
            String value = request.getParameter(key);
            if (value != null && value.length() <= 200) redirect.addAttribute(key,value);
        }
        return "redirect:/preview/shopping/" + (view == null || "shopping".equals(view) ? "lists" : "compare");
    }

    @GetMapping("/preview/shopping/{screen:compare|online|stores}")
    public String shopping(@PathVariable String screen, Model model) {
        model.addAttribute("smartnfShoppingHome", true);
        if ("stores".equals(screen)) return "preview/shopping-stores";
        model.addAttribute("purchaseView", screen);
        return "online".equals(screen)?"preview/shopping-selected":"preview/shopping-offers";
    }

    @GetMapping("/preview/{area}/{screen}")
    public String screen(@PathVariable String area, @PathVariable String screen) {
        if ("business".equals(area) && "data".equals(screen)) {
            return "redirect:/admin/health/reference-data";
        }
        if ("recipes".equals(area) && "pantry".equals(screen)) {
            return "redirect:/preview/recipes/recommend?mode=ingredients";
        }
        if ("health".equals(area)) {
            if ("profile".equals(screen)) return "redirect:/preview/mypage/state";
            if ("meals".equals(screen)) return "redirect:/preview/mypage/meals";
            if ("weight".equals(screen)) return "redirect:/preview/mypage/weight";
        }
        return page(area + "/" + screen);
    }

    private String page(String key) {
        if (!PAGES.contains(key)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return "preview/" + key;
    }
}
