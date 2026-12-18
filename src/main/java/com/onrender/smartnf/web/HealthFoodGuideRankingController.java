package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.health.MealCatalog;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@RestController
final class HealthFoodGuideRankingController {
    private static final Set<String> TOPICS=Set.of("bp","diabetes","lipid","weight");
    private static final Set<String> PREFERENCES=Set.of("balanced","fiber","protein","sodium","alternative");
    private final CurrentHealthMember current;
    private final SmartAssistantClient ai;
    private final JsonNode guide;
    private final Map<String,JsonNode> guideFoods;

    HealthFoodGuideRankingController(CurrentHealthMember current, SmartAssistantClient ai) throws IOException {
        this.current=current;
        this.ai=ai;
        try(var input=new ClassPathResource("static/js/data/recommendation-guide-v1.json").getInputStream()){
            this.guide=JsonMapper.builder().build().readTree(input);
        }
        var foods=new HashMap<String,JsonNode>();
        for(var item:guide.path("foods"))foods.put(item.path("id").asText(),item);
        this.guideFoods=Map.copyOf(foods);
    }

    record Request(List<String> ids,List<String> topics,String preference) {}
    record Ranking(List<String> ids) {}

    @PostMapping("/api/me/health/food-guide-ranking")
    ResponseEntity<Ranking> rank(Authentication authentication,HttpSession session,@RequestBody Request request) {
        current.id(authentication);
        if(request==null||!valid(request.ids(),2,16)||!valid(request.topics(),1,4)
                ||!TOPICS.containsAll(request.topics())||request.preference()==null||!PREFERENCES.contains(request.preference()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var candidates=new ArrayList<Map<String,Object>>();
        String basis=null;
        for(String id:request.ids()){
            var item=guideFoods.get(id);
            var food=MealCatalog.bundled().get(id);
            if(food==null||item==null||!supported(food,item,request.topics()))
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT);
            if(basis==null)basis=food.basis();
            if(!basis.equals(food.basis()))throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT);
            candidates.add(Map.of("id",id,"name",food.name(),"basis",food.basis(),"nutrients",food.nutrients()));
        }
        synchronized(session){
            long now=System.currentTimeMillis();
            Object saved=session.getAttribute("smartnf.food-guide.last-ranking");
            if(saved instanceof Long last&&now-last<5_000)throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
            session.setAttribute("smartnf.food-guide.last-ranking",now);
        }
        // The provider receives public food facts and a generic comparison preference only.
        var result=ai.rankCatalogFoods(candidates,request.preference(),Set.copyOf(request.ids()));
        if(result.isEmpty())throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Ranking(result));
    }

    private boolean supported(MealCatalog.Food food,JsonNode item,List<String> topics) {
        if(!guide.path("nutrition_version").asText().equals(food.version())
                ||!item.path("basis").asText().equals(food.basis())||!item.path("name").asText().equals(food.name()))return false;
        for(String topic:topics){
            var sourceIds=item.path("evidence").path(topic);
            if(!sourceIds.isArray()||sourceIds.isEmpty()||!item.path("condition_links").has(topic))return false;
            for(var source:sourceIds)if(!guide.path("sources").has(source.asText()))return false;
            for(var key:guide.path("conditions").path(topic).path("required_nutrients")){
                var name=key.asText();
                var value=item.path("nutrients").path(name);
                BigDecimal actual=food.nutrients().get(name);
                if(actual==null||!"numeric".equals(value.path("status").asText())||!value.path("value").isNumber()
                        ||actual.compareTo(value.path("value").decimalValue())!=0)return false;
            }
        }
        return true;
    }

    private static boolean valid(List<String> values,int min,int max){
        return values!=null&&values.size()>=min&&values.size()<=max
                &&values.stream().allMatch(s->s!=null&&s.length()>=1&&s.length()<=95)
                &&new HashSet<>(values).size()==values.size();
    }
}
