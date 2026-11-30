package com.onrender.smartnf.member;

import com.onrender.smartnf.health.CurrentHealthMember;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

@Controller
public class AccountProofController {
    private final CurrentHealthMember current;
    private final AccountProofService proofs;
    private final AccountMail mail;

    public AccountProofController(CurrentHealthMember current,AccountProofService proofs,AccountMail mail) {
        this.current=current;
        this.proofs=proofs;
        this.mail=mail;
    }

    @GetMapping("/account/recover")
    String recovery(Model model,HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        model.addAttribute("recoveryMailReady",mail.ready());
        return "account/recover";
    }

    @PostMapping("/account/recover/request")
    String requestRecovery(@RequestParam("email") String email,RedirectAttributes flash) {
        proofs.requestReset(email);
        flash.addFlashAttribute("recoveryStatus","확인된 이메일과 발송 설정이 있는 경우 복구 코드를 보내드립니다. 코드는 10분간 유효합니다.");
        return "redirect:/account/recover";
    }

    @PostMapping("/account/recover/confirm")
    String reset(@RequestParam("email") String email,@RequestParam("code") String code,@RequestParam("password") String password,
                 @RequestParam("passwordConfirm") String passwordConfirm,RedirectAttributes flash) {
        if(proofs.reset(email,code,password,passwordConfirm))return "redirect:/login?recovered";
        flash.addFlashAttribute("recoveryStatus","복구하지 못했습니다. 이메일·코드·유효 시간과 새 비밀번호 조건을 확인해 주세요.");
        return "redirect:/account/recover";
    }

    @PostMapping("/mypage/account/verify/request")
    String requestVerification(Authentication auth,@RequestParam("currentPassword") String currentPassword,RedirectAttributes flash) {
        flash.addFlashAttribute("accountMessage",proofs.requestVerification(current.id(auth),
            AccountIdentity.version(auth.getPrincipal()),currentPassword));
        return "redirect:/mypage/account";
    }

    @PostMapping("/mypage/account/verify/confirm")
    String verify(Authentication auth,@RequestParam("code") String code,RedirectAttributes flash) {
        boolean confirmed=proofs.verifyEmail(current.id(auth),AccountIdentity.version(auth.getPrincipal()),code);
        flash.addFlashAttribute("accountMessage",confirmed?"로그인 이메일을 확인했습니다. 비밀번호 복구에 사용할 수 있습니다."
            :"이메일을 확인하지 못했습니다. 코드와 유효 시간을 확인한 뒤 다시 시도해 주세요.");
        return "redirect:/mypage/account";
    }
}
