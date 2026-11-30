package com.onrender.smartnf.health;

import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/business-trade")
public class BusinessTradeController {
    private final CurrentHealthMember members;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final BusinessEventHub events;
    private final tools.jackson.databind.json.JsonMapper mapper = tools.jackson.databind.json.JsonMapper.builder().build();

    public BusinessTradeController(CurrentHealthMember members, org.springframework.jdbc.core.JdbcTemplate jdbc,BusinessEventHub events) {
        this.members = members; this.jdbc = jdbc;this.events=events;
    }

    @PostMapping(value="/{action}", produces=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> process(Authentication auth,@PathVariable String action,@RequestBody String json) throws Exception {
        long member = members.id(auth);
        if (!Set.of("organizations","register","deleteOrg","dashboard","staff","warehouse","catalog","stock","use","transfer","discard","plan","substitute","acceptSub","quote","order","approve","pay","ship","receive","invoice","settle","cancel","erp","campaign","pledge","close","recall","insurance","notifications","readNotice","partner","catalogEdit","rfq","quoteRfq","editOrder","requestChange","resolveClaim","budget","report","reportExcel","priceRequest","reviseQuote","rejectPrice","publicOrganizations","joinOrg","workflowDashboard","approvalPolicy","purchaseRequest","reviewPurchase","placeApprovedOrder","staffUpdate","revokeStaff","reviewJoin","orgProfile","verifyOrg","settlementPolicy","payoutProfile","payoutApprove","payoutReconcile","deliveryRegister","deliveryEvent","evidenceUpload","evidenceDownload","openDispute","proposeDispute","acceptDispute","scan","barcodeLabel","lotTrace","mealBatch","mealPurchases","documentMap","campaignTerms","cancelPledge","cartPreview","cartPlace","partnerOverview","partnerGoal","orderReview","orderReviewReply","orderInspection","orderFreshness").contains(action) || json.length()>(action.equals("evidenceUpload")?7_000_000:action.equals("documentMap")?2_500_000:65536))
            return ResponseEntity.badRequest().build();
        var tree = mapper.readTree(json);
        if (tree == null || !tree.isObject()) return ResponseEntity.badRequest().build();
        var body = (tools.jackson.databind.node.ObjectNode) tree;
        body.put("_siteAdmin", auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")));
        if (Set.of("staff", "staffUpdate", "reviewJoin").contains(action) && !(action.equals("reviewJoin") && "REJECTED".equals(body.path("decision").asText()))) {
            var target = body.get("member");
            if (target == null || !target.asText().matches("[1-9][0-9]{0,17}") ||
                jdbc.queryForObject("SELECT count(*) FROM members WHERE id=? AND status='ACTIVE'", Integer.class, Long.parseLong(target.asText())) != 1)
                return ResponseEntity.badRequest().body("{\"error\":\"활성 회원 번호를 확인하세요.\"}");
        }
        json = mapper.writeValueAsString(body);
        var output = Files.createTempFile("smartnf-document-", ".json");
        Process process = null;
        try {
            var builder = new ProcessBuilder(System.getenv().getOrDefault("SMARTNF_PYTHON","python"),
                    "tools/business/trade.py",String.valueOf(member),action);
            builder.environment().put("PYTHONIOENCODING","utf-8");
            process = builder.redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            try(var input=process.getOutputStream()){input.write(json.getBytes(StandardCharsets.UTF_8));}
            if (!process.waitFor(120,TimeUnit.SECONDS) || process.exitValue()!=0)
                return ResponseEntity.status(503).body("{\"error\":\"거래 처리기 실행 상태를 확인하세요.\"}");
            var result=mapper.readTree(Files.readString(output));
            if(result.isObject()&&result.has("_changedOrganizations")){
                for(var org:result.path("_changedOrganizations"))events.publish(org.asText());
                ((tools.jackson.databind.node.ObjectNode)result).remove("_changedOrganizations");
                if(Set.of("revokeStaff","staffUpdate","reviewJoin").contains(action)&&body.has("member"))events.close(body.path("member").asLong(),body.path("org").asText());
            }
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(mapper.writeValueAsString(result));
        } finally {
            if(process!=null && process.isAlive())process.destroyForcibly();
            Files.deleteIfExists(output);
        }
    }
}
