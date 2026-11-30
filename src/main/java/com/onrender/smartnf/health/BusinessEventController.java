package com.onrender.smartnf.health;

import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.CacheControl;

@RestController
public class BusinessEventController {
    private final CurrentHealthMember members;
    private final BusinessTradeController trade;
    private final BusinessEventHub hub;
    public BusinessEventController(CurrentHealthMember members,BusinessTradeController trade,BusinessEventHub hub){this.members=members;this.trade=trade;this.hub=hub;}
    @GetMapping(value="/api/me/business-events",produces=MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<SseEmitter> events(Authentication auth,@RequestParam String org)throws Exception {
        long member=members.id(auth);
        if(!org.matches("B-[A-Z0-9]{1,40}"))throw new HealthException(400,"작업 업체를 확인하세요.");
        var json=tools.jackson.databind.json.JsonMapper.builder().build();
        var reply=trade.process(auth,"notifications",json.writeValueAsString(java.util.Map.of("org",org)));
        var body=reply.getBody();
        if(!reply.getStatusCode().is2xxSuccessful()||body==null||json.readTree(body).has("error"))throw new HealthException(403,"소속 업체의 알림만 연결할 수 있습니다.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Accel-Buffering","no").body(hub.subscribe(member,org));
    }
}
