package com.onrender.smartnf.health;

import java.nio.file.Files;
import java.util.concurrent.TimeUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Bounded durable maintenance; errors retain reservations and queued work. */
@Component
public class BusinessHousekeeping {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(BusinessHousekeeping.class);
    @Scheduled(initialDelay=90000, fixedDelay=60000)
    public void maintain() {
        if (!Boolean.parseBoolean(System.getenv().getOrDefault("SMARTNF_BUSINESS_JOBS_ENABLED", "true"))) return;
        Process process = null;
        java.nio.file.Path output = null;
        try {
            output = Files.createTempFile("smartnf-business-jobs-", ".json");
            var builder = new ProcessBuilder(System.getenv().getOrDefault("SMARTNF_PYTHON", "python"), "tools/business/trade_jobs.py");
            builder.environment().put("PYTHONIOENCODING", "utf-8");
            process = builder.redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            process.getOutputStream().close();
            if (!process.waitFor(90, TimeUnit.SECONDS) || process.exitValue()!=0 || Files.readString(output).contains("\"error\""))
                log.warn("Business maintenance remains pending; check storage and optional integration settings.");
        } catch (Exception ex) { log.warn("Business maintenance could not finish; pending work is retained."); }
        finally { if (process!=null && process.isAlive()) process.destroyForcibly(); if(output!=null) try { Files.deleteIfExists(output); } catch(Exception ignored) {} }
    }
}
