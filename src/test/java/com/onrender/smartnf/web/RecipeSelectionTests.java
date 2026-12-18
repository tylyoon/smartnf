package com.onrender.smartnf.web;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.health.DietRequirementService;
import com.onrender.smartnf.health.DietRequirements.Preference;
import com.onrender.smartnf.health.FoodPlanService;
import java.io.ByteArrayOutputStream;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class RecipeSelectionTests {
    @Test void sendsUnitPurposeAndOnlySelectedConsultationCodesToGemini() {
        var preferences = mock(RecipePreferenceService.class);
        when(preferences.resolve(null,false,false,null))
                .thenReturn(new RecipePreferenceService.Preference(java.util.Map.of(),"",0));
        RecipeGenerationController generator = new RecipeGenerationController("test", "gemini-3.5-flash-lite", preferences, request -> {
            var json=JsonMapper.builder().build();
            var envelope=json.readTree(body(request));
            var payload=json.readTree(envelope.path("contents").path(0).path("parts").path(0).path("text").asText());
            assertEquals(json.valueToTree(List.of("quickPrep")),payload.path("generalRecipePreferences"));
            var target=json.readTree(payload.path("originalInput").asText()).path("generationTarget");
            assertEquals(json.valueToTree(List.of("bp","weight")),target.path("management"));
            assertEquals(json.valueToTree(List.of("두부","브로콜리")),target.path("names"));
            return gemini("두부와 브로콜리 볶음", List.of("두부 100g","브로콜리 90g"),List.of(0,1));
        });
        var unit=new RecipeSelectionController.Unit("ingredients",List.of("두부","브로콜리"),List.of(),List.of("bp","weight"));
        var settings=new RecipeGenerationController.RecipeRequest(null,null,true,null,List.of(),"","");
        assertEquals("두부와 브로콜리 볶음",generator.generateSelection(null,settings,unit,List.of(Preference.quickPrep),List.of(),1).getFirst().name());
    }

    @Test void missingSelectedIngredientIsNotAnAcceptedResult() {
        var recipe=new RecipeGenerationController.Recipe("두부구이",1,10,List.of("두부 100g"),
                List.of("굽는다"),List.of("두부 100g"),List.of());
        var unit=new RecipeSelectionController.Unit("ingredients",List.of("두부","브로콜리"),List.of(),List.of());
        assertFalse(RecipeGenerationController.matchesSelection(recipe,unit));
    }

    @Test void failedUnitCanRetryWithoutRepeatingSuccessfulUnits() {
        var auth=mock(Authentication.class);
        var members=mock(CurrentHealthMember.class);
        when(members.id(auth)).thenReturn(7L);
        var generator=mock(RecipeGenerationController.class);
        var controller=new RecipeSelectionController(members,mock(FoodPlanService.class),mock(DietRequirementService.class),
                generator,mock(MyRecipeService.class));
        var settings=new RecipeGenerationController.RecipeRequest(null,null,true,null,List.of(),"","");
        var input=new RecipeSelectionController.Input(null,null,List.of(),List.of(),List.of("귀리밥","된장찌개"),null,0,settings);
        var first=new RecipeGenerationController.Recipe("귀리밥",1,10,List.of("귀리 100g"),List.of("끓인다"),List.of(),List.of());
        var second=new RecipeGenerationController.Recipe("된장찌개",1,10,List.of("된장 10g"),List.of("끓인다"),List.of(),List.of());
        when(generator.generateSelection(eq(auth),eq(settings),argThat(unit->unit!=null&&unit.names().contains("귀리밥")),eq(List.of()),eq(List.of()),eq(1)))
                .thenReturn(List.of(first));
        when(generator.generateSelection(eq(auth),eq(settings),argThat(unit->unit!=null&&unit.names().contains("된장찌개")),eq(List.of()),eq(List.of("귀리밥")),eq(1)))
                .thenThrow(new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS)).thenReturn(List.of(second));
        UUID batch=UUID.randomUUID();
        var one=new RecipeSelectionController.Generate(batch,0,input);
        var two=new RecipeSelectionController.Generate(batch,1,input);
        assertEquals(first,controller.generate(auth,one).recipe());
        assertThrows(ResponseStatusException.class,()->controller.generate(auth,two));
        assertEquals(first,controller.generate(auth,one).recipe());
        assertEquals(second,controller.generate(auth,two).recipe());
        verify(generator,times(1)).generateSelection(eq(auth),eq(settings),argThat(unit->unit.names().contains("귀리밥")),eq(List.of()),eq(List.of()),eq(1));
    }

    @SuppressWarnings("unchecked")
    private static HttpResponse<String> gemini(String name,List<String> ingredients,List<Integer> indices) {
        var json=JsonMapper.builder().build();
        var text=json.writeValueAsString(java.util.Map.of("recipes",List.of(java.util.Map.of(
                "name",name,"servings",1,"minutes",10,"ingredients",ingredients,"steps",List.of("굽는다"),"availableIngredientIndexes",indices))));
        HttpResponse<String> response=mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(json.writeValueAsString(java.util.Map.of("candidates",List.of(
                java.util.Map.of("finishReason","STOP","content",java.util.Map.of("parts",List.of(java.util.Map.of("text",text))))))));
        return response;
    }

    private static String body(HttpRequest request) {
        var result=new CompletableFuture<String>();
        var output=new ByteArrayOutputStream();
        request.bodyPublisher().orElseThrow().subscribe(new Flow.Subscriber<ByteBuffer>() {
            public void onSubscribe(Flow.Subscription subscription) { subscription.request(Long.MAX_VALUE); }
            public void onNext(ByteBuffer buffer) { var bytes=new byte[buffer.remaining()]; buffer.get(bytes); output.writeBytes(bytes); }
            public void onError(Throwable failure) { result.completeExceptionally(failure); }
            public void onComplete() { result.complete(output.toString(java.nio.charset.StandardCharsets.UTF_8)); }
        });
        return result.join();
    }
}
