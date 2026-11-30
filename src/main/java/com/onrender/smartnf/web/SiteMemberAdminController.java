package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.member.AccountIdentity;
import com.onrender.smartnf.member.SiteMemberAdminService;
import static com.onrender.smartnf.member.SiteMemberAdminService.*;
import jakarta.servlet.http.*;
import java.time.Instant;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@Controller
public class SiteMemberAdminController {
    private static final String PENDING="smartnf.site-admin.preview.v299";
    private final SiteMemberAdminService service;private final SmartNavigation navigation;private final CurrentHealthMember current;
    public SiteMemberAdminController(SiteMemberAdminService service,SmartNavigation navigation,CurrentHealthMember current) {this.service=service;this.navigation=navigation;this.current=current;}
    private Actor actor(Authentication auth) {
        if(!navigation.isAdmin(auth))throw new ResponseStatusException(HttpStatus.FORBIDDEN,"사이트 관리자 권한이 필요합니다.");
        return new Actor(current.id(auth),AccountIdentity.version(auth.getPrincipal()));
    }
    @GetMapping({"/admin/members","/admin/audit"})
    public String page(Authentication auth,HttpServletRequest request,HttpServletResponse response,Model model) {
        service.check(actor(auth));response.setHeader("Cache-Control","no-store");
        boolean audit=request.getRequestURI().endsWith("/audit");
        model.addAttribute("adminTitle",audit?"회원 권한 변경 이력":"회원·권한 관리");
        model.addAttribute("adminPath",audit?"/admin/audit":"/admin/members");model.addAttribute("adminSections",navigation.adminSections(auth));
        return audit?"admin/audit":"admin/members";
    }
    @GetMapping("/api/admin/members") @ResponseBody
    public ResponseEntity<Directory> members(Authentication auth,@RequestParam(name="q",defaultValue="")String q,
            @RequestParam(name="status",defaultValue="ALL")String status,@RequestParam(name="role",defaultValue="ALL")String role,
            @RequestParam(name="page",defaultValue="0")int page,@RequestParam(name="size",defaultValue="20")int size) {
        return response(service.members(actor(auth),q,status,role,page,size));
    }
    @GetMapping("/api/admin/member-audit") @ResponseBody
    public ResponseEntity<Audits> audits(Authentication auth,@RequestParam(name="outcome",defaultValue="ALL")String outcome,@RequestParam(name="targetId",required=false)Long targetId,
            @RequestParam(name="page",defaultValue="0")int page,@RequestParam(name="size",defaultValue="20")int size) {
        return response(service.audits(actor(auth),outcome,targetId,page,size));
    }
    private record Pending(Actor actor,Review review,long expires,Result result) {}
    public record Preview(String token,String expires,Review review) {}
    public record Confirm(String token,String confirmation,Boolean confirmed) {}
    @PostMapping("/api/admin/members/role-preview") @ResponseBody
    public ResponseEntity<Preview> preview(Authentication auth,@RequestBody Change input,HttpSession session) {
        Actor actor=actor(auth);
        synchronized(session) {
            session.removeAttribute(PENDING);
            var review=service.prepare(actor,input);long expires=System.currentTimeMillis()+300000;
            session.setAttribute(PENDING,new Pending(actor,review,expires,null));
            return response(new Preview(review.requestId().toString(),Instant.ofEpochMilli(expires).toString(),review));
        }
    }
    @PostMapping("/api/admin/members/role-confirm") @ResponseBody
    public ResponseEntity<Result> confirm(Authentication auth,@RequestBody Confirm input,HttpSession session) {
        Actor actor=actor(auth);
        synchronized(session) {
            Object value=session.getAttribute(PENDING);
            if(!(value instanceof Pending pending)||input==null||input.token()==null||!pending.review().requestId().toString().equals(input.token())
                    ||!pending.actor().equals(actor)||pending.expires()<System.currentTimeMillis())
                throw new ResponseStatusException(HttpStatus.CONFLICT,"변경 확인이 만료되었거나 다른 요청입니다. 다시 확인하세요.");
            if(!Boolean.TRUE.equals(input.confirmed())||!Long.toString(pending.review().targetId()).equals(input.confirmation()))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"대상 회원번호와 확인 항목을 입력하세요.");
            service.check(actor);
            Result result=pending.result()==null?service.apply(actor,pending.review()):pending.result();
            session.setAttribute(PENDING,new Pending(actor,pending.review(),pending.expires(),result));
            if(result.ok()&&result.reauthenticate()){session.invalidate();SecurityContextHolder.clearContext();}
            return response(result);
        }
    }
    private static <T>ResponseEntity<T> response(T body) {return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);}
}
