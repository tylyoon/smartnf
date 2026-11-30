package com.onrender.smartnf.health;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class HealthPrivacyActivityController {
    private final CurrentHealthMember current;
    private final HealthPrivacyActivity history;

    public HealthPrivacyActivityController(CurrentHealthMember current,HealthPrivacyActivity history) {
        this.current=current;
        this.history=history;
    }

    @GetMapping("/mypage/privacy/activity")
    String page(Authentication auth,Model model,HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        model.addAttribute("privacyEvents",history.recent(current.id(auth)));
        return "health/privacy-activity";
    }
}
