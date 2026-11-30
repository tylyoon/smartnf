package com.onrender.smartnf.health;

import java.time.LocalDate;
import java.math.MathContext;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class BusinessMealBridgeController {
    private final CurrentHealthMember members;
    private final FoodPlanService plans;
    public BusinessMealBridgeController(CurrentHealthMember members, FoodPlanService plans) { this.members=members; this.plans=plans; }
    @GetMapping("/api/me/business-meal-ingredients")
    public ResponseEntity<Map<String,Object>> ingredients(Authentication auth, @RequestParam LocalDate date, @RequestParam(defaultValue="false") boolean consent) {
        long member=members.id(auth);
        if (!consent) throw new HealthException(400,"개인 일반 식단의 재료를 업체 구매 계산에 사용할지 확인해 주세요.");
        var ingredients=new ArrayList<Map<String,Object>>();
        for(var plan:plans.day(member,date).plans()) {
            if(!"GENERAL".equals(plan.scope())) continue;
            if(plan.simulation()!=null) for(var dish:plan.simulation().dishes()) for(var item:dish.ingredients()) {
                ingredients.add(Map.of("name",item.name(),"perPerson",item.grams().divide(dish.servings(),MathContext.DECIMAL64),"unit","g","source","일반 식단 · "+dish.name()));
            }
            for(var food:plan.items()) for(var item:food.ingredients()) ingredients.add(Map.of("name",item.text(),"perPerson","","unit","g","source",food.name()));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("date",date,"ingredients",ingredients,"note","상품·단위·1인량을 확인한 뒤 계산하세요. 건강 관리 항목과 개인 메모는 전달하지 않습니다."));
    }
}
