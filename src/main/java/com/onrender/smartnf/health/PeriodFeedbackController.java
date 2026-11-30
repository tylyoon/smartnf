package com.onrender.smartnf.health;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.time.*;
import java.time.temporal.ChronoUnit;

@Controller
public class PeriodFeedbackController {
    private final CurrentHealthMember current;
    private final PeriodFeedbackService feedback;

    public PeriodFeedbackController(CurrentHealthMember current, PeriodFeedbackService feedback) {
        this.current = current;
        this.feedback = feedback;
    }

    @GetMapping("/mypage/feedback")
    String page(Authentication auth, Model model, HttpServletResponse response,
                @RequestParam(name = "from", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                @RequestParam(name = "to", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        long member = current.id(auth);
        response.setHeader("Cache-Control", "no-store");
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        LocalDate end = to == null ? today : to;
        LocalDate start = from == null ? end.minusDays(6) : from;
        model.addAttribute("from", start);
        model.addAttribute("to", end);
        model.addAttribute("latestRecordDate", today);
        long days = ChronoUnit.DAYS.between(start, end) + 1;
        if (days < 1 || days > 31 || start.getYear() < 1900 || end.isAfter(today)) {
            model.addAttribute("rangeError", "시작일과 종료일을 확인해 주세요. 오늘까지 최대 31일을 조회할 수 있습니다.");
        } else {
            model.addAttribute("summary", feedback.summarize(member, start, end));
        }
        return "health/period-feedback";
    }
}
