package com.onrender.smartnf.web;

import java.util.*;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class SmartAssistantController {
    private final SmartNavigation navigation;private final SmartAssistantClient ai;
    private final SmartRecipeAssistant recipes;
    @org.springframework.beans.factory.annotation.Autowired
    public SmartAssistantController(SmartNavigation navigation,SmartAssistantClient ai,SmartRecipeAssistant recipes) {this.navigation=navigation;this.ai=ai;this.recipes=recipes;}
    public SmartAssistantController(SmartNavigation navigation,SmartAssistantClient ai) {this(navigation,ai,null);}
    public record Message(String message,String current,boolean useAi) {}
    public record Reply(String text,String action,List<SmartNavigation.Page> pages,String source,List<RecipeGenerationController.Recipe> recipes) {
        public Reply(String text,String action,List<SmartNavigation.Page> pages,String source) {this(text,action,pages,source,List.of());}
    }
    @GetMapping("/api/me/navigation")
    public ResponseEntity<?> catalogue(Authentication auth) {
        requireMember(auth);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("pages",navigation.allowed(auth),"aiConfigured",ai.configured()));
    }
    @PostMapping("/api/me/assistant")
    public ResponseEntity<Reply> reply(Authentication auth,@RequestBody Message request,HttpSession session) {
        requireMember(auth);
        if(request==null||request.message()==null||request.message().isBlank()||request.message().length()>500)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"메시지는 1~500자로 입력하세요.");
        synchronized(session) {
            long now=System.currentTimeMillis();Object state=session.getAttribute("smartnf.assistant.window");
            long[] window=state instanceof long[] w&&now-w[0]<60000?w:new long[]{now,0};
            if(window[1]>=20)throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"잠시 후 다시 이용하세요.");
            window[1]++;session.setAttribute("smartnf.assistant.window",window);
        }
        List<SmartNavigation.Page> pages=navigation.allowed(auth);String message=request.message().strip();
        var current=navigation.current(request.current(),pages);
        Reply result=recipes==null?null:recipes.reply(auth,message,request.useAi(),session);
        if(result==null)result=guide(message,current,pages,navigation.isAdmin(auth));
        if(result==null&&request.useAi()) {
            var answer=ai.answer(message,current==null?"":current.id(),pages);
            if(answer!=null)result=new Reply(answer.text(),"CHOICES",pages.stream().filter(p->answer.ids().contains(p.id())).toList(),"GEMINI");
            else result=new Reply("AI 답변을 지금 이용할 수 없습니다. 기능 안내와 아래 메뉴로 계속 이용하세요.","CHOICES",fallback(current,pages),"GUIDE");
        }
        if(result==null)result=new Reply("원하는 작업을 골라 주세요. 예: ‘내 레시피 열어줘’, ‘혈압 기록할래’, ‘거래명세서는 어디에 올려?’ AI 기능 안내를 사용하면 입력한 메시지만 Gemini로 전송합니다.","CHOICES",fallback(current,pages),"GUIDE");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }
    private static void requireMember(Authentication auth) {
        if(auth==null||!auth.isAuthenticated()||auth.getAuthorities().stream().noneMatch(a->Set.of("ROLE_USER","ROLE_ADMIN").contains(a.getAuthority())))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    }
    private static List<SmartNavigation.Page> fallback(SmartNavigation.Page current,List<SmartNavigation.Page> pages) {
        return current!=null?List.of(current):pages.stream().filter(p->Set.of("dashboard","recipes","documents").contains(p.id())).toList();
    }
    static Reply guide(String message,SmartNavigation.Page current,List<SmartNavigation.Page> pages,boolean admin) {
        String value=message.toLowerCase(Locale.ROOT).replaceAll("\\s+","");
        if(value.contains("이화면")||value.contains("여기서")||value.contains("현재화면"))
            return new Reply(current==null?"현재 화면의 안내가 아직 등록되지 않았습니다. 원하는 메뉴를 선택해 주세요.":current.label()+": "+current.help(),"CHOICES",current==null?List.of():List.of(current),"GUIDE");
        if(!admin&&(value.contains("관리자")||value.contains("사진관리")||value.contains("사진검토")||value.contains("사진승인")||value.contains("기준데이터관리")||value.contains("헬스케어데이터운영")))
            return new Reply("사이트 관리자 권한이 필요한 기능입니다. 업체 관리자 직무와는 별도입니다.","CHOICES",List.of(),"GUIDE");
        // A request mentioning a mutation always stays explanatory, even when a page matches.
        boolean mutation=value.matches(".*(삭제|취소|환불해|결제해|주문해|저장해|승인해|등록해|탈퇴해).*"), question=value.matches(".*(어디|어떻게|방법|뭐|무엇|가능|설명|알려).*"), move=value.matches(".*(열어|이동|보여|가줘|기록할|기록하고|만들고|만들래).*" );
        var scored=new ArrayList<Map.Entry<SmartNavigation.Page,Integer>>();
        for(var page:pages) {
            int score=page.keywords().stream().map(k->k.toLowerCase(Locale.ROOT).replaceAll("\\s+","")).filter(value::contains).mapToInt(String::length).max().orElse(0);
            if(score>0)scored.add(Map.entry(page,score));
        }
        scored.sort(Comparator.<Map.Entry<SmartNavigation.Page,Integer>>comparingInt(Map.Entry::getValue).reversed());
        if(scored.isEmpty()) {
            if(value.contains("식단"))return new Reply("식단을 새로 구성할까요, 저장한 계획을 볼까요?","CHOICES",pages.stream().filter(p->Set.of("plans","simulator").contains(p.id())).toList(),"GUIDE");
            return null;
        }
        var best=scored.getFirst();var matches=scored.stream().filter(e->e.getValue().equals(best.getValue())).limit(3).map(Map.Entry::getKey).toList();
        boolean navigate=move&&!question&&!mutation&&matches.size()==1;
        String text=matches.size()>1?"원하는 작업을 선택하세요.":best.getKey().label()+": "+best.getKey().help();
        if(mutation)text+=" 변경이나 결제는 이 채팅에서 실행하지 않습니다. 해당 화면에서 대상과 내용을 확인한 뒤 진행하세요.";
        return new Reply(text,navigate?"NAVIGATE":"CHOICES",matches,"GUIDE");
    }
}
