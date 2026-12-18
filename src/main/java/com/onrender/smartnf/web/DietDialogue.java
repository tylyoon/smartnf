package com.onrender.smartnf.web;

import com.onrender.smartnf.health.DietRequirements.Preference;
import com.onrender.smartnf.health.HealthException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

@Service
public class DietDialogue {
    public enum Question { ingredients, meal, review }
    public record Input(List<Preference> preferences, List<Question> answered) {}
    public record Turn(Question next, String provider) {}
    public record AnalysisInput(String message, List<Preference> selected, List<Question> answered) {
        @Override public String toString() { return "DietDialogue.AnalysisInput"; }
    }
    public record Analysis(String problem, String goal, List<Preference> proposals, String constraint,
                           String evidence, Question next, String provider, String reply, String state) {}
    public enum EvidenceTopic { gout, kidney }
    public record EvidenceFocus(String section, String provider) {}
    private record PublicExcerpt(String section, String source, String summary) {}
    private static final Map<EvidenceTopic, Map<String,String>> EVIDENCE = Map.of(
            EvidenceTopic.gout, Map.of("purine", "ACR 2020 표 7 · 퓨린 섭취", "fructose", "ACR 2020 표 7 · 고과당 옥수수 시럽"),
            EvidenceTopic.kidney, Map.of("sodium", "KDIGO 2024 §3.3.2 · 나트륨", "protein", "KDIGO 2024 §3.3.1 · 단백질"));
    private static final String ACR = "https://rheumatology.org/gout-guideline";
    private static final String KDIGO = "https://kdigo.org/guidelines/ckd-evaluation-and-management/";
    private static final Map<String,PublicExcerpt> EXCERPTS = Map.of(
            "purine", new PublicExcerpt("ACR 2020 Table 7", ACR, "For gout, limiting purine intake is a conditional recommendation. No quantitative food threshold is specified."),
            "fructose", new PublicExcerpt("ACR 2020 Table 7", ACR, "Limiting high-fructose corn syrup is a conditional recommendation for gout."),
            "sodium", new PublicExcerpt("KDIGO 2024 3.3.2", KDIGO, "CKD guidance discusses limiting dietary sodium, with an exception for sodium-wasting nephropathy."),
            "protein", new PublicExcerpt("KDIGO 2024 3.3.1", KDIGO, "The protein recommendation distinguishes adult CKD G3–G5 from cases needing individual assessment, including metabolic instability."));

    private final GeminiPeriodClient client;
    private final int dailyLimit;
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private LocalDate quotaDate;
    private int calls;

    @org.springframework.beans.factory.annotation.Autowired
    public DietDialogue(GeminiPeriodClient client, @Value("${SMARTNF_DIET_GEMINI_DAILY_LIMIT:5}") int dailyLimit,
                        @Value("${SMARTNF_GEMINI_FREE_VERIFIED:false}") boolean freeVerified) {
        this.client = client;
        this.dailyLimit = freeVerified ? Math.clamp(dailyLimit, 0, 10) : 0;
    }
    DietDialogue(GeminiPeriodClient client,int dailyLimit){this(client,dailyLimit,true);}


    private record Theme(Preference code, String expression, String problem, String goal, String question) {}
    private static final List<Theme> THEMES=List.of(
            new Theme(Preference.portions,"과식|폭식|너무 많이|많이 먹|분량|먹는 양","식사량 조절이 어려움","먹을 분량을 미리 덜어 두기","어느 끼니에서 먹을 분량을 먼저 정해 볼까요?"),
            new Theme(Preference.vegetables,"채소|야채","채소 섭취 개선이 필요함","식사에 채소 반찬이나 재료 곁들이기","조리하기 편한 채소나 선호하는 조리법이 있나요?"),
            new Theme(Preference.legumes,"콩류|콩|두부","콩류 활용을 검토하고 싶음","기존 식사에 콩류나 두부 활용하기","어떤 식사에 콩류나 두부를 활용하고 싶나요?"),
            new Theme(Preference.quickPrep,"시간이 없|시간 부족|바빠|바쁘|간단|빠른 조리|조리 시간","식사 준비 시간이 부족함","준비 과정이 짧은 요리 고르기","어느 끼니의 준비 시간을 먼저 줄이고 싶나요?"),
            new Theme(Preference.weightTrend,"체중.{0,10}(늘|증가|오르|올랐)|살이.{0,6}(찌|쪘)|몸무게.{0,10}(늘|증가|오르|올랐)","체중이 늘어난 점이 신경 쓰임","체중 변화와 식사 습관을 함께 살펴보기","체중 변화와 함께 달라진 식사 습관이 있나요?"),
            new Theme(Preference.mealRhythm,"거르|불규칙|끼니를 놓|식사 시간","끼니를 거르거나 식사 시간이 불규칙함","준비하기 쉬운 끼니를 미리 계획하기","자주 거르는 끼니가 있나요?"),
            new Theme(Preference.lessSweet,"단 음료|단 간식|달콤|설탕|단것|단 것|당류","달게 먹는 습관을 조정하고 싶음","덜 달게 준비할 수 있는 음료와 간식 고르기","음료와 간식 중 어느 쪽부터 바꾸고 싶나요?"),
            new Theme(Preference.lunch,"점심","점심 개선을 원함","점심 식사에 적용하기","점심에서 무엇을 먼저 바꾸고 싶나요?"),
            new Theme(Preference.dinner,"저녁","저녁 개선을 원함","저녁 식사에 적용하기","저녁에서 무엇을 먼저 바꾸고 싶나요?"));

