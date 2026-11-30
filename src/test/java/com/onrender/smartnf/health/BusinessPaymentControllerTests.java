package com.onrender.smartnf.health;

import org.junit.jupiter.api.Test;
import org.springframework.security.core.Authentication;
import static org.junit.jupiter.api.Assertions.*;

class BusinessPaymentControllerTests {
    static class Capture extends BusinessPaymentController {
        long actor; int calls;
        Capture() { super(new CurrentHealthMember() { @Override public long id(Authentication auth) { return 42L; } }); }
        @Override protected String run(long member,String action,String json,int timeout) {
            actor=member; calls++; return "{}";
        }
    }
    @Test void newPaymentActionsUseAuthenticatedActor() throws Exception {
        var controller=new Capture();
        for (var action:new String[]{"planSet","planAccept","checkoutList","checkoutPreview","checkoutPrepare","checkoutStatus","checkoutConfirm","checkoutSync","checkoutRelease","checkoutRefund","checkoutRetry"}) {
            assertEquals(200,controller.payment(null,action,"{\"member\":999}").getStatusCode().value());
            assertEquals(42L,controller.actor);
        }
        assertEquals(11,controller.calls);
    }
    @Test void malformedNonObjectAndOversizedBodiesNeverReachWorker() throws Exception {
        var controller=new Capture();
        for (var body:new String[]{"{","null","[]","true","\"text\"","x".repeat(16385)}) {
            assertEquals(400,controller.payment(null,"checkoutPrepare",body).getStatusCode().value());
        }
        assertEquals(0,controller.calls);
    }
    @Test void unsupportedActionsCannotInvokeMaintenanceOrRestore() throws Exception {
        var controller=new Capture();
        for (var action:new String[]{"worker","restore","maintenance","checkoutAdmin"}) {
            assertEquals(400,controller.payment(null,action,"{}").getStatusCode().value());
        }
        assertEquals(0,controller.calls);
    }
}
