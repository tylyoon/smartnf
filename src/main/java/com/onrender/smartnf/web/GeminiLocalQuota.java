package com.onrender.smartnf.web;

import java.io.IOException;
import java.net.http.HttpRequest;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class GeminiLocalQuota {
    private GeminiLocalQuota() {}

    static void reserve(HttpRequest request) throws InterruptedException {
        if (!"true".equalsIgnoreCase(System.getenv("SMARTNF_GEMINI_FREE_VERIFIED"))) return;
        if (!"/v1beta/models/gemini-3.5-flash-lite:generateContent".equals(request.uri().getPath()))
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "이 모델의 무료 사용 조건을 확인해 주세요.");
        long size=request.bodyPublisher().orElseThrow().contentLength();
        String python=System.getenv().getOrDefault("SMARTNF_PYTHON","python");
        try {
            var process=new ProcessBuilder(python,"tools/gemini_quota.py",Long.toString(size))
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            try {
                if (process.waitFor(8,TimeUnit.SECONDS)) {
                    if (process.exitValue()==0) return;
                    if (process.exitValue()==2)
                        throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"공유 Gemini 호출 한도에 도달했습니다.");
                }
            } finally {
                if (process.isAlive()) process.destroyForcibly();
            }
        } catch (IOException ignored) {
            // Fail closed when the shared quota store cannot be reached.
        }
        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"공유 Gemini 호출 한도를 확인할 수 없습니다.");
    }
}
