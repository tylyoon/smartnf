package com.onrender.smartnf.health;

import org.springframework.http.ResponseEntity;
import org.springframework.http.CacheControl;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/health/food-conditions")
public class FoodConditionController {
    private final CurrentHealthMember members;
    private final FoodConditionService service;

    public FoodConditionController(CurrentHealthMember members, FoodConditionService service) {
        this.members=members;
        this.service=service;
    }

    @GetMapping
    public ResponseEntity<FoodConditionService.State> read(Authentication auth) {
        return response(service.read(members.id(auth)));
    }

    @PostMapping
    public ResponseEntity<FoodConditionService.State> save(Authentication auth, @RequestBody FoodConditionService.Save request) {
        return response(service.save(members.id(auth),request));
    }

    @PostMapping("/delete")
    public ResponseEntity<FoodConditionService.State> delete(Authentication auth, @RequestBody FoodConditionService.Delete request) {
        return response(service.delete(members.id(auth),request));
    }

    private ResponseEntity<FoodConditionService.State> response(FoodConditionService.State state) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(state);
    }
}
