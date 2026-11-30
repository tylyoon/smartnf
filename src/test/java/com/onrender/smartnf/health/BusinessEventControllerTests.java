package com.onrender.smartnf.health;

import java.util.ArrayList;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

class BusinessEventControllerTests {
    static class Member extends CurrentHealthMember { @Override public long id(Authentication auth){return 7;} }
    static class Emitter extends SseEmitter {
        int sends;
        Emitter(){super(60000L);}
        @Override public void send(SseEventBuilder event){sends++;}
    }
    static class Hub extends BusinessEventHub {
        final ArrayList<Emitter> made=new ArrayList<>();
        @Override protected SseEmitter createEmitter(){var value=new Emitter();made.add(value);return value;}
    }
    static class Trade extends BusinessTradeController {
        final boolean allowed;
        Trade(Hub hub,boolean allowed){super(new Member(),null,hub);this.allowed=allowed;}
        @Override public ResponseEntity<String> process(Authentication auth,String action,String body){assertEquals("notifications",action);return ResponseEntity.ok(allowed?"{\"notifications\":[],\"unread\":0}":"{\"error\":\"denied\"}");}
    }
    @Test void rejectsMissingLoginBeforeOpeningAStream(){
        var hub=new Hub();var controller=new BusinessEventController(new CurrentHealthMember(),new Trade(hub,true),hub);
        assertEquals(401,assertThrows(HealthException.class,()->controller.events(null,"B-ABC")).status());assertTrue(hub.made.isEmpty());
    }
    @Test void rejectsNonmemberAndMalformedOrganization(){
        var hub=new Hub();var controller=new BusinessEventController(new Member(),new Trade(hub,false),hub);
        assertEquals(403,assertThrows(HealthException.class,()->controller.events(null,"B-ABC")).status());
        assertEquals(400,assertThrows(HealthException.class,()->controller.events(null,"../../private")).status());assertTrue(hub.made.isEmpty());
    }
    @Test void eventsAreScopedAndRevocationClosesTheMembersSubscription(){
        var hub=new Hub();hub.subscribe(1,"B-ONE");hub.subscribe(2,"B-TWO");
        int before=hub.made.get(1).sends;hub.publish("B-ONE");assertEquals(2,hub.made.get(0).sends);assertEquals(before,hub.made.get(1).sends);
        hub.close(1,"B-ONE");hub.publish("B-ONE");assertEquals(2,hub.made.get(0).sends);
    }
    @Test void successfulStreamIsNotCachedAndHasBoundedConnections()throws Exception {
        var hub=new Hub();var controller=new BusinessEventController(new Member(),new Trade(hub,true),hub);
        var response=controller.events(null,"B-ABC");assertTrue(response.getHeaders().getCacheControl().contains("no-store"));
        controller.events(null,"B-ABC");controller.events(null,"B-ABC");assertEquals(503,assertThrows(HealthException.class,()->controller.events(null,"B-ABC")).status());
    }
}
