package com.onrender.smartnf.health;

import java.time.Instant;
import org.springframework.stereotype.Component;
import org.springframework.scheduling.annotation.Scheduled;
import jakarta.annotation.PreDestroy;

@Component
public class BusinessConnectionJobs {
    private Process worker;private Instant started;
    @Scheduled(initialDelay=30000,fixedDelay=30000)
    public synchronized void tick() {
        if(!Boolean.parseBoolean(System.getenv("SMARTNF_BUSINESS_ERP_ENABLED"))&&!Boolean.parseBoolean(System.getenv("SMARTNF_BUSINESS_MAIL_ENABLED")))return;
        if(worker!=null&&worker.isAlive()){if(started.plusSeconds(180).isBefore(Instant.now()))stop();return;}
        try{var builder=new ProcessBuilder(System.getenv().getOrDefault("SMARTNF_PYTHON","python"),"tools/business/business_connections.py","worker");builder.environment().put("PYTHONIOENCODING","utf-8");worker=builder.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();worker.getOutputStream().close();started=Instant.now();}catch(Exception error){worker=null;}
    }
    @PreDestroy public synchronized void stop(){if(worker!=null&&worker.isAlive()){worker.descendants().forEach(ProcessHandle::destroyForcibly);worker.destroyForcibly();}worker=null;}
}
