package com.onrender.smartnf.web;

import static org.junit.jupiter.api.Assertions.*;
import static com.onrender.smartnf.web.DietDialogue.Question.*;

import com.onrender.smartnf.health.DietRequirements.Preference;
import com.onrender.smartnf.health.HealthException;
import java.util.EnumSet;
import java.util.List;
import org.junit.jupiter.api.Test;

class DietDialogueTests {
    @Test void keepsSeparateIssuesAndAppliesCorrectionsWithoutLosingOtherContext() {
        var analysis = new DietDialogue(null, 0);
        var first = analysis.analyze(new DietDialogue.AnalysisInput(
                "저녁에 과식하는 경우가 많고 채소 섭취가 부족합니다. 식생활을 개선하고 싶습니다.", List.of(), List.of()));
        assertTrue(first.proposals().containsAll(List.of(Preference.dinner, Preference.portions, Preference.vegetables)));
        var followup = analysis.analyze(new DietDialogue.AnalysisInput(
                "저녁은 빼고, 대신 점심은 바빠서 간단한 요리를 원합니다.", first.proposals(), List.of()));
        assertEquals("local", followup.provider());
        assertTrue(followup.proposals().containsAll(List.of(Preference.lunch, Preference.portions, Preference.vegetables, Preference.quickPrep)));
        assertFalse(followup.proposals().contains(Preference.dinner));
        var alternative = analysis.analyze(new DietDialogue.AnalysisInput("끼니를 거르고 단 음료를 자주 마셔요.", List.of(), List.of()));
        assertEquals(List.of(Preference.mealRhythm,Preference.lessSweet),alternative.proposals());
        assertEquals(422, assertThrows(HealthException.class,() -> analysis.analyze(
                new DietDialogue.AnalysisInput("진료기록과 처방을 입력합니다.", List.of(), List.of()))).status());
    }

    @Test void validatesProviderOutputAgainstTheRemainingServerOptions() {
        assertEquals(meal, DietDialogue.parse("{\"next\":\"meal\"}", EnumSet.of(meal)).next());
        assertEquals(502, assertThrows(HealthException.class,
                () -> DietDialogue.parse("{\"next\":\"ingredients\"}", EnumSet.of(meal))).status());
        assertThrows(HealthException.class,
                () -> DietDialogue.parse("{\"next\":\"meal\",\"claim\":\"clinical\"}", EnumSet.of(meal)));
    }

    @Test void defaultPolicyMakesNoProviderRequest() {
        var disabled = new DietDialogue(null, 0);
        assertEquals(503, assertThrows(HealthException.class,
                () -> disabled.respond(new DietDialogue.Input(List.of(Preference.vegetables), List.of()))).status());
        assertEquals(review, disabled.respond(new DietDialogue.Input(List.of(), List.of(meal, ingredients))).next());
        assertEquals(400, assertThrows(HealthException.class,
                () -> disabled.respond(new DietDialogue.Input(List.of(), List.of(meal, meal)))).status());
    }

    @Test void twoSyntheticProviderTurnsUseTheExistingAdapterAndRespectTheDailyLimit() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var client = new GeminiPeriodClient("synthetic", "gemini-synthetic", request -> {
            int turn = calls.incrementAndGet();
            assertEquals("generativelanguage.googleapis.com", request.uri().getHost());
            String next = turn == 1 ? "ingredients" : "meal";
            String answer = tools.jackson.databind.json.JsonMapper.builder().build()
                    .writeValueAsString(java.util.Map.of("candidates", List.of(java.util.Map.of(
                            "finishReason", "STOP", "content", java.util.Map.of("parts", List.of(
                                    java.util.Map.of("text", "{\"next\":\"" + next + "\"}")))))));
            @SuppressWarnings("unchecked")
            java.net.http.HttpResponse<String> response = org.mockito.Mockito.mock(java.net.http.HttpResponse.class);
            org.mockito.Mockito.when(response.statusCode()).thenReturn(200);
            org.mockito.Mockito.when(response.body()).thenReturn(answer);
            return response;
        });
        var dialogue = new DietDialogue(client, 2);
        assertEquals(ingredients, dialogue.respond(new DietDialogue.Input(List.of(), List.of())).next());
        assertEquals(meal, dialogue.respond(new DietDialogue.Input(List.of(Preference.vegetables), List.of(ingredients))).next());
        assertEquals(review, dialogue.respond(new DietDialogue.Input(List.of(Preference.vegetables), List.of(ingredients, meal))).next());
        assertEquals(429, assertThrows(HealthException.class,
                () -> dialogue.respond(new DietDialogue.Input(List.of(), List.of()))).status());
        assertEquals(2, calls.get());
    }

    @Test void evidenceLookupSharesQuotaAndDoesNotRetryOnSchemaFailure() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var client = new GeminiPeriodClient("synthetic", "gemini-synthetic", request -> {
            calls.incrementAndGet();
            @SuppressWarnings("unchecked")
            java.net.http.HttpResponse<String> response = org.mockito.Mockito.mock(java.net.http.HttpResponse.class);
            org.mockito.Mockito.when(response.statusCode()).thenReturn(400);
            org.mockito.Mockito.when(response.body()).thenReturn("{\"error\":{\"message\":\"schema rejected\"}}");
            return response;
        });
        var dialogue = new DietDialogue(client, 1);
        var evidence = dialogue.evidenceFocus(DietDialogue.EvidenceTopic.gout);
        assertEquals("catalogue", evidence.provider());
        assertTrue(evidence.section().contains("ACR"));
        assertEquals(429, assertThrows(HealthException.class,
                () -> dialogue.respond(new DietDialogue.Input(List.of(), List.of()))).status());
        assertEquals(1, calls.get());
    }
}
