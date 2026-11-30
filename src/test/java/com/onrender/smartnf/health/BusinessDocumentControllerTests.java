package com.onrender.smartnf.health;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import tools.jackson.databind.json.JsonMapper;

class BusinessDocumentControllerTests {
    static class Capture extends BusinessDocumentController {
        long actor;
        Capture() { super(new CurrentHealthMember() { @Override public long id(Authentication auth) { return 42L; } }); }
        @Override protected ResponseEntity<String> runWorker(long member,String action,String json) { actor=member; return ResponseEntity.ok(json); }
    }
    @Test void serverOverwritesClientQueueAndApprovalContractFlags() throws Exception {
        var controller=new Capture();
        var result=controller.process(null,"upload","{\"_queue\":false,\"_reviewContract\":false,\"ai\":true}");
        var body=JsonMapper.builder().build().readTree(result.getBody());
        assertTrue(body.path("_queue").asBoolean());assertTrue(body.path("_reviewContract").asBoolean());
        assertTrue(body.path("ai").asBoolean());assertEquals(42L,controller.actor);
    }
    @Test void noGlobalWorkerRouteIsExposed() throws Exception {
        assertEquals(400,new Capture().process(null,"work_pending","{}").getStatusCode().value());
    }
    @Test void nonObjectAndOversizedBodiesAreRejected() throws Exception {
        var controller=new Capture();
        assertEquals(400,controller.process(null,"upload","[]").getStatusCode().value());
        assertEquals(400,controller.process(null,"upload","x".repeat(7_000_001)).getStatusCode().value());
    }
    @Test void draftAndPreviewUseAuthenticatedMemberAndServerContract() throws Exception {
        var controller=new Capture();
        for(var action:new String[]{"saveDraft","preview"}) {
            var response=controller.process(null,action,"{\"id\":\"PRIVATE\",\"member\":99,\"draftRevision\":2}");
            assertEquals(200,response.getStatusCode().value());assertEquals(42L,controller.actor);
            var body=JsonMapper.builder().build().readTree(response.getBody());
            assertTrue(body.path("_reviewContract").asBoolean());assertEquals(2,body.path("draftRevision").asInt());
        }
    }
}