    public static List<String> consultationProblems(List<Preference> codes) {
        return THEMES.stream().filter(theme->codes.contains(theme.code())).map(Theme::problem).toList();
    }

    public static List<String> consultationGoals(List<Preference> codes) {
        return THEMES.stream().filter(theme->codes.contains(theme.code())).map(Theme::goal).toList();
    }

    public Analysis analyze(AnalysisInput input) {
        if (input == null || input.message() == null || input.message().isBlank() || input.message().length() > 240)
            throw HealthException.invalid();
        String text=java.text.Normalizer.normalize(input.message(),java.text.Normalizer.Form.NFKC);
        if(text.matches("(?s).*(?:@|\\d{3,}|질환|진단|복약|알레르기|처방|당뇨|투석|혈압|검사값|환자|주민번호|전화번호).*"))
            throw new HealthException(422,"진료·건강 상태나 연락처를 입력하지 말고 일반적인 식생활 고민만 적어 주세요.");
        var codes=EnumSet.noneOf(Preference.class);
        if(input.selected()!=null){
            if(input.selected().size()>Preference.values().length||input.selected().stream().anyMatch(java.util.Objects::isNull))
                throw HealthException.invalid();
            codes.addAll(input.selected());
        }
        // Resolve each clause independently so a correction does not erase a different issue.
        for(String clause:text.split("[,.!?;\\n]|대신|하지만")){
            boolean remove=clause.matches("(?s).*(빼[고줘]|제외|원하지 않|하지 않을).*");
            for(var theme:THEMES){
                if(!java.util.regex.Pattern.compile(theme.expression()).matcher(clause).find())continue;
                if(remove){codes.remove(theme.code());continue;}
                if(theme.code()==Preference.lunch)codes.remove(Preference.dinner);
                if(theme.code()==Preference.dinner)codes.remove(Preference.lunch);
                codes.add(theme.code());
            }
        }
        var themes=THEMES.stream().filter(theme->codes.contains(theme.code())).toList();
        if(themes.isEmpty())return new Analysis("바꿀 식생활 습관이 아직 구체적이지 않습니다.","끼니·분량·음료·조리 등 바꿀 점 하나를 떠올려 보기",
                List.of(),"개인 건강 조건은 내부 별도 기능에서 확인합니다.","일반 식생활 입력",Question.ingredients,"local","어떤 끼니 또는 습관을 바꾸고 싶나요?","needs_context");
        var wanted=themes.getFirst();
        String provider="local",state="local";
        if(available()){
            try{
                reserve();
                var focus=themes.stream().map(theme->theme.code().name()).toList();
                var schema=Map.<String,Object>of("type","OBJECT","properties",
                        Map.of("focus",Map.of("type","STRING","enum",focus)),"required",List.of("focus"));
                var response=JSON.readTree(client.generateDietFocus(JSON.writeValueAsString(Map.of("observedTopics",focus,
                        "latestTopics",themes.stream().filter(t->java.util.regex.Pattern.compile(t.expression()).matcher(text).find()).map(t->t.code().name()).toList())),schema));
                if(!response.isObject()||response.size()!=1||!response.path("focus").isString())throw new IllegalArgumentException();
                String chosen=response.path("focus").asText();
                wanted=themes.stream().filter(theme->theme.code().name().equals(chosen)).findFirst().orElseThrow();
                provider="gemini";state="generated";
            }catch(HealthException error){state=error.status()==429?"quota":"unavailable";
            }catch(ResponseStatusException error){state=error.getStatusCode().value()==429?"quota":"unavailable";
            }catch(RuntimeException invalid){state="unavailable";}
        }
        String reply = wanted.question();
        if (wanted.code() != Preference.weightTrend && (input.selected() == null || !input.selected().contains(Preference.weightTrend))) {
            var weight = themes.stream().filter(theme -> theme.code() == Preference.weightTrend).findFirst();
            if (weight.isPresent()) reply += " " + weight.get().question();
        }
        return new Analysis(String.join(" · ",themes.stream().map(Theme::problem).toList()),
                String.join(" · ",themes.stream().map(Theme::goal).toList()),themes.stream().map(Theme::code).toList(),
                "개인 건강 조건은 내부 별도 기능에서 확인합니다.","현재 입력과 앞서 확인한 일반 식생활 주제",
                Question.review,provider,reply,state);
    }

