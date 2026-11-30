package com.onrender.smartnf.web;

import com.onrender.smartnf.health.*;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.mock.web.MockHttpSession;
import tools.jackson.databind.json.JsonMapper;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

class Assistant307Tests {
    @Test void layoutSuggestionsRequireOptInValidateEveryIdAndDoNotSave() {
        var calls=new AtomicInteger();
        var mapper=JsonMapper.builder().build();
        var payloads=new ArrayDeque<>(List.of(
            Map.of("ids",List.of("weight","plans")),
            Map.of("ids",List.of("weight","<script>")),
            Map.of("ids",List.of("plans","plans")),
            Map.of("ids",List.of("plans"),"extra","https://example.test")
        ));
        var provider=new SmartAssistantClient("test-key","gemini-test",request->{
            calls.incrementAndGet();
            String body=mapper.writeValueAsString(Map.of("candidates",List.of(Map.of("finishReason","STOP",
                "content",Map.of("parts",List.of(Map.of("text",mapper.writeValueAsString(payloads.remove()))))))));
            return SmartRecipeAssistantTests.response(body,request);
        });
        var self=new MyPageLayoutService(null,null){
            @Override public MyPageLayout.Suggestion suggest(long member,MyPageLayout.Prompt prompt){
                assertEquals(17,member);
                return MyPageLayout.suggest(prompt.text());
            }
            @Override public MyPageLayout.State save(long member,MyPageLayout.Save request){throw new AssertionError("Should only suggest");}
        };
        var controller=new MyPageLayoutController(new CurrentHealthMember(),self);
        ReflectionTestUtils.setField(controller,"client",provider);
        var signedIn=SmartRecipeAssistantTests.auth(17,"USER");
        var local=controller.suggest(signedIn,new MyPageLayout.Prompt("체중과 장보기만"));
        assertEquals("LOCAL_RULES",local.mode());
        assertEquals(0,calls.get());
        var ai=controller.suggest(signedIn,new MyPageLayout.Prompt("체중과 장보기만",true));
        assertEquals("GEMINI",ai.mode());
        assertEquals(List.of("weight","plans"),ai.widgets());
        for(int i=0;i<3;i++) {
            var fallback=controller.suggest(signedIn,new MyPageLayout.Prompt("체중과 장보기만",true));
            assertEquals("LOCAL_FALLBACK",fallback.mode());
            assertEquals(local.widgets(),fallback.widgets());
        }
        assertEquals(4,calls.get());
    }

    @Test void chatbotUsesActualPeriodPageAndMakesNoExternalCallForNavigation() {
        var navigation=new SmartNavigation();
        var assistant=new SmartAssistantController(navigation,new SmartAssistantClient("test","gemini-test",request->{
            throw new AssertionError("Named navigation does not require Gemini");
        }));
        var auth=SmartRecipeAssistantTests.auth(17,"USER");
        var reply=assistant.reply(auth,new SmartAssistantController.Message("피드백 열어줘","/mypage",false),new MockHttpSession()).getBody();
        assertEquals("NAVIGATE",reply.action());
        assertEquals("/mypage/feedback",reply.pages().getFirst().href());
    }
}
