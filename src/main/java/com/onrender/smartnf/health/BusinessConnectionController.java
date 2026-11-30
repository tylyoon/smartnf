package com.onrender.smartnf.health;

import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/business-connections")
public class BusinessConnectionController {
    private final CurrentHealthMember members;
    public BusinessConnectionController(CurrentHealthMember members){this.members=members;}
    @PostMapping(value="/{action}",produces=MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> process(Authentication auth,@PathVariable String action,@RequestBody String body)throws Exception {
        long member=members.id(auth);
        if(!Set.of("readiness","status","mapErp","enqueueErp","retryErp","retryMail","shareDocument","unshareDocument","sharedDocuments","sharedDocument").contains(action)||body.length()>65536)return ResponseEntity.badRequest().build();
        var json=tools.jackson.databind.json.JsonMapper.builder().build();var tree=json.readTree(body);
        if(tree==null||!tree.isObject())return ResponseEntity.badRequest().build();
        var output=Files.createTempFile("smartnf-connection-",".json");Process process=null;
        try {
            var builder=new ProcessBuilder(System.getenv().getOrDefault("SMARTNF_PYTHON","python"),"tools/business/business_connections.py",String.valueOf(member),action);
            builder.environment().put("PYTHONIOENCODING","utf-8");process=builder.redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            try(var input=process.getOutputStream()){input.write(body.getBytes(StandardCharsets.UTF_8));}
            if(!process.waitFor(45,TimeUnit.SECONDS)||process.exitValue()!=0||Files.size(output)>3000000)return ResponseEntity.status(503).body("{\"error\":\"연동 처리 상태를 확인하세요.\"}");
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Files.readString(output));
        }finally{if(process!=null&&process.isAlive()){process.descendants().forEach(ProcessHandle::destroyForcibly);process.destroyForcibly();}Files.deleteIfExists(output);}
    }
}
