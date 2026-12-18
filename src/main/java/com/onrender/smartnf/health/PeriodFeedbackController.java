package com.onrender.smartnf.health;

import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class PeriodFeedbackController {
    private final CurrentHealthMember current;

    public PeriodFeedbackController(CurrentHealthMember current) {
        this.current = current;
    }

    @GetMapping("/mypage/feedback")
    String page(Authentication authentication) {
        current.id(authentication);
        return "redirect:/mypage/daily#period-summary";
    }
}
