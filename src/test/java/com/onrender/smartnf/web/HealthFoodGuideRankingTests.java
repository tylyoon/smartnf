package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.health.MealCatalog;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class HealthFoodGuideRankingTests {
    @Test
    void rejectsModelOutputOutsideTheValidatedCatalogue() {
        var json=JsonMapper.builder().build();
        var ids=Set.of("first","second");
        assertEquals(List.of("second","first"),SmartAssistantClient.validatedFoodIds(json.readTree("""
            {"ids":["second","first"]}
            """),ids));
        assertTrue(SmartAssistantClient.validatedFoodIds(json.readTree("""
            {"ids":["second","unknown"]}
            """),ids).isEmpty());
        assertTrue(SmartAssistantClient.validatedFoodIds(json.readTree("""
            {"ids":["second","second"]}
            """),ids).isEmpty());
        assertTrue(SmartAssistantClient.validatedFoodIds(json.readTree("""
            {"ids":["second"],"claim":"extra"}
            """),ids).isEmpty());
    }

    @Test
    void usesRealGuideIdsAndReturnsFallbackErrorForProviderFailure() throws Exception {
        var calls=new AtomicInteger();
        var ai=new SmartAssistantClient("fixture-key","gemini-fixture",request->{
            calls.incrementAndGet();
            @SuppressWarnings("unchecked") HttpResponse<String> response=mock(HttpResponse.class);
            when(response.statusCode()).thenReturn(429);
            return response;
        });
        var controller=new HealthFoodGuideRankingController(mock(CurrentHealthMember.class),ai);
        List<String> ids;
        try(var input=new ClassPathResource("static/js/data/recommendation-guide-v1.json").getInputStream()){
            var data=JsonMapper.builder().build().readTree(input);
            ids=data.path("foods").valueStream()
                    .filter(f->"100g edible portion".equals(f.path("basis").asText())&&f.path("evidence").has("bp"))
                    .map(f->f.path("id").asText()).filter(MealCatalog.bundled()::containsKey).limit(2).toList();
        }
        assertEquals(2,ids.size());
        var request=new HealthFoodGuideRankingController.Request(ids,List.of("bp"),"balanced");
        var failure=assertThrows(ResponseStatusException.class,()->controller.rank(null,new MockHttpSession(),request));
        assertEquals(503,failure.getStatusCode().value());
        assertEquals(1,calls.get());
        var invalid=new HealthFoodGuideRankingController.Request(List.of(ids.getFirst(),"not-in-catalogue"),List.of("bp"),"balanced");
        failure=assertThrows(ResponseStatusException.class,()->controller.rank(null,new MockHttpSession(),invalid));
        assertEquals(422,failure.getStatusCode().value());
        assertEquals(1,calls.get());
    }
}
