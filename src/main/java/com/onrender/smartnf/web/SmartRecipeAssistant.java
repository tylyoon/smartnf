package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import jakarta.servlet.http.HttpSession;
import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Only bounded cooking conditions are retained; no page fields or health records are read. */
@Service
public class SmartRecipeAssistant {
    static final String KEY = "smartnf.assistant.cooking.v300";
    private static final long TTL = 15 * 60_000;
    private static final Pattern SERVINGS = Pattern.compile("(\\d{1,3})\\s*인분");
    private static final Pattern EXCLUDE = Pattern.compile("([가-힣a-zA-Z]+?)(?:은|는|을|를)?\\s*(?:빼줘|빼고|제외해줘|제외|없이)");
    private final CurrentHealthMember current;
    private final Generator generator;
    private final Semaphore slots = new Semaphore(4);
    @FunctionalInterface interface Generator {
        List<RecipeGenerationController.Recipe> generate(Authentication auth, String ingredients,
                int servings, boolean mild, List<String> excluded);
    }
    record Conditions(String ingredients, int servings, boolean mild, List<String> excluded) {}
    record Context(long member, long updated, Conditions conditions) {}
    @Autowired
    public SmartRecipeAssistant(CurrentHealthMember current, RecipeGenerationController engine) {
        this(current, engine::generateChat);
    }
    SmartRecipeAssistant(CurrentHealthMember current, Generator generator) {
        this.current = current; this.generator = generator;
    }
    static boolean followup(String text) {
        return SERVINGS.matcher(text).find() || text.matches(".*(빼줘|빼고|제외|없이|안 맵게|안맵게|맵지 않게|다른 요리|다시 추천).*");
    }
    private static final String ACTION = "(?:추천(?:\\s*해\\s*(?:줘|주세요))?|만들어\\s*(?:줘|주세요)|알려\\s*(?:줘|주세요)|조리법|만드는\\s*법)";
    private static boolean navigationOrMutation(String text) {
        return text.matches(".*(페이지|화면|어디|열어|이동|관리자|관리 기능|사용법|저장해|저장해줘|삭제|결제|주문|승인|탈퇴).*");
    }
    static boolean initial(String text) {
        if(navigationOrMutation(text)) return false;
        return (text.matches(".*(레시피|요리|조리법).*") && Pattern.compile(ACTION).matcher(text).find())
                || text.matches(".*(?:으로|로)\\s*추천\\s*해.*");
    }
    public SmartAssistantController.Reply reply(Authentication auth, String text, boolean useAi, HttpSession session) {
        text=text.replaceAll("\\s+", " ").strip();
        if(navigationOrMutation(text)) return null;
        boolean start = initial(text), follow = followup(text);
        if (!start && !follow) return null;
        long member;
        try { member = current.id(auth); }
        catch (com.onrender.smartnf.health.HealthException error) {
            throw new ResponseStatusException(org.springframework.http.HttpStatusCode.valueOf(error.status()), error.getMessage());
        }
        if (!useAi) return message("레시피 추천은 ‘AI 안내·레시피 추천 사용’을 선택한 뒤 요청해 주세요. 입력한 재료와 조리 조건을 Gemini로 전송합니다.");
        long now = System.currentTimeMillis(); Conditions conditions;
        synchronized (session) {
            Context prior = session.getAttribute(KEY) instanceof Context c && c.member() == member
                    && now - c.updated() < TTL ? c : null;
            if (prior == null) session.removeAttribute(KEY);
            boolean newRequest = start && !text.matches(".*(다시 추천|다른 요리).*");
            if(newRequest && follow && parse(text,null).ingredients().isBlank()) newRequest=false;
            if (!newRequest && prior == null) return message("이어갈 추천이 없거나 15분이 지났습니다. ‘소고기 버섯으로 레시피 추천해줘’처럼 재료부터 알려 주세요.");
            conditions = parse(text, newRequest ? null : prior.conditions());
            if (conditions.ingredients().isBlank()) return message("사용할 재료를 알려 주세요. 예: 소고기 버섯으로 레시피 추천해줘");
            if (Boolean.TRUE.equals(session.getAttribute(KEY + ".busy"))) return message("이전 추천을 만들고 있습니다. 결과를 받은 뒤 다시 요청해 주세요.");
            long[] window = session.getAttribute(KEY + ".rate") instanceof long[] w && now-w[0]<60_000 ? w : new long[]{now,0};
            if(window[1]>=3) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
            if(!slots.tryAcquire()) return message("추천 요청이 많습니다. 잠시 후 다시 요청해 주세요.");
            window[1]++;session.setAttribute(KEY+".rate",window);session.setAttribute(KEY+".busy",true);
        }
        try {
            var generated = generator.generate(auth, conditions.ingredients(), conditions.servings(), conditions.mild(), conditions.excluded());
            var recipes = generated == null ? List.<RecipeGenerationController.Recipe>of() : generated.stream()
                    .filter(r -> RecipeGenerationController.chatMatches(r, new RecipeGenerationController.ChatConditions(conditions.servings(), conditions.mild(), conditions.excluded())))
                    .map(r -> ChatRecipeIngredients.classify(r, conditions.ingredients()))
                    .limit(3).toList();
            if (recipes.isEmpty()) return message("입력한 인분·제외 조건을 만족하는 추천을 얻지 못했습니다. 재료나 조건을 바꿔 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.");
            synchronized(session) { session.setAttribute(KEY, new Context(member, System.currentTimeMillis(), conditions)); }
            String summary = conditions.servings()+"인분"+(conditions.mild()?" · 맵지 않게":"")
                    +(conditions.excluded().isEmpty()?"":" · 제외: "+String.join(", ",conditions.excluded()));
            return new SmartAssistantController.Reply("입력 재료: "+conditions.ingredients()+" · "+summary
                    +"\nAI가 제안한 조리법입니다. 추가 재료와 분량을 확인하세요. 선택한 카드만 저장하거나 식단 초안으로 보낼 수 있습니다.",
                    "RECIPES", List.of(), "GEMINI_RECIPE", recipes);
        } catch (ResponseStatusException error) {
            if(error instanceof RecipeGenerationController.GenerationFailure failure) return message(switch(failure.problem()) {
                case NOT_CONFIGURED -> "레시피 AI 설정을 사용할 수 없습니다. 서버의 기존 API 키·모델 설정을 확인해 주세요. 이전 추천 조건은 유지됩니다.";
                case RATE_LIMIT -> "레시피 AI 요청 한도에 도달했습니다. 잠시 후 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.";
                case TIMEOUT -> "레시피 AI 응답 대기 시간이 지났습니다. 잠시 후 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.";
                case UNAVAILABLE -> "레시피 AI 서비스가 일시적으로 응답하지 않습니다. 잠시 후 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.";
                case REJECTED -> "레시피 AI가 요청을 허용하지 않았습니다. 서버의 API 권한·모델 설정을 확인해 주세요. 이전 추천 조건은 유지됩니다.";
                case INVALID_RESPONSE -> "레시피 AI 응답을 조리법 형식으로 확인하지 못했습니다. 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.";
                case CONNECTION -> "레시피 AI에 연결하지 못했습니다. 서버의 네트워크 연결을 확인한 뒤 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.";
            });
            if(error.getStatusCode().value()==429) return message("AI 요청 한도에 도달했습니다. 잠시 후 다시 추천해 주세요.");
            return message("레시피 추천을 지금 완료하지 못했습니다. AI 설정·연결을 확인한 뒤 다시 요청해 주세요. 이전 추천 조건은 유지됩니다.");
        } finally {
            slots.release();
            try { synchronized(session) {session.removeAttribute(KEY+".busy");} } catch (IllegalStateException ignored) { /* session ended */ }
        }
    }
    static Conditions parse(String text, Conditions prior) {
        var servings = SERVINGS.matcher(text); int count = prior == null ? 2 : prior.servings();
        if(servings.find()) count = Integer.parseInt(servings.group(1));
        if(count<1||count>24) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "인분은 1~24로 입력하세요.");
        boolean mild = (prior != null && prior.mild()) || text.matches(".*(매운맛|안 맵게|안맵게|맵지 않게).*");
        var excluded = new LinkedHashSet<String>(prior == null ? List.of() : prior.excluded());
        var matcher = EXCLUDE.matcher(text);
        while(matcher.find()) if(!matcher.group(1).matches("매운맛|맛|재료")) excluded.add(matcher.group(1));
        if(excluded.size()>8) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "제외 재료는 최대 8개입니다.");
        String ingredients = prior == null ? text.replaceAll("\\d{1,3}\\s*인분(?:으로|로)?", " ")
                .replaceAll(EXCLUDE.pattern(), " ").replaceAll("매운맛|안 맵게|안맵게|맵지 않게", " ")
                .replaceAll(ACTION, " ")
                .replaceAll("레시피(?:를)?|요리(?:를)?", " ")
                .replaceAll("(?:을|를)?\\s*(?:이용해서|사용해서|활용해서|가지고|넣어서)", " ")
                .replaceAll("(?:^|\\s)(?:이|그|좀|다시|하나|한가지|한\\s*가지)(?=\\s|$)", " ")
                .replaceAll("(?:으로|로)\\s*$", "").replaceAll("\\s+", " ").strip() : prior.ingredients();
        if(ingredients.length()>200||ingredients.chars().anyMatch(Character::isISOControl))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "재료는 200자 이내로 입력하세요.");
        return new Conditions(ingredients,count,mild,List.copyOf(excluded));
    }
    private static SmartAssistantController.Reply message(String text) {
        return new SmartAssistantController.Reply(text,"CHOICES",List.of(),"GUIDE");
    }
}
