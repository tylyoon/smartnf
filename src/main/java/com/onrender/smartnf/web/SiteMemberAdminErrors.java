package com.onrender.smartnf.web;

import java.util.Map;
import com.onrender.smartnf.health.HealthException;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice(assignableTypes=SiteMemberAdminController.class)
public class SiteMemberAdminErrors {
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<?> request(ResponseStatusException error) {return response(error.getStatusCode(),error.getReason()==null?"요청을 확인하세요.":error.getReason());}
    @ExceptionHandler(HealthException.class)
    public ResponseEntity<?> health(HealthException error) {return response(HttpStatusCode.valueOf(error.status()),error.getMessage());}
    @ExceptionHandler(org.springframework.dao.DataAccessException.class)
    public ResponseEntity<?> database() {return response(HttpStatus.SERVICE_UNAVAILABLE,"관리 자료를 확인하지 못했습니다. 요청을 반복 변경하지 말고 같은 요청으로 결과를 확인하세요.");}
    private ResponseEntity<?> response(HttpStatusCode status,String text) {return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("message",text));}
}
