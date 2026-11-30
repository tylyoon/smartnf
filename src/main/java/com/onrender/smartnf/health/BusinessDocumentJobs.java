package com.onrender.smartnf.health;

import java.time.Instant;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import jakarta.annotation.PreDestroy;

/** Extraction survives browser closure and resumes from the persisted inbox. */
@Component
public class BusinessDocumentJobs {
    private Process worker;
    private Instant started;
    @Scheduled(initialDelay=10000, fixedDelay=5000)
    public synchronized void tick() {
        if (!Boolean.parseBoolean(System.getenv().getOrDefault("SMARTNF_DOCUMENT_JOBS_ENABLED", "true"))) return;
        if (worker != null && worker.isAlive()) {
            if (started.plusSeconds(180).isBefore(Instant.now())) stop();
            return;
        }
        try {
            var builder = new ProcessBuilder(System.getenv().getOrDefault("SMARTNF_PYTHON", "python"), "tools/business/document_jobs.py");
            builder.environment().put("PYTHONIOENCODING", "utf-8");
            worker = builder.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            worker.getOutputStream().close(); started=Instant.now();
        } catch (Exception ignored) { worker=null; }
    }
    @PreDestroy
    public synchronized void stop() {
        if (worker != null && worker.isAlive()) {
            worker.descendants().forEach(child -> child.destroyForcibly());
            worker.destroyForcibly();
        }
        worker=null;
    }
}
