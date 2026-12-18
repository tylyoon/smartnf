package com.onrender.smartnf.web;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.json.JsonMapper;

final class BundledRecipeRecommendation {
    record Entry(String id, MyRecipeService.Snapshot recipe) {}
    private static final Pattern PORTION = Pattern.compile("^\\[(\\d{1,2})인분\\]\\s*");
    private static final Pattern HEADER = Pattern.compile("^\\s*[●·•]?\\s*[^:：]{1,38}[:：]\\s*");
    private static final Pattern SPLIT = Pattern.compile("\\n|,(?![^()]*\\))");

    private BundledRecipeRecommendation() {}

    static List<Entry> read() throws IOException {
        var mapper = new JsonMapper();
        try (var catalog = new ClassPathResource("static/js/data/meal-recipes/lifestyle.json").getInputStream();
             var audit = new ClassPathResource("static/js/data/healthcare-quality-v1.json").getInputStream()) {
            var review = mapper.readTree(audit).path("recipe_quality");
            var output = new ArrayList<Entry>();
            for (var row : mapper.readTree(catalog).path("recipes")) {
                String id = row.path("recipe_id").asText();
                if (!"source_display_only".equals(review.path(id).path("status").asText())) continue;
                String raw = row.path("ingredients_raw").asText().strip();
                var portion = PORTION.matcher(raw);
                if (!portion.find()) continue;
                int count = Integer.parseInt(portion.group(1));
                if (count < 1 || count > 24) continue;
                String name = row.path("name").asText().strip();
                if (name.isBlank() || name.length() > 100) continue;
                var ingredients = SPLIT.splitAsStream(raw.substring(portion.end()))
                        .map(item -> HEADER.matcher(item).replaceFirst("").strip())
                        .filter(item -> !item.isBlank()).toList();
                var steps = new ArrayList<String>();
                for (var step : row.path("steps")) steps.add(step.path("text").asText().strip());
                if (ingredients.isEmpty() || ingredients.size() > 25 || steps.isEmpty() || steps.size() > 20 ||
                        ingredients.stream().anyMatch(item -> item.length() > 140) ||
                        steps.stream().anyMatch(step -> step.isBlank() || step.length() > 500)) continue;
                output.add(new Entry(id,new MyRecipeService.Snapshot(name,count,0,ingredients,List.copyOf(steps))));
            }
            return List.copyOf(output);
        }
    }
}
