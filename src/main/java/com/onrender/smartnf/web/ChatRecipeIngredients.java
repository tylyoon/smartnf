package com.onrender.smartnf.web;

import java.text.Normalizer;
import java.util.*;

/** Conservative name comparison, independent of the model's supplied ingredient indexes. */
final class ChatRecipeIngredients {
    private ChatRecipeIngredients() {}
    private static String withoutAmounts(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[0-9]+(?:\\.[0-9]+)?\\s*(?:kg|mg|g|ml|l|큰술|작은술|개|장|컵|봉|인분)", " ")
                .replaceAll("[0-9]+(?:\\.[0-9]+)?", " ");
    }
    private static String name(String value) {
        return withoutAmounts(value).replace("쇠고기", "소고기").replace("우육", "소고기")
                .replace("돈육", "돼지고기").replace("계란", "달걀")
                .replaceAll("[^\\p{L}]", "");
    }
    static List<String> supplied(String input) {
        String value = withoutAmounts(input).replaceAll("(표고|양송이|느타리|새송이)\\s+버섯", "$1버섯")
                .replaceAll("(?:다진|생|냉동)\\s+", "");
        var result = new LinkedHashSet<String>();
        for(String part : value.split("[\\s,，、/;+·()]+")) {
            String token=name(part);
            // Keep food names such as 사과 intact; only strip unambiguous longer join suffixes.
            token=token.replaceAll("(?:하고|이랑|으로|랑)$", "");
            if(!token.equals("사과") && token.length()>2) token=token.replaceAll("[와과을를]$", "");
            if((token.length()>=2 || Set.of("쌀","밥","파","물","무","콩","배","감").contains(token)) && !Set.of("그리고","재료","이용해서","사용해서","활용해서").contains(token)) result.add(token);
        }
        return List.copyOf(result);
    }
    static RecipeGenerationController.Recipe classify(RecipeGenerationController.Recipe recipe, String input) {
        var supplied=supplied(input);var available=new ArrayList<String>();var additional=new ArrayList<String>();
        for(String ingredient:recipe.ingredients()) {
            String target=name(ingredient);
            boolean matched=supplied.stream().anyMatch(token->target.equals(token)||(token.length()>=2 && target.endsWith(token)));
            (matched?available:additional).add(ingredient);
        }
        return new RecipeGenerationController.Recipe(recipe.name(),recipe.servings(),recipe.minutes(),
                recipe.ingredients(),recipe.steps(),List.copyOf(available),List.copyOf(additional));
    }
}
