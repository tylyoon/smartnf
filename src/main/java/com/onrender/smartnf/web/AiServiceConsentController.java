package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.member.MemberRepository;
import java.time.Instant;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

@Controller
public class AiServiceConsentController {
    private final CurrentHealthMember members;
    private final MemberRepository repository;

    public AiServiceConsentController(CurrentHealthMember members, MemberRepository repository) {
        this.members = members;
        this.repository = repository;
    }

    public record State(boolean agreed) {}

    @GetMapping("/api/me/ai-consent")
    public ResponseEntity<State> state(Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new State(agreed(auth)));
    }

    @GetMapping("/mypage/ai-consent")
    public String page(Authentication auth, Model model, jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        model.addAttribute("aiAgreed", agreed(auth));
        return "account/ai-consent";
    }

    @PostMapping("/mypage/ai-consent")
    public String change(Authentication auth, @RequestParam boolean agreed) {
        repository.changeAiConsent(members.id(auth), agreed, Instant.now());
        return "redirect:/mypage/ai-consent";
    }

    boolean agreed(Authentication auth) {
        return repository.aiConsent(members.id(auth));
    }
}
