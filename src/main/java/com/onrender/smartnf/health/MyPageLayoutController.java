package com.onrender.smartnf.health;

import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.Authentication;
import com.onrender.smartnf.web.SmartAssistantClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/health/layout")
public class MyPageLayoutController {
    private final CurrentHealthMember current;private final MyPageLayoutService layouts;
    public MyPageLayoutController(CurrentHealthMember current,MyPageLayoutService layouts){this.current=current;this.layouts=layouts;}
    @Autowired(required=false) void setSuggestionClient(SmartAssistantClient client){this.client=client;}
    private SmartAssistantClient client;

    @GetMapping public MyPageLayout.State get(Authentication auth){return layouts.get(current.id(auth));}
    @PostMapping public MyPageLayout.State save(Authentication auth,@RequestBody MyPageLayout.Save request){return layouts.save(current.id(auth),request);}
    @PostMapping("/suggest") public MyPageLayout.Suggestion suggest(Authentication auth,@RequestBody MyPageLayout.Prompt request){
        long member=current.id(auth);
        var local=layouts.suggest(member,request);
        if(!request.allowExternal())return local;
        var ids=client==null?null:client.suggestWidgets(request.text(),Map.of(
            "care","관리항목","profile","건강정보 요약","bp","혈압 기록","weight","체중과 목표",
            "history","저장 이력","privacy","내 정보 보호","plans","식단 계획"));
        current.id(auth);
        if(ids==null)return new MyPageLayout.Suggestion("LOCAL_FALLBACK",
            "외부 제안을 불러오지 못했습니다. 아래 로컬 제안 또는 직접 편집을 이용해 주세요.",local.widgets());
        return new MyPageLayout.Suggestion("GEMINI",
            "Gemini가 카드 종류와 순서를 제안했습니다. 아래 미리보기를 확인하고 원하는 경우 저장하세요.",
            MyPageLayout.validate(ids));
    }
}