    public EvidenceFocus evidenceFocus(EvidenceTopic topic) {
        var sections = EVIDENCE.get(topic);
        if (sections == null) throw HealthException.invalid();
        String fallback = sections.get(topic == EvidenceTopic.gout ? "purine" : "sodium");
        if (!available()) return new EvidenceFocus(fallback, "catalogue");
        try {
            reserve();
            var schema = Map.<String,Object>of("type","OBJECT","properties",
                    Map.of("section",Map.of("type","STRING","enum",sections.keySet().stream().sorted().toList())),
                    "required",List.of("section"));
            var excerpts = new java.util.TreeMap<String,PublicExcerpt>();
            sections.keySet().forEach(section -> excerpts.put(section,EXCERPTS.get(section)));
            String payload = JSON.writeValueAsString(Map.of("publicTopic",topic,"verifiedSections",excerpts));
            var reply = JSON.readTree(client.selectEvidenceSection(payload,schema));
            if (reply.isObject() && reply.size()==1 && reply.path("section").isString()) {
                String selected = sections.get(reply.path("section").asText());
                if (selected != null) return new EvidenceFocus(selected, "gemini");
            }
        } catch (RuntimeException failure) {
            // Evidence remains available when the provider, quota or output validation fails.
        }
        return new EvidenceFocus(fallback, "catalogue");
    }

    private boolean available() { return dailyLimit > 0 && client != null && client.configured(); }

    public Turn respond(Input command) {
        if (command.preferences() == null || command.answered() == null || command.preferences().size() > 4
                || command.answered().size() > 2 || command.preferences().stream().anyMatch(java.util.Objects::isNull)
                || command.answered().stream().anyMatch(java.util.Objects::isNull)) throw HealthException.invalid();
        var remaining = EnumSet.of(Question.ingredients, Question.meal);
        if (!remaining.containsAll(command.answered()) || command.answered().stream().distinct().count() != command.answered().size())
            throw HealthException.invalid();
        remaining.removeAll(command.answered());
        if (remaining.isEmpty()) return new Turn(Question.review, "guided");
        reserve();
        try {
            var schema = Map.<String, Object>of("type", "OBJECT", "properties",
                    Map.of("next", Map.of("type", "STRING", "enum", remaining.stream().map(Enum::name).toList())),
                    "required", List.of("next"));
            String payload = JSON.writeValueAsString(Map.of("preferences", command.preferences(), "remaining", remaining));
            return parse(client.generateDietQuestion(payload, schema), remaining);
        } catch (ResponseStatusException error) {
            throw new HealthException(error.getStatusCode().value(), "AI 질문을 받지 못했습니다. 잠시 후 다시 시도하거나 직접 점검을 이용하세요.");
        }
    }

    static Turn parse(String answer, EnumSet<Question> remaining) {
        try {
            var data = JSON.readTree(answer);
            if (!data.isObject() || data.size() != 1 || !data.path("next").isString()) throw new IllegalArgumentException();
            Question next = Question.valueOf(data.path("next").asText());
            if (!remaining.contains(next)) throw new IllegalArgumentException();
            return new Turn(next, "gemini");
        } catch (RuntimeException invalid) {
            throw new HealthException(502, "AI 질문 형식이 유효하지 않습니다. 직접 점검을 이용할 수 있습니다.");
        }
    }

    private synchronized void reserve() {
        if (dailyLimit == 0) throw new HealthException(503, "AI 질문은 비활성 상태입니다. 직접 점검을 이용할 수 있습니다.");
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        if (!today.equals(quotaDate)) { quotaDate = today; calls = 0; }
        if (calls >= dailyLimit) throw new HealthException(429, "오늘의 AI 질문 한도에 도달했습니다.");
        calls++;
    }
}
